"""Promo codes of a company. A code is switched off, never deleted: it stays on the bookings it brought."""

from __future__ import annotations

import uuid
from dataclasses import replace

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.auth.permissions import Permission
from app.domain.promo.entities import PromoCode, normalise_code
from app.domain.promo.repositories import CodeTakenError
from app.infrastructure.database import get_session
from app.infrastructure.repositories.promo import SqlPromoCodeRepository
from app.presentation.api.deps import get_company_id, require
from app.presentation.schemas.promo import PromoCodeCreate, PromoCodeResponse, PromoCodeUpdate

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
