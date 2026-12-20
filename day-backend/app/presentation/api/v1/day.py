"""Day's own staff: who is in the common catalogue, and the announcements to the guests. Every route
here is behind `require_day_staff`, set on the router itself, so a route added later cannot forget it."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.guest_app.announcements import AnnouncementsService, Refused, title_of
from app.config import settings
from app.domain.guest_app.entities import Announcement, AnnouncementCounts, ButtonKind
from app.domain.promo.entities import PromoCode, normalise_code
from app.domain.promo.repositories import CodeTakenError
from app.infrastructure.database import get_session
from app.infrastructure.messaging import announcement_sender
from app.infrastructure.messaging.catalog_notice import notify_catalog_decided
from app.infrastructure.messaging.day_code_notice import notify_day_code_made
from app.infrastructure.messaging.factory import build_announcements, get_guest_provider
from app.infrastructure.messaging.providers import TelegramProvider
from app.infrastructure.repositories.promo import SqlPromoCodeRepository
from app.infrastructure.repositories.site import SqlCompanySiteRepository
from app.infrastructure.storage.photo_copies import BadProportionsError, TooManyPixelsError, announcement_jpeg
from app.presentation.api.deps import Principal, require_day_staff
from app.presentation.api.v1.properties import _sniff_photo
from app.presentation.schemas.day import (
    AnnouncementCreate,
    AnnouncementDetail,
    AnnouncementItem,
    AnnouncementPatch,
    DayHost,
    DayPromoDetail,
    DayPromoHost,
    DayPromoItem,
    DayPromoPatch,
    HostTargetOut,
    PromoTarget,
    RefuseBody,
    SendBody,
)
from app.presentation.schemas.promo import PromoCodeCreate, PromoCodeResponse

logger = logging.getLogger(__name__)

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


# ---------- announcements ----------


def _refused(error: Refused) -> HTTPException:
    # «Not found» is a plain string as everywhere in Day; every other answer carries a code the page reads.
    if error.status == status.HTTP_404_NOT_FOUND:
        return HTTPException(status_code=404, detail="Not found")
    return HTTPException(status_code=error.status, detail={"code": error.code, **error.extra})


def _guest_bot() -> TelegramProvider:
    return get_guest_provider()


def _item(a: Announcement, counts: AnnouncementCounts) -> dict:
    return {
        "id": a.id, "title": title_of(a.text), "status": a.status.value, "tested_at": a.tested_at,
        "created_at": a.created_at, "sent_at": a.sent_at, "recipients": counts.recipients, "sent": counts.sent,
        "waiting": counts.waiting, "failed": counts.failed,
    }


async def _detail(svc: AnnouncementsService, announcement_id: uuid.UUID) -> AnnouncementDetail:
    try:
        d = await svc.detail(announcement_id)
    except Refused as error:
        raise _refused(error)
    a = d.announcement
    return AnnouncementDetail(
        **_item(a, d.counts), text=a.text, photo_url=svc.photo_url(a), button_kind=a.button_kind.value,
        button_label=a.button_label, host_company_id=a.host_company_id, promo_code_id=a.promo_code_id,
        audience=d.audience, length=d.length, limit=d.limit,
    )


@day_router.get("/announcements", response_model=list[AnnouncementItem])
async def list_announcements(session: AsyncSession = Depends(get_session)):
    return [_item(a, counts) for a, counts in await build_announcements(session).listing()]


# Before «/announcements/{id}»: «targets» is no id.
@day_router.get("/announcements/targets", response_model=list[HostTargetOut])
async def announcement_targets(session: AsyncSession = Depends(get_session)):
    """The hosts a button may lead to (in the catalogue) and each one's promo codes that are on."""
    return [
        HostTargetOut(
            company_id=h.company_id, title=h.title, slug=h.slug,
            promo_codes=[
                PromoTarget(id=p.id, code=p.code, discount_percent=p.discount_percent, discount_fixed=p.discount_fixed)
                for p in h.promo_codes
            ],
        )
        for h in await build_announcements(session).targets()
    ]


# Its own route and not a field of «targets»: that answer is a bare list the page reads today.
@day_router.get("/announcements/day-codes", response_model=list[PromoTarget])
async def announcement_day_codes(session: AsyncSession = Depends(get_session)):
    """The Day codes the «Каталог Day» button may carry: on, and not past their last day."""
    return [
        PromoTarget(id=p.id, code=p.code, discount_percent=p.discount_percent, discount_fixed=p.discount_fixed)
        for p in await build_announcements(session).day_codes()
    ]


@day_router.post("/announcements", response_model=AnnouncementDetail, status_code=status.HTTP_201_CREATED)
async def create_announcement(
    body: AnnouncementCreate,
    principal: Principal = Depends(require_day_staff),
    session: AsyncSession = Depends(get_session),
):
    svc = build_announcements(session)
    try:
        created = await svc.create(principal.user_id, _changes(body.model_dump(exclude_unset=True)))
    except Refused as error:
        raise _refused(error)
    await session.commit()
    return await _detail(svc, created.id)


def _changes(fields: dict) -> dict:
    if "button_kind" in fields:
        fields["button_kind"] = ButtonKind(fields["button_kind"])
    return fields


@day_router.get("/announcements/{announcement_id}", response_model=AnnouncementDetail)
async def get_announcement(announcement_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    return await _detail(build_announcements(session), announcement_id)


@day_router.patch("/announcements/{announcement_id}", response_model=AnnouncementDetail)
async def change_announcement(
    announcement_id: uuid.UUID, body: AnnouncementPatch, session: AsyncSession = Depends(get_session)
):
    """Only a draft. A change of the text, the button or the host clears the test."""
    svc = build_announcements(session)
    fields = body.model_dump(exclude_unset=True)
    if fields.get("text") is None:
        fields.pop("text", None)
    if fields.get("button_kind") is None:
        fields.pop("button_kind", None)
    try:
        await svc.update(announcement_id, _changes(fields))
    except Refused as error:
        raise _refused(error)
    await session.commit()
    return await _detail(svc, announcement_id)


@day_router.delete("/announcements/{announcement_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_announcement(announcement_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    svc = build_announcements(session)
    try:
        await svc.delete(announcement_id)
    except Refused as error:
        raise _refused(error)
    await session.commit()
    await svc.drop_stale()


@day_router.put("/announcements/{announcement_id}/photo", response_model=AnnouncementDetail)
async def put_announcement_photo(
    announcement_id: uuid.UUID, file: UploadFile = File(...), session: AsyncSession = Depends(get_session)
):
    """JPEG, PNG or WebP by what the bytes are. Kept as a JPEG of at most 2560 px with no metadata."""
    if _sniff_photo(file.file.read(16)) is None:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG or WebP photos")
    file.file.seek(0, 2)
    size = file.file.tell()
    file.file.seek(0)
    if size > settings.S3_MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413, detail=f"Photo too large (max {settings.S3_MAX_UPLOAD_BYTES // (1024 * 1024)} MB)"
        )
    try:
        jpeg = await asyncio.to_thread(announcement_jpeg, file.file.read())
    except TooManyPixelsError:
        raise HTTPException(status_code=422, detail={"code": "photo_too_big"})
    except BadProportionsError:
        raise HTTPException(status_code=422, detail={"code": "photo_proportions"})
    except Exception:
        raise HTTPException(status_code=422, detail={"code": "photo_unreadable"})
    svc = build_announcements(session)
    try:
        await svc.set_photo(announcement_id, jpeg)
    except Refused as error:
        raise _refused(error)
    await session.commit()
    await svc.drop_stale()
    return await _detail(svc, announcement_id)


@day_router.delete("/announcements/{announcement_id}/photo", response_model=AnnouncementDetail)
async def delete_announcement_photo(announcement_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    svc = build_announcements(session)
    try:
        await svc.remove_photo(announcement_id)
    except Refused as error:
        raise _refused(error)
    await session.commit()
    await svc.drop_stale()
    return await _detail(svc, announcement_id)


@day_router.post("/announcements/{announcement_id}/test", response_model=AnnouncementDetail)
async def test_announcement(
    announcement_id: uuid.UUID,
    principal: Principal = Depends(require_day_staff),
    session: AsyncSession = Depends(get_session),
    bot: TelegramProvider = Depends(_guest_bot),
):
    """Send it to the staff member's own Telegram chat. They must have pressed «Start» in the guests' bot."""
    if not bot.is_configured:
        raise HTTPException(status_code=503, detail={"code": "bot_off"})
    svc = build_announcements(session)

    async def deliver(chat, text, markup, photo):
        await announcement_sender.deliver_test(
            bot, chat, text, markup, photo, read_photo=svc.read_photo, remember=svc.remember_photo
        )

    try:
        await svc.test(announcement_id, principal.user_id, deliver, datetime.utcnow())
    except Refused as error:
        raise _refused(error)
    await session.commit()
    return await _detail(svc, announcement_id)


@day_router.post("/announcements/{announcement_id}/send", response_model=AnnouncementDetail)
async def send_announcement(
    announcement_id: uuid.UUID,
    body: SendBody,
    principal: Principal = Depends(require_day_staff),
    session: AsyncSession = Depends(get_session),
):
    """Once, to the guests who agreed to news. `expected` is the number the screen showed."""
    svc = build_announcements(session)
    try:
        await svc.send(announcement_id, principal.user_id, body.expected, datetime.utcnow())
    except Refused as error:
        raise _refused(error)
    await session.commit()
    return await _detail(svc, announcement_id)


# ---------- Day's promo codes ----------


def _no_such_code() -> HTTPException:
    # A host's code is "not found" here too: Day's staff never reach it.
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Promo code not found")


async def _promo_item(repo: SqlPromoCodeRepository, promo: PromoCode) -> dict:
    # Naive UTC, as the stored holds' expiry.
    uses = await repo.count_day_uses(promo.id, now=datetime.utcnow())
    hosts = sum(1 for h in await repo.day_hosts(promo.id) if h.left_at is None)
    return {**PromoCodeResponse.model_validate(promo).model_dump(), "uses": uses, "hosts": hosts}


@day_router.get("/promo-codes", response_model=list[DayPromoItem])
async def list_promo_codes(session: AsyncSession = Depends(get_session)):
    repo = SqlPromoCodeRepository(session)
    return [await _promo_item(repo, p) for p in await repo.list_day()]


@day_router.post("/promo-codes", response_model=DayPromoItem, status_code=status.HTTP_201_CREATED)
async def add_promo_code(body: PromoCodeCreate, session: AsyncSession = Depends(get_session)):
    """The same fields and rules as a host's code, with no company: each host agrees to it on its own."""
    promo = PromoCode(company_id=None, **{**body.model_dump(), "code": normalise_code(body.code)})
    try:
        promo.check()
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(e))
    repo = SqlPromoCodeRepository(session)
    try:
        promo = await repo.add_day(promo)
    except CodeTakenError:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This code name is taken")
    answer = await _promo_item(repo, promo)
    await session.commit()
    # After the commit: a notice that fails must not undo the code. Only the making tells the hosts.
    try:
        await notify_day_code_made(session, promo)
        await session.commit()
    except Exception:
        await session.rollback()
        logger.exception("The owners were not told of the Day code %s", promo.id)
    return answer


@day_router.patch("/promo-codes/{promo_id}", response_model=DayPromoItem)
async def switch_promo_code(promo_id: uuid.UUID, body: DayPromoPatch, session: AsyncSession = Depends(get_session)):
    """Only on or off."""
    repo = SqlPromoCodeRepository(session)
    promo = await repo.set_day_active(promo_id, body.is_active)
    if promo is None:
        raise _no_such_code()
    answer = await _promo_item(repo, promo)
    await session.commit()
    return answer


@day_router.get("/promo-codes/{promo_id}", response_model=DayPromoDetail)
async def get_promo_code(promo_id: uuid.UUID, session: AsyncSession = Depends(get_session)):
    """The code and who takes part now. Hosts that left are not listed; their bookings stay in the total."""
    repo = SqlPromoCodeRepository(session)
    promo = await repo.get_day(promo_id)
    if promo is None:
        raise _no_such_code()
    by_company = await repo.day_uses_by_company(promo_id, now=datetime.utcnow())
    return {
        **await _promo_item(repo, promo),
        "participants": [
            DayPromoHost(company_id=h.company_id, company_name=h.company_name, site_slug=h.site_slug,
                         uses=by_company.get(h.company_id, 0))
            for h in await repo.day_participants(promo_id)
        ],
    }
