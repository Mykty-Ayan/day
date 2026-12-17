"""Day's own staff: who is in the common catalogue. Every route here is behind `require_day_staff`,
set on the router itself, so a route added later cannot forget it."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.database import get_session
from app.infrastructure.messaging.catalog_notice import notify_catalog_decided
from app.infrastructure.repositories.site import SqlCompanySiteRepository
from app.presentation.api.deps import require_day_staff
from app.presentation.schemas.day import DayHost, RefuseBody

day_router = APIRouter(prefix="/day", tags=["day"], dependencies=[Depends(require_day_staff)])


@day_router.get("/hosts", response_model=list[DayHost])
async def list_hosts(session: AsyncSession = Depends(get_session)):
    """The companies that asked for the catalogue, with Day's answer to each. Not scoped by a company:
    this is the staff's own view, and the fields are only those of DayHost."""
    return [
        DayHost(
            company_id=r.company_id, company_name=r.company_name, site_title=r.site_title, site_slug=r.site_slug,
            flats=r.flats, state=r.state, note=r.note, at=r.at,
        )
        for r in await SqlCompanySiteRepository(session).requests()
    ]


async def _decide(session: AsyncSession, company_id: uuid.UUID, *, approve: bool, note: str | None = None) -> None:
    sites = SqlCompanySiteRepository(session)
    if await sites.get(company_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    # One conditional UPDATE: of two staff members deciding at once, one wins and the other gets 409.
    if not await sites.decide(company_id, approve=approve, note=note):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="The state has changed")
    await notify_catalog_decided(session, company_id, approved=approve, note=note)
    await session.commit()


@day_router.post("/hosts/{company_id}/approve", status_code=status.HTTP_204_NO_CONTENT)
async def approve_host(company_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    await _decide(session, company_id, approve=True)


@day_router.post("/hosts/{company_id}/refuse", status_code=status.HTTP_204_NO_CONTENT)
async def refuse_host(company_id: uuid.UUID, body: RefuseBody, session: AsyncSession = Depends(get_session)):
    """Refuse a request, or hide an approved company from the catalogue; the note tells the host why."""
    await _decide(session, company_id, approve=False, note=body.note)
