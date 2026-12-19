"""Day's announcements: staff write news, try it on themselves, send it once to the guests who agreed.

One wrong press reaches every guest and cannot be taken back, so each step refuses what it is not
sure of: a mailing is sent only from a tested draft, to the number the staff member saw, with a button
that leads where it says, and the move from draft to sending happens once whatever the number of presses.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Protocol

from app.application.auth.telegram_codes import private_chat_of
from app.application.guest_app.messages import (
    PhotoRef,
    announcement_markup,
    announcement_path,
    render_announcement,
)
from app.application.guest_app.texts import FOOTERS
from app.domain.auth.repositories import UserRepository
from app.domain.guest_app.entities import (
    Announcement,
    AnnouncementCounts,
    AnnouncementStatus,
    ButtonKind,
    HostTarget,
    PromoOption,
)
from app.domain.guest_app.repositories import AnnouncementRepository, AudienceChanged
from app.domain.messaging.repositories import ChannelIdentityRepository

logger = logging.getLogger(__name__)

# Telegram's limits, counted in UTF-16 code units after the markup is taken out.
LIMIT_WITH_PHOTO = 1024
LIMIT_WITHOUT_PHOTO = 4096
BUTTON_LABEL_MAX = 40


def utf16_len(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


# The footer of the longest language is kept free in every text: the guest's language is not known
# until the row is sent, and a text that fits in one must fit in all.
_FOOTER_RESERVE = max(utf16_len(f"\n\n{footer}") for footer in FOOTERS.values())


def normalise(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n").strip()


def counted_length(text: str) -> int:
    """What the text takes of the limit, the footer included."""
    return utf16_len(text) + _FOOTER_RESERVE


def limit_for(has_photo: bool) -> int:
    return LIMIT_WITH_PHOTO if has_photo else LIMIT_WITHOUT_PHOTO


def title_of(text: str) -> str:
    return text.partition("\n")[0]


class Refused(Exception):
    """A request the staff member can read the reason of: an HTTP status and a code the page knows."""

    def __init__(self, status: int, code: str, **extra) -> None:
        self.status, self.code, self.extra = status, code, extra
        super().__init__(code)


class PhotoStore(Protocol):
    async def put(self, announcement_id: uuid.UUID, jpeg: bytes) -> str: ...
    async def read(self, key: str) -> bytes: ...
    async def delete(self, key: str) -> None: ...
    def url(self, key: str) -> str: ...


class TelegramGone(Exception):
    """Raised by the sender of a test when the chat cannot be written to."""


@dataclass(frozen=True)
class Detail:
    announcement: Announcement
    counts: AnnouncementCounts
    # None once it is not a draft.
    audience: int | None
    length: int
    limit: int


class AnnouncementsService:
    def __init__(
        self,
        announcements: AnnouncementRepository,
        users: UserRepository,
        identities: ChannelIdentityRepository,
        photos: PhotoStore,
        *,
        app_url: str,
    ) -> None:
        self._repo = announcements
        self._users = users
        self._identities = identities
        self._photos = photos
        self._app_url = app_url
        # Photos no row points to any more: removed once the change is committed.
        self.stale_keys: list[str] = []

    # ---- reading ----

    async def listing(self) -> list[tuple[Announcement, AnnouncementCounts]]:
        rows = await self._repo.list()
        counts = await self._repo.counts([a.id for a in rows])
        return [(a, counts.get(a.id, AnnouncementCounts())) for a in rows]

    async def detail(self, announcement_id: uuid.UUID) -> Detail:
        a = await self._draft_or_any(announcement_id)
        counts = (await self._repo.counts([a.id])).get(a.id, AnnouncementCounts())
        audience = await self._repo.audience() if a.status == AnnouncementStatus.DRAFT else None
        return Detail(a, counts, audience, counted_length(a.text), limit_for(bool(a.photo_key)))

    def photo_url(self, announcement: Announcement) -> str | None:
        return self._photos.url(announcement.photo_key) if announcement.photo_key else None

    async def targets(self) -> list[HostTarget]:
        return await self._repo.hosts()

    async def day_codes(self) -> list[PromoOption]:
        return await self._repo.day_promo_options()

    async def _draft_or_any(self, announcement_id: uuid.UUID) -> Announcement:
        a = await self._repo.get(announcement_id)
        if a is None:
            raise Refused(404, "not_found")
        return a

    async def _draft(self, announcement_id: uuid.UUID) -> Announcement:
        a = await self._draft_or_any(announcement_id)
        if a.status != AnnouncementStatus.DRAFT:
            raise Refused(409, "not_draft")
        return a

    # ---- writing ----

    async def create(self, user_id: uuid.UUID, changes: dict) -> Announcement:
        a = Announcement(text="", created_by=user_id)
        a = await self._checked(self._merged(a, changes))
        await self._repo.add(a)
        return a

    async def update(self, announcement_id: uuid.UUID, changes: dict) -> Announcement:
        before = await self._draft(announcement_id)
        kind = changes.get("button_kind", before.button_kind)
        if kind != before.button_kind and "promo_code_id" not in changes:
            # A code belongs to the kind of button it was chosen for (a host's, or a Day code's).
            changes = {**changes, "promo_code_id": None}
        a = await self._checked(self._merged(before, changes))
        if a == before:
            return before
        return await self._store(a)

    async def delete(self, announcement_id: uuid.UUID) -> None:
        a = await self._draft(announcement_id)
        if not await self._repo.delete_draft(a.id):
            raise Refused(409, "not_draft")
        if a.photo_key:
            self.stale_keys.append(a.photo_key)

    async def set_photo(self, announcement_id: uuid.UUID, jpeg: bytes) -> Announcement:
        before = await self._draft(announcement_id)
        # The text may be fine without a picture and too long with one.
        self._check_length(before.text, has_photo=True)
        key = await self._photos.put(before.id, jpeg)
        try:
            a = await self._store(replace(before, photo_key=key, photo_file_id=None))
        except Exception:
            await self._photos.delete(key)
            raise
        if before.photo_key:
            self.stale_keys.append(before.photo_key)
        return a

    async def remove_photo(self, announcement_id: uuid.UUID) -> Announcement:
        before = await self._draft(announcement_id)
        if not before.photo_key:
            return before
        a = await self._store(replace(before, photo_key=None, photo_file_id=None))
        self.stale_keys.append(before.photo_key)
        return a

    async def remember_photo(self, photo: PhotoRef, file_id: str | None) -> None:
        await self._repo.set_photo_file_id(photo.announcement_id, photo.key, file_id)

    async def read_photo(self, key: str) -> bytes:
        return await self._photos.read(key)

    async def drop_stale(self) -> None:
        """After the commit. A file that cannot be removed is only waste, and is logged."""
        for key in self.stale_keys:
            try:
                await self._photos.delete(key)
            except Exception:
                logger.warning("An announcement photo could not be removed: %s", key, exc_info=True)
        self.stale_keys.clear()

    async def _store(self, a: Announcement) -> Announcement:
        if not await self._repo.update_draft(a):
            raise Refused(409, "not_draft")
        # Any change of the text, the photo or the button voids the test.
        return replace(a, tested_at=None)

    @staticmethod
    def _merged(a: Announcement, changes: dict) -> Announcement:
        a = replace(a, **changes)
        if "text" in changes:
            a = replace(a, text=normalise(a.text))
        if a.button_kind != ButtonKind.HOST:
            a = replace(a, host_company_id=None)
        if a.button_kind not in (ButtonKind.HOST, ButtonKind.CATALOG):
            a = replace(a, promo_code_id=None)
        if a.button_kind == ButtonKind.NONE:
            a = replace(a, button_label=None)
        elif a.button_label is not None:
            a = replace(a, button_label=a.button_label.strip())
        return a

    @staticmethod
    def _check_length(text: str, *, has_photo: bool) -> None:
        length, limit = counted_length(text), limit_for(has_photo)
        if length > limit:
            raise Refused(422, "too_long", limit=limit, length=length, over=length - limit, with_photo=has_photo)

    async def _checked(self, a: Announcement) -> Announcement:
        if not a.text:
            raise Refused(422, "text_required")
        self._check_length(a.text, has_photo=bool(a.photo_key))
        if a.button_kind != ButtonKind.NONE and not a.button_label:
            raise Refused(422, "button_label_required")
        if a.button_kind == ButtonKind.HOST and a.host_company_id is None:
            raise Refused(422, "button_host_required")
        await self._button_path(a, status=422)
        return a

    async def _button_path(self, a: Announcement, *, status: int, lock: bool = False) -> str | None:
        """Where the button leads, checked against the catalogue and the codes right now:
        at saving (422), and again at the test and the send (409), when the world may have moved."""
        if a.button_kind == ButtonKind.NONE:
            return None
        if a.button_kind == ButtonKind.CATALOG:
            code = None
            if a.promo_code_id is not None:
                code = await self._repo.day_promo_code(a.promo_code_id, lock=lock)
                if code is None:
                    raise Refused(status, "promo_not_valid")
            return announcement_path(None, code)
        slug = await self._repo.host_slug(a.host_company_id, lock=lock)
        if slug is None:
            raise Refused(status, "host_not_in_catalog")
        code = None
        if a.promo_code_id is not None:
            code = await self._repo.promo_code(a.host_company_id, a.promo_code_id, lock=lock)
            if code is None:
                raise Refused(status, "promo_not_valid")
        return announcement_path(slug, code)

    # ---- the test and the send ----

    async def test(
        self,
        announcement_id: uuid.UUID,
        user_id: uuid.UUID,
        deliver: Callable[[str, str, dict | None, PhotoRef | None], Awaitable[None]],
        now: datetime,
    ) -> Announcement:
        """Send it to the staff member's own chat. `deliver(chat, text, markup, photo)` raises TelegramGone
        when that chat cannot be written to (the guests' bot was never started)."""
        a = await self._draft(announcement_id)
        user = await self._users.get_by_id(user_id)
        chat = await private_chat_of(self._identities, user) if user else None
        if chat is None:
            raise Refused(409, "link_telegram")
        path = await self._button_path(a, status=409)
        markup = announcement_markup(a.button_label or "", self._app_url, path) if path else None
        photo = PhotoRef(a.id, a.photo_key, a.photo_file_id) if a.photo_key else None
        try:
            await deliver(chat, render_announcement(a.text, "ru"), markup, photo)
        except TelegramGone:
            raise Refused(409, "start_guest_bot") from None
        # Only if it still holds what was just sent: an edit meanwhile leaves it untested.
        if not await self._repo.mark_tested(a, now):
            raise Refused(409, "edited")
        return replace(a, tested_at=now)

    async def send(self, announcement_id: uuid.UUID, user_id: uuid.UUID, expected: int, now: datetime) -> Announcement:
        a = await self._draft(announcement_id)
        if a.tested_at is None:
            raise Refused(409, "not_tested")
        # The host and the code are held against a change until this transaction ends.
        await self._button_path(a, status=409, lock=True)
        try:
            recipients = await self._repo.start_sending(a.id, user_id, expected, now)
        except AudienceChanged as changed:
            if changed.audience == 0:
                raise Refused(409, "no_audience") from None
            raise Refused(409, "audience_changed", audience=changed.audience) from None
        except LookupError:
            # Another press moved it first, or an edit voided the test between the check and the move.
            current = await self._repo.get(a.id)
            if current is not None and current.status == AnnouncementStatus.DRAFT:
                raise Refused(409, "not_tested") from None
            raise Refused(409, "not_draft") from None
        # Who sent what and to how many; never the text, never a phone.
        logger.info("Announcement %s sent by user %s to %s guests", a.id, user_id, recipients)
        return replace(a, status=AnnouncementStatus.SENDING, sent_by=user_id, sent_at=now)
