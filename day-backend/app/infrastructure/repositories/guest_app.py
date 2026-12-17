from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import BookingStatus
from app.domain.guest_app.entities import GuestAccount
from app.domain.guest_app.repositories import AccountClash, GuestAccountRepository
from app.infrastructure.models.booking import BookingModel, GuestModel
from app.infrastructure.models.guest_app import GuestAccountModel

_FIELDS = (
    "phone",
    "telegram_id",
    "name",
    "language",
    "wants_news",
    "blocked_at",
    "referral_code",
    "token_version",
    "created_at",
    "last_seen_at",
)


def _to_entity(model: GuestAccountModel) -> GuestAccount:
    return GuestAccount(id=model.id, **{name: getattr(model, name) for name in _FIELDS})


class SqlGuestAccountRepository(GuestAccountRepository):
    # No company_id anywhere in this class: an account belongs to a phone number, not to a host.

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_by_phone(self, phone: str) -> GuestAccount | None:
        result = await self._session.execute(select(GuestAccountModel).where(GuestAccountModel.phone == phone))
        model = result.scalar_one_or_none()
        return _to_entity(model) if model else None

    async def get_by_telegram_id(self, telegram_id: int) -> GuestAccount | None:
        result = await self._session.execute(
            select(GuestAccountModel).where(GuestAccountModel.telegram_id == telegram_id)
        )
        model = result.scalar_one_or_none()
        return _to_entity(model) if model else None

    async def add(self, account: GuestAccount) -> None:
        model = GuestAccountModel(id=account.id, **{name: getattr(account, name) for name in _FIELDS})
        await self._flush_alone(lambda: self._session.add(model))

    async def save(self, account: GuestAccount) -> None:
        model = await self._session.get(GuestAccountModel, account.id)
        if model is None:
            raise LookupError(f"Guest account {account.id} does not exist")

        def apply() -> None:
            for name in _FIELDS:
                setattr(model, name, getattr(account, name))

        await self._flush_alone(apply)

    async def count_upcoming_bookings(self, phone: str, now: datetime) -> int:
        # No company_id on purpose: the guest sees their own stays at every host,
        # and the number is the only thing that ties them together.
        result = await self._session.execute(
            select(func.count(BookingModel.id))
            .join(GuestModel, GuestModel.id == BookingModel.guest_id)
            .where(
                GuestModel.phone == phone,
                BookingModel.status != BookingStatus.CANCELLED.value,
                BookingModel.check_out > now,
            )
        )
        return result.scalar_one()

    async def _flush_alone(self, change) -> None:
        """Apply the change in a savepoint, so a clash rolls back only itself and the
        session stays usable for the retry."""
        try:
            async with self._session.begin_nested():
                change()
                await self._session.flush()
        except IntegrityError:
            # Fixed text, no cause: the driver's message holds the phone number, and the
            # webhook logs the traceback of whatever escapes.
            raise AccountClash("A unique value of a guest account is taken") from None
