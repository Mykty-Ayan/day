from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import Date, Uuid, cast, delete, exists, func, literal, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.types import Integer, String

from app.domain.guest_app.entities import (
    Announcement,
    AnnouncementCounts,
    AnnouncementStatus,
    ButtonKind,
    HostTarget,
    MessageKind,
    MessageStatus,
    PromoOption,
)
from app.domain.guest_app.repositories import AnnouncementRepository, AudienceChanged
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.infrastructure.models.guest_app import AnnouncementModel, GuestAccountModel, GuestMessageModel
from app.infrastructure.models.promo import PromoCodeModel
from app.infrastructure.models.settings import CompanySettingsModel
from app.infrastructure.models.site import CompanySiteModel

_CONTENT = ("text", "photo_key", "photo_file_id", "button_label", "host_company_id", "promo_code_id")


def _entity(m: AnnouncementModel) -> Announcement:
    return Announcement(
        id=m.id,
        button_kind=ButtonKind(m.button_kind),
        status=AnnouncementStatus(m.status),
        created_by=m.created_by,
        created_at=m.created_at,
        sent_by=m.sent_by,
        sent_at=m.sent_at,
        tested_at=m.tested_at,
        **{name: getattr(m, name) for name in _CONTENT},
    )


def _in_catalog(stmt):
    """A host a guest can reach from the catalogue: its owner's tick and Day's yes (the same two
    conditions as the catalogue's own `_in_catalog`, without the flats)."""
    return stmt.where(CompanySiteModel.in_catalog.is_(True), CompanySiteModel.catalog_review == "approved")


def _bookable(stmt):
    """A code a guest can still use: on, and not past its last day, which is inclusive by the host's own
    clock (the boundary of `CheckPromoCodeService`; a host without settings keeps the default zone)."""
    today = cast(func.timezone(func.coalesce(CompanySettingsModel.time_zone, "Asia/Almaty"), func.now()), Date)
    return stmt.outerjoin(CompanySettingsModel, CompanySettingsModel.company_id == PromoCodeModel.company_id).where(
        PromoCodeModel.is_active.is_(True), or_(PromoCodeModel.book_until.is_(None), PromoCodeModel.book_until >= today)
    )


def _day_bookable(stmt):
    # A Day code belongs to no company, so the settings join of `_bookable` would find no clock.
    today = cast(func.timezone(DEFAULT_TIME_ZONE, func.now()), Date)
    return stmt.where(
        PromoCodeModel.company_id.is_(None),
        PromoCodeModel.is_active.is_(True),
        or_(PromoCodeModel.book_until.is_(None), PromoCodeModel.book_until >= today),
    )


def _is_audience():
    return (
        GuestAccountModel.wants_news.is_(True),
        GuestAccountModel.telegram_id.is_not(None),
        GuestAccountModel.blocked_at.is_(None),
    )


class SqlAnnouncementRepository(AnnouncementRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get(self, announcement_id: uuid.UUID) -> Announcement | None:
        # populate_existing: a row read earlier in this session shows what the database holds now.
        model = await self._session.scalar(
            select(AnnouncementModel)
            .where(AnnouncementModel.id == announcement_id)
            .execution_options(populate_existing=True)
        )
        return _entity(model) if model else None

    async def list(self) -> list[Announcement]:
        rows = await self._session.scalars(
            select(AnnouncementModel).order_by(AnnouncementModel.created_at.desc(), AnnouncementModel.id)
        )
        return [_entity(m) for m in rows]

    async def counts(self, ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, AnnouncementCounts]:
        if not ids:
            return {}
        rows = await self._session.execute(
            select(GuestMessageModel.announcement_id, GuestMessageModel.status, func.count())
            .where(GuestMessageModel.announcement_id.in_(ids))
            .group_by(GuestMessageModel.announcement_id, GuestMessageModel.status)
        )
        by_status: dict[uuid.UUID, dict[str, int]] = {}
        for announcement_id, status, number in rows:
            by_status.setdefault(announcement_id, {})[status] = number
        counts = {}
        for announcement_id, found in by_status.items():
            counts[announcement_id] = AnnouncementCounts(
                recipients=sum(found.values()),
                sent=found.get(MessageStatus.SENT.value, 0),
                waiting=found.get(MessageStatus.PENDING.value, 0),
                failed=found.get(MessageStatus.FAILED.value, 0) + found.get(MessageStatus.SKIPPED.value, 0),
            )
        return counts

    async def add(self, announcement: Announcement) -> None:
        self._session.add(
            AnnouncementModel(
                id=announcement.id,
                button_kind=announcement.button_kind.value,
                status=announcement.status.value,
                created_by=announcement.created_by,
                created_at=announcement.created_at,
                **{name: getattr(announcement, name) for name in _CONTENT},
            )
        )
        await self._session.flush()

    async def update_draft(self, announcement: Announcement) -> bool:
        # The conditional UPDATE is the guard: a send that began first leaves no draft to change.
        result = await self._session.execute(
            update(AnnouncementModel)
            .where(AnnouncementModel.id == announcement.id, AnnouncementModel.status == AnnouncementStatus.DRAFT.value)
            .values(
                button_kind=announcement.button_kind.value,
                tested_at=None,
                **{name: getattr(announcement, name) for name in _CONTENT},
            )
        )
        return result.rowcount == 1

    async def delete_draft(self, announcement_id: uuid.UUID) -> bool:
        result = await self._session.execute(
            delete(AnnouncementModel).where(
                AnnouncementModel.id == announcement_id, AnnouncementModel.status == AnnouncementStatus.DRAFT.value
            )
        )
        return result.rowcount == 1

    async def mark_tested(self, announcement: Announcement, now: datetime) -> bool:
        same = [
            getattr(AnnouncementModel, name).is_not_distinct_from(getattr(announcement, name)) for name in _CONTENT
        ]
        # photo_file_id is the worker's own bookkeeping, not what the staff tested.
        same = [c for c, name in zip(same, _CONTENT) if name != "photo_file_id"]
        result = await self._session.execute(
            update(AnnouncementModel)
            .where(
                AnnouncementModel.id == announcement.id,
                AnnouncementModel.status == AnnouncementStatus.DRAFT.value,
                AnnouncementModel.button_kind == announcement.button_kind.value,
                *same,
            )
            .values(tested_at=now)
        )
        return result.rowcount == 1

    async def set_photo_file_id(self, announcement_id: uuid.UUID, photo_key: str, file_id: str | None) -> None:
        await self._session.execute(
            update(AnnouncementModel)
            .where(AnnouncementModel.id == announcement_id, AnnouncementModel.photo_key == photo_key)
            .values(photo_file_id=file_id)
        )

    async def audience(self) -> int:
        return await self._session.scalar(select(func.count()).select_from(GuestAccountModel).where(*_is_audience()))

    async def start_sending(self, announcement_id: uuid.UUID, user_id: uuid.UUID, expected: int, now: datetime) -> int:
        # One savepoint: when the number differs, nothing of the two statements stays.
        async with self._session.begin_nested():
            moved = await self._session.execute(
                update(AnnouncementModel)
                .where(
                    AnnouncementModel.id == announcement_id,
                    AnnouncementModel.status == AnnouncementStatus.DRAFT.value,
                    AnnouncementModel.tested_at.is_not(None),
                )
                .values(status=AnnouncementStatus.SENDING.value, sent_by=user_id, sent_at=now)
            )
            if moved.rowcount != 1:
                raise LookupError("Not a tested draft")
            rows = await self._session.execute(
                insert(GuestMessageModel).from_select(
                    ["id", "account_id", "announcement_id", "kind", "status", "attempts", "created_at"],
                    select(
                        func.gen_random_uuid(),
                        GuestAccountModel.id,
                        cast(literal(announcement_id), Uuid),
                        cast(literal(MessageKind.ANNOUNCEMENT.value), String),
                        cast(literal(MessageStatus.PENDING.value), String),
                        cast(literal(0), Integer),
                        literal(now),
                    ).where(*_is_audience()),
                )
            )
            if rows.rowcount != expected or rows.rowcount == 0:
                raise AudienceChanged(rows.rowcount)
            return rows.rowcount

    async def finish_done(self) -> None:
        pending = exists().where(
            GuestMessageModel.announcement_id == AnnouncementModel.id,
            GuestMessageModel.status == MessageStatus.PENDING.value,
        )
        await self._session.execute(
            update(AnnouncementModel)
            .where(AnnouncementModel.status == AnnouncementStatus.SENDING.value, ~pending)
            .values(status=AnnouncementStatus.SENT.value)
        )

    async def hosts(self) -> list[HostTarget]:
        # Day's staff pick among every host in the catalogue: the one place a query crosses companies,
        # and it reads a site's title and address and a code's text, nothing of bookings or guests.
        sites = (
            await self._session.execute(
                _in_catalog(select(CompanySiteModel.company_id, CompanySiteModel.title, CompanySiteModel.slug))
                .order_by(CompanySiteModel.title, CompanySiteModel.slug)
            )
        ).all()
        promos = await self._session.execute(
            _bookable(select(PromoCodeModel).where(PromoCodeModel.company_id.in_([s[0] for s in sites])))
            .order_by(PromoCodeModel.code)
        )
        by_company: dict[uuid.UUID, list[PromoOption]] = {}
        for p in promos.scalars():
            by_company.setdefault(p.company_id, []).append(
                PromoOption(p.id, p.code, p.discount_percent, p.discount_fixed)
            )
        return [HostTarget(c, title, slug, tuple(by_company.get(c, ()))) for c, title, slug in sites]

    async def host_slug(self, company_id: uuid.UUID, *, lock: bool = False) -> str | None:
        stmt = _in_catalog(select(CompanySiteModel.slug).where(CompanySiteModel.company_id == company_id))
        if lock:
            stmt = stmt.with_for_update(read=True)
        return await self._session.scalar(stmt)

    async def promo_code(self, company_id: uuid.UUID, promo_id: uuid.UUID, *, lock: bool = False) -> str | None:
        # Never a Day code, even for a company_id of None: `== None` would read as IS NULL.
        stmt = _bookable(select(PromoCodeModel.code)).where(
            PromoCodeModel.id == promo_id,
            PromoCodeModel.company_id.is_not(None),
            PromoCodeModel.company_id == company_id,
        )
        if lock:
            # Locks the code's row only: the settings row joined for the clock is not ours to hold.
            stmt = stmt.with_for_update(read=True, of=PromoCodeModel)
        return await self._session.scalar(stmt)

    async def day_promo_code(self, promo_id: uuid.UUID, *, lock: bool = False) -> str | None:
        # Reads a code that belongs to no company, on purpose: a Day code works at every host. Its last
        # day is counted by Day's default zone, because an announcement has no host to give a clock.
        stmt = _day_bookable(select(PromoCodeModel.code)).where(PromoCodeModel.id == promo_id)
        if lock:
            stmt = stmt.with_for_update(read=True)
        return await self._session.scalar(stmt)

    async def day_promo_options(self) -> list[PromoOption]:
        # Same reason and same clock as `day_promo_code`.
        rows = await self._session.scalars(_day_bookable(select(PromoCodeModel)).order_by(PromoCodeModel.code))
        return [PromoOption(p.id, p.code, p.discount_percent, p.discount_fixed) for p in rows]
