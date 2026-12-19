"""The guests' bot's messages about a guest's own booking: confirmed, the way in is open, thank you.

Who and when is the whole job: a message to the wrong person or about an old stay cannot be
taken back. So a message is planned from the booking's state, never from the place a button
was pressed (a stay is confirmed by a payment, by hand, by the CRM and by Channex), and each
rule is checked again on fresh data just before sending.

Stay times are the host's local wall clock; `created_at` and the server's clock are UTC.
"""

from __future__ import annotations

import html
import logging
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from urllib.parse import quote
from zoneinfo import ZoneInfo

from app.application.booking.guest_panel import access_lead_hours
from app.application.guest_app.texts import FOOTERS, HOURS, MESSAGES, MONTHS, NIGHTS, counted, pick_language
from app.domain.booking.repositories import BookingPaymentRepository
from app.domain.booking.value_objects import BookingSource, BookingStatus, RentalMode
from app.domain.guest_app.entities import (
    BOOKING_KINDS,
    AnnouncementStatus,
    ButtonKind,
    GuestMessage,
    MessageKind,
    MessageStatus,
    MessageStay,
)
from app.domain.guest_app.repositories import AnnouncementRepository, GuestAccountRepository, GuestMessageRepository
from app.domain.settings.entities import DEFAULT_TIME_ZONE, CompanySettings
from app.domain.settings.repositories import CompanySettingsRepository

logger = logging.getLogger(__name__)

_LIVE = {BookingStatus.CONFIRMED.value, BookingStatus.CHECKED_IN.value}
# The listing sites thank their guests themselves, and a stay sold there is the site's guest.
_NO_THANKS_SOURCES = {BookingSource.AIRBNB.value, BookingSource.BOOKING.value}
# The thanks come in the host's daytime, within a day of check-out.
_THANKS_FROM_HOUR, _THANKS_UNTIL_HOUR = 10, 21
_THANKS_WITHIN = timedelta(hours=24)
# Telegram lets a bot delete a message for 48 hours; an older one can only be edited.
_DELETABLE_FOR = timedelta(hours=48)
_TITLES = {
    MessageKind.BOOKING_CONFIRMED: "confirmed_title",
    MessageKind.BOOKING_ACCESS: "access_title",
    MessageKind.BOOKING_THANKS: "thanks_title",
}


@dataclass(frozen=True)
class Clock:
    """A host's wall clock at one moment, and the moment a booking was entered on it."""

    now: datetime
    entered: datetime


def host_clock(stay: MessageStay, company: CompanySettings | None, now: datetime) -> Clock:
    """`now` is aware; the result is naive local time, comparable with check-in and check-out."""
    zone = ZoneInfo(company.time_zone if company and company.time_zone else DEFAULT_TIME_ZONE)
    entered = stay.created_at.replace(tzinfo=timezone.utc)
    return Clock(
        now=now.astimezone(zone).replace(tzinfo=None),
        entered=entered.astimezone(zone).replace(tzinfo=None),
    )


def is_due(kind: MessageKind, stay: MessageStay, company: CompanySettings | None, paid: Decimal, now: datetime) -> bool:
    clock = host_clock(stay, company, now)
    if kind == MessageKind.BOOKING_CONFIRMED:
        # A stay entered after its check-in (most of production: entered after the guest left)
        # was never news to the guest.
        return (
            stay.status == BookingStatus.CONFIRMED.value
            and clock.entered < stay.check_in
            and clock.now < stay.check_in
        )
    if kind == MessageKind.BOOKING_ACCESS:
        # The /g/ page's own rule for the way in: live, paid in full, from the lead time to check-out.
        opens = stay.check_in - timedelta(hours=access_lead_hours(company, stay.rental_mode))
        return (
            stay.status in _LIVE
            and paid >= stay.total_price
            and opens <= clock.now < stay.check_out
            and clock.entered < stay.check_in
        )
    if kind == MessageKind.BOOKING_THANKS:
        # Not a hold either: a stay nobody confirmed did not happen.
        return (
            stay.status in _LIVE | {BookingStatus.CHECKED_OUT.value, BookingStatus.COMPLETED.value}
            and stay.source not in _NO_THANKS_SOURCES
            and stay.check_out <= clock.now < stay.check_out + _THANKS_WITHIN
            and _THANKS_FROM_HOUR <= clock.now.hour < _THANKS_UNTIL_HOUR
            and clock.entered < stay.check_out
        )
    return False


def open_in_app(app_url: str, path: str | None) -> str:
    """The guest app, opened on a page of Day: every bot button goes through /me, which signs
    the guest in and then moves inside the app. `path` may carry a query (`/almaty?promo=X`)."""
    if not path:
        return app_url
    return f"{app_url}?go={quote(path, safe='')}"


def _day(moment: datetime, lang: str) -> str:
    month = MONTHS[lang][moment.month - 1]
    return f"{moment.day} {month}"


def _dates(stay: MessageStay, lang: str, today: datetime) -> str:
    """"24–27 января", "30 января – 2 февраля"; the year only when it is not this one."""
    start, end = stay.check_in, stay.check_out
    if stay.rental_mode == RentalMode.HOURLY.value:
        text = f"{_day(start, lang)}, {start:%H:%M}–{end:%H:%M}"
    elif start.month == end.month and start.year == end.year:
        text = f"{start.day}–{_day(end, lang)}"
    else:
        text = f"{_day(start, lang)} – {_day(end, lang)}"
    if end.year != today.year:
        text += f" {end.year}"
    return text


def _flat_in_a_sentence(stay: MessageStay) -> str:
    """«Уютная студия на Достык», ЖК «Нурлы Тау»: the flat's name quoted, then the complex's."""
    name = stay.flat_name if "«" in stay.flat_name else f"«{stay.flat_name}»"
    text = html.escape(name)
    return f"{text}, {html.escape(stay.complex_name)}" if stay.complex_name else text


def render(
    kind: MessageKind, stay: MessageStay, local_now: datetime, invite: bool = False, paid_in_full: bool = False
) -> str:
    lang = pick_language(stay.language, None)
    words = MESSAGES[lang]
    flat = _flat_in_a_sentence(stay)
    host = html.escape(stay.host)
    if kind == MessageKind.BOOKING_CONFIRMED:
        waits = words["waits"].format(flat=flat)
        name = stay.guest_name.strip()
        greeting = f"{words['hello'].format(name=html.escape(name))} {waits}" if name else waits
        if stay.rental_mode == RentalMode.HOURLY.value:
            hours = round((stay.check_out - stay.check_in).total_seconds() / 3600)
            stay_lines = f"{_dates(stay, lang, local_now)}, {counted(hours, HOURS, lang)}"
        else:
            nights = (stay.check_out.date() - stay.check_in.date()).days
            times = words["stay_times"].format(check_in=f"{stay.check_in:%H:%M}", check_out=f"{stay.check_out:%H:%M}")
            stay_lines = f"{_dates(stay, lang, local_now)}, {counted(nights, NIGHTS, lang)}\n{times}"
        up_next = words["next"].format(
            what=words["what_code"] if stay.has_door_code else words["what_plain"],
            when=words["when_paid"] if paid_in_full else words["when_unpaid"],
        )
        title, host_line = f"<b>{words['confirmed_title']}</b>", words["host_line"].format(host=host)
        return "\n\n".join([title, greeting, stay_lines, up_next, host_line])
    if kind == MessageKind.BOOKING_ACCESS:
        days_ahead = (stay.check_in.date() - local_now.date()).days
        time_ = f"{stay.check_in:%H:%M}"
        if days_ahead == 0:
            arrive = words["arrive_today"].format(time=time_, flat=flat)
        elif days_ahead == 1:
            arrive = words["arrive_tomorrow"].format(date=_day(stay.check_in, lang), time=time_, flat=flat)
        elif days_ahead > 1:
            arrive = words["arrive_on"].format(date=_day(stay.check_in, lang), time=time_, flat=flat)
        else:
            # Paid in full during the stay: the guest is in, the arrival is no news.
            arrive = ""
        where = words["access_with_code"] if stay.has_door_code else words["access_plain"]
        if arrive:
            where = f"{where} {words['access_ahead']}"
        parts = [f"<b>{words['access_title']}</b>", arrive, where, words["access_help"].format(host=host)]
        return "\n\n".join(p for p in parts if p)
    if kind == MessageKind.BOOKING_THANKS:
        place = stay.complex_name or stay.flat_name
        if "«" not in place:
            place = f"«{place}»"
        body = words["thanks_body"].format(place=html.escape(place), host=host)
        text = f"<b>{words['thanks_title']}</b>\n\n{body}"
        # Only a host that accepts invited guests: without it the friend's code would not work.
        return f"{text}\n\n{words['thanks_invite']}" if invite else text
    raise ValueError(f"Not a booking message: {kind}")


def short_line(kind: MessageKind, stay: MessageStay, local_now: datetime) -> str:
    """What an older message of a booking becomes when it is too old to delete: «Бронь подтверждена · 10–13 января»."""
    lang = pick_language(stay.language, None)
    return f"{MESSAGES[lang][_TITLES[kind]]} · {_dates(stay, lang, local_now)}"


def markup(kind: MessageKind, stay: MessageStay, app_url: str, invite: bool = False) -> dict | None:
    lang = pick_language(stay.language, None)
    if kind == MessageKind.BOOKING_THANKS:
        if not invite:
            return None
        button = {"text": MESSAGES[lang]["invite_button"], "web_app": {"url": open_in_app(app_url, "/me/friends")}}
        return {"inline_keyboard": [[button]]}
    path = f"/g/{stay.guest_code}" if stay.guest_code else None
    button = {"text": MESSAGES[lang]["open_booking"], "web_app": {"url": open_in_app(app_url, path)}}
    return {"inline_keyboard": [[button]]}


def render_announcement(text: str, lang: str) -> str:
    """The first line bold, the rest as typed, all escaped (the bot sends HTML); then the way to stop."""
    first, _, rest = text.partition("\n")
    body = f"<b>{html.escape(first, quote=False)}</b>"
    if rest:
        body += "\n" + html.escape(rest, quote=False)
    return f"{body}\n\n{html.escape(FOOTERS[lang], quote=False)}"


def announcement_path(slug: str | None, promo_code: str | None) -> str:
    """The catalogue (with a Day code when there is one), or one host's page with the host's code."""
    if slug is None:
        return "/" + (f"?promo={quote(promo_code, safe='')}" if promo_code else "")
    return f"/{slug}" + (f"?promo={quote(promo_code, safe='')}" if promo_code else "")


def announcement_markup(label: str, app_url: str, path: str) -> dict:
    return {"inline_keyboard": [[{"text": label, "web_app": {"url": open_in_app(app_url, path)}}]]}


@dataclass(frozen=True)
class PhotoRef:
    """An announcement's photo: where it is stored and Telegram's name for it, once there is one."""

    announcement_id: uuid.UUID
    key: str
    file_id: str | None


@dataclass(frozen=True)
class Outgoing:
    """A claimed row and what to send for it; no `text` means the row was closed without sending
    (a booking row no longer due is deleted, an announcement row of a guest who left is skipped)."""

    message: GuestMessage
    chat_id: str = ""
    text: str = ""
    markup: dict | None = None
    photo: PhotoRef | None = None
    # A booking's message: the stay as just read, and the host's clock, for cleaning the older one.
    stay: MessageStay | None = None
    local_now: datetime | None = None


@dataclass(frozen=True)
class Older:
    """An older message of the booking still in the chat: deleted while Telegram allows, else shortened."""

    message: GuestMessage
    chat_id: str
    deletable: bool
    line: str


class GuestMessagesService:
    def __init__(
        self,
        messages: GuestMessageRepository,
        accounts: GuestAccountRepository,
        payments: BookingPaymentRepository,
        company_settings: CompanySettingsRepository,
        *,
        app_url: str,
        announcements: AnnouncementRepository | None = None,
    ) -> None:
        self._messages = messages
        self._accounts = accounts
        self._payments = payments
        self._settings = company_settings
        self._app_url = app_url
        self._announcements = announcements

    async def _due(self, stays: list[MessageStay], now: datetime) -> list[tuple[MessageStay, MessageKind]]:
        if not stays:
            return []
        planned = await self._messages.planned([s.booking_id for s in stays])
        paid = await self._payments.sum_paid_by_bookings([s.booking_id for s in stays])
        companies: dict = {}
        due = []
        for stay in stays:
            if stay.company_id not in companies:
                companies[stay.company_id] = await self._settings.get_by_company(stay.company_id)
            try:
                for kind in BOOKING_KINDS:
                    if (stay.booking_id, kind) in planned:
                        continue
                    if is_due(kind, stay, companies[stay.company_id], paid.get(stay.booking_id, Decimal("0")), now):
                        due.append((stay, kind))
            except Exception as exc:
                # One stay's bad data must not hold the other guests' messages; it is looked at again next round.
                logger.error("Guest messages: booking %s not planned: %s", stay.booking_id, type(exc).__name__)
        return due

    async def plan(self, now: datetime) -> None:
        """Queue every booking message that is due now and has no row yet. `now` is aware."""
        stays = await self._messages.stays_to_plan(_naive_utc(now))
        due = await self._due(stays, now)
        await self._messages.add_many(
            [GuestMessage(account_id=s.account_id, booking_id=s.booking_id, kind=k) for s, k in due]
        )

    async def skip_due(self, phone: str, now: datetime) -> None:
        """A number was just linked: what is already due is in the cabinet, not news. Rows go in
        as skipped, in the linking's own transaction; later events of the same stays still come."""
        stays = await self._messages.stays_to_plan(_naive_utc(now), phone=phone)
        due = await self._due(stays, now)
        await self._messages.add_many(
            [
                GuestMessage(account_id=s.account_id, booking_id=s.booking_id, kind=k, status=MessageStatus.SKIPPED)
                for s, k in due
            ]
        )

    async def claim(self, now: datetime) -> GuestMessage | None:
        """Claim one due row, locked until the caller's transaction ends."""
        return await self._messages.claim_next(_naive_utc(now))

    async def prepare(self, message: GuestMessage, now: datetime) -> Outgoing:
        """Check a claimed row again on fresh data. A row whose event is no longer due is deleted
        and comes back without text."""
        if message.announcement_id is not None:
            return await self._announcement_outgoing(message)
        stay = await self._messages.stay(message.booking_id, message.account_id)
        if stay is not None:
            company = await self._settings.get_by_company(stay.company_id)
            paid = (await self._payments.sum_paid_by_bookings([stay.booking_id])).get(stay.booking_id, Decimal("0"))
        if stay is None or not is_due(message.kind, stay, company, paid, now):
            # Deleted, not skipped: if the event comes due again (paid again after a refund, new
            # dates, another linked guest's number, a thanks past 21:00), the planner inserts it
            # again by the same is_due, so this cannot loop.
            await self._messages.delete(message.id)
            return Outgoing(message)
        local_now = host_clock(stay, company, now).now
        paid_in_full = paid >= stay.total_price
        # The company was read just above: a host that stopped accepting invited guests sends no invitation.
        invite = bool(company and company.accepts_referrals)
        return Outgoing(
            message,
            chat_id=str(stay.telegram_id),
            text=render(message.kind, stay, local_now, invite, paid_in_full),
            markup=markup(message.kind, stay, self._app_url, invite),
            stay=stay,
            local_now=local_now,
        )

    async def older(self, sent: Outgoing, now: datetime) -> list[Older]:
        """The booking's earlier messages still in this guest's chat, once `sent` is there: one booking keeps
        one live message. Another account's rows are in another chat and are left alone."""
        if sent.stay is None:
            return []
        kinds = BOOKING_KINDS[: BOOKING_KINDS.index(sent.message.kind)]
        if not kinds:
            return []
        moment = _naive_utc(now)
        return [
            Older(
                message=m,
                chat_id=sent.chat_id,
                deletable=m.sent_at is not None and moment - m.sent_at < _DELETABLE_FOR,
                line=short_line(m.kind, sent.stay, sent.local_now),
            )
            for m in await self._messages.live(sent.stay.booking_id, kinds)
            if m.account_id == sent.message.account_id
        ]

    async def cleaned(self, message: GuestMessage) -> None:
        """Cleaned once: the id is forgotten."""
        message.telegram_message_id = None
        await self._messages.update(message)

    async def forget_chat(self, account_id: uuid.UUID) -> None:
        """The account moved to another Telegram: its old messages are in a chat that is no longer its own.
        A message id means nothing in another chat, and deleting by it there could take the wrong message."""
        await self._messages.forget_chat(account_id)

    async def _announcement_outgoing(self, message: GuestMessage) -> Outgoing:
        """An announcement row, looked at again on fresh data: the guest may have said /stop, blocked
        the bot or unlinked since the press. Such a row is closed as skipped and never sent."""
        announcement = await self._announcements.get(message.announcement_id)
        account = await self._accounts.get_by_id(message.account_id)
        if (
            announcement is None
            or announcement.status != AnnouncementStatus.SENDING
            or account is None
            or account.telegram_id is None
            or account.blocked_at is not None
            or account.wants_news is not True
        ):
            message.status = MessageStatus.SKIPPED
            message.next_attempt_at = None
            await self._messages.update(message)
            return Outgoing(message)
        markup = None
        if announcement.button_kind != ButtonKind.NONE:
            # Read fresh: a host that left the catalogue or a code switched off since the press gives no
            # link to a page that is not there; the text still goes.
            slug = None
            if announcement.button_kind == ButtonKind.HOST and announcement.host_company_id:
                slug = await self._announcements.host_slug(announcement.host_company_id)
            if announcement.button_kind == ButtonKind.CATALOG or slug:
                code = None
                host, promo = announcement.host_company_id, announcement.promo_code_id
                if promo and host:
                    code = await self._announcements.promo_code(host, promo)
                elif promo and announcement.button_kind == ButtonKind.CATALOG:
                    code = await self._announcements.day_promo_code(promo)
                markup = announcement_markup(
                    announcement.button_label or "", self._app_url, announcement_path(slug, code)
                )
        photo = (
            PhotoRef(announcement.id, announcement.photo_key, announcement.photo_file_id)
            if announcement.photo_key
            else None
        )
        return Outgoing(
            message,
            chat_id=str(account.telegram_id),
            text=render_announcement(announcement.text, pick_language(account.language, None)),
            markup=markup,
            photo=photo,
        )

    async def remember_photo(self, photo: PhotoRef, file_id: str | None) -> None:
        await self._announcements.set_photo_file_id(photo.announcement_id, photo.key, file_id)

    async def finish_announcements(self) -> None:
        """Every announcement whose rows are all done becomes `sent`: after the last row, and after a restart."""
        if self._announcements is not None:
            await self._announcements.finish_done()

    async def sent(self, message: GuestMessage, now: datetime, telegram_message_id: int | None = None) -> None:
        message.status = MessageStatus.SENT
        message.sent_at = _naive_utc(now)
        message.telegram_message_id = telegram_message_id
        message.next_attempt_at = None
        message.error = None
        await self._messages.update(message)

    async def blocked(self, message: GuestMessage, now: datetime) -> None:
        """The guest blocked the bot: this row fails, and the account is marked so no other row
        of it is sent (each is checked again before sending)."""
        message.status = MessageStatus.FAILED
        message.next_attempt_at = None
        message.error = "blocked"
        await self._messages.update(message)
        await self._accounts.block(message.account_id, _naive_utc(now))

    async def failed(self, message: GuestMessage, error: str, now: datetime) -> None:
        message.fail_once(error, _naive_utc(now))
        await self._messages.update(message)


def _naive_utc(now: datetime) -> datetime:
    return now.astimezone(timezone.utc).replace(tzinfo=None)
