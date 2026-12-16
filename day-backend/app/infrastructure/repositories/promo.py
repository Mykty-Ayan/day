from __future__ import annotations

import uuid
from collections.abc import Sequence

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import BookingStatus
from app.domain.promo.entities import PromoCode
from app.domain.promo.repositories import CodeTakenError, PromoCodeRepository
from app.infrastructure.models.booking import BookingModel
from app.infrastructure.models.promo import PromoCodeModel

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
