from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import exists, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import BookingStatus
from app.domain.guest_app.entities import GuestAccount
from app.domain.promo.entities import PromoCode
from app.domain.promo.repositories import CodeTakenError, FriendCodeRepository, PromoCodeRepository
from app.infrastructure.models.booking import BookingModel, GuestModel
from app.infrastructure.models.guest_app import GuestAccountModel
from app.infrastructure.models.promo import PromoCodeModel
from app.infrastructure.repositories.guest_app import _to_entity as _to_account

_FIELDS = (
    "code", "discount_percent", "discount_fixed", "book_until", "stay_from", "stay_until", "min_nights",
    "max_uses", "once_per_guest", "is_active",
)


def _to_promo(m: PromoCodeModel) -> PromoCode:
    return PromoCode(id=m.id, company_id=m.company_id, created_at=m.created_at, **{f: getattr(m, f) for f in _FIELDS})


class SqlPromoCodeRepository(PromoCodeRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add(self, promo: PromoCode) -> PromoCode:
        model = PromoCodeModel(id=promo.id, company_id=promo.company_id, **{f: getattr(promo, f) for f in _FIELDS})
        self._session.add(model)
        try:
            # The unique (company, code) decides, two writers racing included. The caller rolls back.
            await self._session.flush()
        except IntegrityError as e:
            raise CodeTakenError(promo.code) from e
        await self._session.refresh(model)
        return _to_promo(model)

    async def get(self, company_id: uuid.UUID, promo_id: uuid.UUID) -> PromoCode | None:
        model = await self._session.scalar(
            select(PromoCodeModel).where(PromoCodeModel.id == promo_id, PromoCodeModel.company_id == company_id)
        )
        return _to_promo(model) if model else None

    async def list(self, company_id: uuid.UUID, *, include_inactive: bool = False) -> Sequence[PromoCode]:
        stmt = select(PromoCodeModel).where(PromoCodeModel.company_id == company_id)
        if not include_inactive:
            stmt = stmt.where(PromoCodeModel.is_active.is_(True))
        return [_to_promo(m) for m in await self._session.scalars(stmt.order_by(PromoCodeModel.created_at.desc()))]

    async def update(self, promo: PromoCode) -> PromoCode:
        model = await self._session.scalar(
            select(PromoCodeModel).where(PromoCodeModel.id == promo.id, PromoCodeModel.company_id == promo.company_id)
        )
        if model is None:
            raise LookupError("Promo code not found")
        for f in _FIELDS:
            setattr(model, f, getattr(promo, f))
        await self._session.flush()
        await self._session.refresh(model)
        return _to_promo(model)

    async def get_by_code(self, company_id: uuid.UUID, code: str, *, lock: bool = False) -> PromoCode | None:
        stmt = select(PromoCodeModel).where(PromoCodeModel.company_id == company_id, PromoCodeModel.code == code)
        if lock:
            # populate_existing: a row this session read before must not come back stale.
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        model = await self._session.scalar(stmt)
        return _to_promo(model) if model else None

    async def count_uses(
        self, company_id: uuid.UUID, promo_id: uuid.UUID, *, guest_ids: Sequence[uuid.UUID] | None = None
    ) -> int:
        stmt = select(func.count()).where(*_uses(company_id), BookingModel.promo_code_id == promo_id)
        if guest_ids is not None:
            stmt = stmt.where(BookingModel.guest_id.in_(guest_ids))
        return await self._session.scalar(stmt) or 0

    async def uses_by_code(self, company_id: uuid.UUID) -> dict[uuid.UUID, int]:
        stmt = (
            select(BookingModel.promo_code_id, func.count())
            .where(*_uses(company_id), BookingModel.promo_code_id.is_not(None))
            .group_by(BookingModel.promo_code_id)
        )
        return {promo_id: n for promo_id, n in (await self._session.execute(stmt)).all()}


def _uses(company_id: uuid.UUID):
    # A cancelled booking, an expired hold included, gives its use back.
    return BookingModel.company_id == company_id, BookingModel.status != BookingStatus.CANCELLED.value


class SqlFriendCodeRepository(FriendCodeRepository):
    # No company_id in this class: a personal code is the guest's at every host, and "a first
    # booking in Day" means none at any host. It reads whether a number booked, never what.

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def inviter(self, code: str) -> GuestAccount | None:
        model = await self._session.scalar(select(GuestAccountModel).where(GuestAccountModel.referral_code == code))
        return _to_account(model) if model else None

    async def lock_phone(self, phone: str) -> None:
        # A transaction-level advisory lock, as lock_idempotency_key, in a space of its own. It does
        # not cover a booking on the number made without a friend's code (by hand, from an OTA)
        # at the same moment: that one takes no lock, so both may be made.
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": f"friend-phone:{phone}"}
        )

    async def has_booked(self, phone: str, now: datetime) -> bool:
        # The exact number, never phone_key (it puts a 7 before any ten digits), as the guest
        # cabinet reads stays; the guest row is the booking's own company's.
        stmt = select(
            exists().where(
                GuestModel.id == BookingModel.guest_id,
                GuestModel.company_id == BookingModel.company_id,
                GuestModel.phone == phone,
                BookingModel.status != BookingStatus.CANCELLED.value,
                # A hold that ran out counts as gone, even before the sweep cancels it.
                or_(
                    BookingModel.status != BookingStatus.PENDING.value,
                    BookingModel.expires_at.is_(None),
                    BookingModel.expires_at > now,
                ),
            )
        )
        return bool(await self._session.scalar(stmt))
