"""Promo codes of a company. A code is switched off, never deleted: it stays on the bookings it brought."""

from __future__ import annotations

import uuid
from dataclasses import replace
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.booking.stay_rules import company_now
from app.domain.auth.permissions import Permission
from app.domain.auth.value_objects import UserRole
from app.domain.promo.entities import HostDayCode, PromoCode, normalise_code
from app.domain.promo.repositories import CodeTakenError
from app.infrastructure.database import get_session
from app.infrastructure.repositories.promo import SqlPromoCodeRepository
from app.infrastructure.repositories.settings import SqlCompanySettingsRepository
from app.presentation.api.deps import Principal, get_company_id, require, require_role
from app.presentation.schemas.promo import (
    HostDayPromoResponse,
    ParticipationUpdate,
    PromoCodeCreate,
    PromoCodeResponse,
    PromoCodeUpdate,
)

# Reading too needs PROPERTIES_WRITE: the CRM's key holds bookings:read/write and properties:read, and its AI
# must not list or create codes. Who sets prices sets codes.
promo_router = APIRouter(
    prefix="/promo-codes", tags=["promo-codes"], dependencies=[Depends(require(Permission.PROPERTIES_WRITE))]
)


def _checked(promo: PromoCode) -> PromoCode:
    try:
        promo.check()
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e))
    return promo


def _answer(promo: PromoCode, uses: int) -> PromoCodeResponse:
    return PromoCodeResponse.model_validate(promo).model_copy(update={"uses": uses})


@promo_router.get("", response_model=list[PromoCodeResponse])
async def list_promo_codes(
    include_inactive: bool = Query(default=False),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repo = SqlPromoCodeRepository(session)
    uses = await repo.uses_by_code(company_id)
    return [_answer(p, uses.get(p.id, 0)) for p in await repo.list(company_id, include_inactive=include_inactive)]


@promo_router.post("", response_model=PromoCodeResponse, status_code=status.HTTP_201_CREATED)
async def add_promo_code(
    body: PromoCodeCreate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    promo = _checked(PromoCode(company_id=company_id, **{**body.model_dump(), "code": normalise_code(body.code)}))
    try:
        promo = await SqlPromoCodeRepository(session).add(promo)
    except CodeTakenError:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The company already has this code")
    await session.commit()
    return _answer(promo, 0)


# ---------- Day's codes, as this company sees them ----------
# Under /day, before /{promo_id}. Every query takes the session's company, never one from the body or the address.


def _expired(promo: PromoCode, today: date) -> bool:
    return promo.book_until is not None and today > promo.book_until


def _host_answer(seen: HostDayCode, today: date) -> HostDayPromoResponse:
    terms = PromoCodeResponse.model_validate(seen.promo).model_dump()
    return HostDayPromoResponse(
        **{**terms, "uses": seen.uses, "expired": _expired(seen.promo, today), "joined": seen.joined}
    )


async def _today(session: AsyncSession, company_id: uuid.UUID) -> date:
    # book_until by the company's own date, as at a booking.
    return (await company_now(SqlCompanySettingsRepository(session), company_id)).date()


@promo_router.get("/day", response_model=list[HostDayPromoResponse])
async def list_day_codes(
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    today = await _today(session, company_id)
    seen = await SqlPromoCodeRepository(session).host_day_codes(company_id, today=today, now=datetime.utcnow())
    return [_host_answer(s, today) for s in seen]


@promo_router.put("/day/{promo_id}/participation", response_model=HostDayPromoResponse)
async def set_participation(
    promo_id: uuid.UUID,
    body: ParticipationUpdate,
    session: AsyncSession = Depends(get_session),
    # Joining agrees to pay the discount: the owner only. A key carries no role, so no permission is enough.
    principal: Principal = Depends(require_role(UserRole.OWNER)),
):
    company_id = principal.company_id
    repo = SqlPromoCodeRepository(session)
    # The code's row first, the participation row after, as a booking takes them. A host's code is not found here.
    promo = await repo.get_day(promo_id)
    if promo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Promo code not found")
    today, now = await _today(session, company_id), datetime.utcnow()
    if body.joined:
        if not promo.is_active or _expired(promo, today):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The promo code no longer works")
        await repo.join_day(promo_id, company_id, principal.user_id, now)
    else:
        # Always allowed; the bookings already made keep their price and code.
        await repo.leave_day(promo_id, company_id, now)
    await session.commit()
    [seen] = await repo.host_day_codes(company_id, today=today, now=now, promo_id=promo_id)
    return _host_answer(seen, today)


@promo_router.patch("/{promo_id}", response_model=PromoCodeResponse)
async def update_promo_code(
    promo_id: uuid.UUID,
    body: PromoCodeUpdate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repo = SqlPromoCodeRepository(session)
    promo = await repo.get(company_id, promo_id)
    if promo is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Promo code not found")
    promo = await repo.update(_checked(replace(promo, **body.model_dump(exclude_unset=True))))
    uses = await repo.count_uses(company_id, promo.id)
    await session.commit()
    return _answer(promo, uses)
