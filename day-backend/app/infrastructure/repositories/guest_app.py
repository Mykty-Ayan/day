from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime
from decimal import Decimal

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import BookingStatus
from app.domain.guest_app.entities import GuestAccount, GuestStay
from app.domain.guest_app.repositories import AccountClash, GuestAccountRepository, GuestStayRepository
from app.domain.property.value_objects import FactAudience
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.infrastructure.models.auth import CompanyModel
from app.infrastructure.models.booking import BookingModel, GuestModel
from app.infrastructure.models.guest_app import GuestAccountModel
from app.infrastructure.models.property import PropertyModel, PropertyPhotoModel
from app.infrastructure.models.settings import CompanySettingsModel
from app.infrastructure.models.site import CompanySiteModel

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

    async def get_by_id(self, account_id: uuid.UUID) -> GuestAccount | None:
        model = await self._session.get(GuestAccountModel, account_id)
        return _to_entity(model) if model else None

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


class SqlGuestStayRepository(GuestStayRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_for_phone(self, phone: str, now: datetime) -> list[GuestStay]:
        # The only read of bookings without a company_id besides the catalogue: a guest's own
        # stays at every host. The phone is the one the guest proved in Telegram, matched
        # exactly; never phone_key, which puts a 7 before any ten digits and would join a
        # stranger's number. The guest and the flat must be the booking's own company's.
        # Only the columns the cabinet shows are read: no address, codes, notes or names.
        stmt = (
            select(
                BookingModel.id,
                BookingModel.property_id,
                BookingModel.guest_code,
                BookingModel.check_in,
                BookingModel.check_out,
                BookingModel.rental_mode,
                BookingModel.status,
                BookingModel.expires_at,
                BookingModel.total_price,
                PropertyModel.name,
                PropertyModel.complex_name,
                CompanyModel.name,
                CompanySiteModel.title,
                CompanySiteModel.slug,
                CompanySettingsModel.time_zone,
            )
            .join(GuestModel, GuestModel.id == BookingModel.guest_id)
            .join(PropertyModel, PropertyModel.id == BookingModel.property_id)
            .join(CompanyModel, CompanyModel.id == BookingModel.company_id)
            .outerjoin(CompanySiteModel, CompanySiteModel.company_id == BookingModel.company_id)
            .outerjoin(CompanySettingsModel, CompanySettingsModel.company_id == BookingModel.company_id)
            .where(
                GuestModel.phone == phone,
                GuestModel.company_id == BookingModel.company_id,
                PropertyModel.company_id == BookingModel.company_id,
                BookingModel.status != BookingStatus.CANCELLED.value,
                # A hold that ran out is gone for the guest, even before the sweep cancels it.
                or_(
                    BookingModel.status != BookingStatus.PENDING.value,
                    BookingModel.expires_at.is_(None),
                    BookingModel.expires_at > now,
                ),
            )
            .order_by(BookingModel.check_out.desc(), BookingModel.id)
        )
        return [
            GuestStay(
                booking_id=row[0],
                property_id=row[1],
                guest_code=row[2],
                check_in=row[3],
                check_out=row[4],
                rental_mode=row[5],
                status=row[6],
                expires_at=row[7],
                total_price=Decimal(str(row[8])),
                flat_name=row[9],
                complex_name=row[10],
                host=row[12] or row[11],
                host_slug=row[13],
                time_zone=row[14] or DEFAULT_TIME_ZONE,
            )
            for row in await self._session.execute(stmt)
        ]

    async def covers(self, property_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, str]:
        if not property_ids:
            return {}
        # The guest pages' rule: a listing photo, the marked cover first, then the owner's order.
        # Never a check-in one: those show the way in.
        rows = await self._session.execute(
            select(PropertyPhotoModel.property_id, PropertyPhotoModel.url)
            .where(
                PropertyPhotoModel.property_id.in_(property_ids),
                PropertyPhotoModel.audience == FactAudience.PUBLIC.value,
            )
            .order_by(PropertyPhotoModel.is_cover.desc(), PropertyPhotoModel.sort_order, PropertyPhotoModel.id)
        )
        covers: dict[uuid.UUID, str] = {}
        for property_id, url in rows:
            covers.setdefault(property_id, url)
        return covers
