"""Day's announcements against a real database: the staff's routes, the one press that sends, and the worker
that delivers. «Exactly once, and only to those who agreed» is what every test here is about."""

from __future__ import annotations

import asyncio
import html
import io
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from PIL import Image
from sqlalchemy import text as sql_text

from app.application.guest_app.announcements import counted_length, utf16_len
from app.application.guest_app.messages import render_announcement
from app.infrastructure import guest_message_worker
from app.infrastructure.guest_message_worker import Pacer
from app.infrastructure.messaging.factory import build_guest_messages
from app.infrastructure.messaging.providers import ProviderBadFile, ProviderBlocked, ProviderError, ProviderRetryAfter
from app.infrastructure.models.guest_app import GuestAccountModel
from app.infrastructure.models.promo import PromoCodeModel
from app.infrastructure.repositories.guest_app import SqlGuestAccountRepository
from tests.test_catalog_review import (  # noqa: F401  (api is a fixture)
    _day_routes,
    _host,
    _link_chat,
    _put_in,
    _register,
    _scalar,
    _sql,
    _staff,
)
from tests.test_catalog_review import api as _api  # noqa: F401  (a fixture, used by name)
from tests.test_guest_messages_db import _linked_stay, _local, _now

pytestmark = pytest.mark.integration

BASE = "/api/v1/day/announcements"
RESERVE = counted_length("")  # the longest footer, kept free in every text


# ---------- fakes ----------


class FakePhotos:
    def __init__(self):
        self.files: dict[str, bytes] = {}

    async def put(self, announcement_id, jpeg):
        key = f"announcements/{announcement_id}/{uuid.uuid4()}.jpg"
        self.files[key] = jpeg
        return key

    async def read(self, key):
        return self.files[key]

    async def delete(self, key):
        self.files.pop(key, None)

    def url(self, key):
        return f"https://files.test/{key}?signature=1"


class Bot:
    """The guests' bot: records what it was asked to send, and fails where a test says so."""

    def __init__(self):
        self.is_configured = True
        self.sent: list[tuple[str, str, dict | None]] = []  # chat, text, markup
        self.photos: list[tuple[str, str | bytes]] = []  # chat, file_id or bytes
        self.calls = 0
        self.errors: dict[int, Exception] = {}  # the n-th call fails once
        self.chat_errors: dict[str, Exception] = {}
        self.hook = None  # async (n) called before the n-th send
        self.bad_file_ids: set[str] = set()
        self.next_file_id = "FILE-1"

    async def _enter(self, to):
        self.calls += 1
        if self.hook:
            await self.hook(self.calls)
        if self.calls in self.errors:
            raise self.errors.pop(self.calls)
        if to in self.chat_errors:
            raise self.chat_errors[to]

    async def send_message(self, to, text, *, reply_markup=None):
        await self._enter(to)
        self.sent.append((to, text, reply_markup))

    async def send_photo(self, to, photo, caption, *, reply_markup=None):
        await self._enter(to)
        if isinstance(photo, str) and photo in self.bad_file_ids:
            raise ProviderBadFile("wrong file identifier")
        self.photos.append((to, photo))
        self.sent.append((to, caption, reply_markup))
        return self.next_file_id

    def announcements(self) -> list[tuple[str, str, dict | None]]:
        return [m for m in self.sent if m[1].endswith("/stop")]


@pytest.fixture
async def ann(_api, monkeypatch):  # noqa: F811
    from app.infrastructure.messaging import factory
    from app.main import app
    from app.presentation.api.v1 import day

    store, bot = FakePhotos(), Bot()
    monkeypatch.setattr(factory, "S3PhotoStore", lambda: store)
    app.dependency_overrides[day._guest_bot] = lambda: bot
    # The test base keeps other tests' guests: the audience here is only the guests a test makes.
    await _sql(_api, "UPDATE guest_accounts SET wants_news = false WHERE wants_news IS TRUE")
    await _sql(_api, "DELETE FROM announcements")
    _api.bot, _api.store = bot, store
    yield _api
    app.dependency_overrides.pop(day._guest_bot, None)
    await _sql(_api, "DELETE FROM announcements")


# ---------- helpers ----------


async def _guest(api, *, news=True, linked=True, blocked=False, lang="ru") -> tuple[str, str]:
    account_id, chat = uuid.uuid4(), uuid.uuid4().int % 10**12
    async with api.maker() as s:
        s.add(GuestAccountModel(
            id=account_id, phone=f"+7{uuid.uuid4().int % 10**10:010d}", telegram_id=chat if linked else None,
            language=lang, wants_news=news, blocked_at=datetime(2026, 12, 1) if blocked else None,
            referral_code=uuid.uuid4().hex[:7].upper(),
        ))
        await s.commit()
    return str(account_id), str(chat)


async def _guests(api, n: int, **kw) -> dict[str, str]:
    """account id -> chat."""
    return dict([await _guest(api, **kw) for _ in range(n)])


async def _staff_with_chat(api):
    staff = await _staff(api)
    chat = str(uuid.uuid4().int % 10**12)
    await _link_chat(api, staff, chat)
    staff.chat = chat
    return staff


async def _draft(api, staff, text="Зимние скидки\nС 10 по 31 января — 15 %.", **extra) -> dict:
    made = await api.post(BASE, json={"text": text, **extra}, headers=staff.headers)
    assert made.status_code == 201, made.text
    return made.json()


async def _tested(api, staff, **kw) -> dict:
    draft = await _draft(api, staff, **kw)
    tested = await api.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert tested.status_code == 200, tested.text
    return tested.json()


async def _send(api, staff, announcement_id, expected):
    return await api.post(f"{BASE}/{announcement_id}/send", json={"expected": expected}, headers=staff.headers)


async def _rounds(api, bot, **kw):
    """One worker round, as the API's worker runs it, but with no real waiting."""
    kw.setdefault("pacer", Pacer(25, clock=lambda: 0.0, sleep=_no_sleep))
    kw.setdefault("read_photo", api.store.read)
    return await guest_message_worker.run_once(api.maker, bot, datetime.now(timezone.utc), **kw)


async def _no_sleep(_seconds):
    return None


async def _rows(api, announcement_id) -> list[tuple[str, str]]:
    rows = await _sql(api, "SELECT account_id::text, status FROM guest_messages WHERE announcement_id = :a",
                      a=announcement_id)
    return sorted((r[0], r[1]) for r in rows)


def _jpeg(size=(400, 300)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, "blue").save(out, "JPEG")
    return out.getvalue()


async def _photo(api, staff, announcement_id, data=None, name="a.jpg"):
    return await api.put(f"{BASE}/{announcement_id}/photo", files={"file": (name, data or _jpeg(), "image/jpeg")},
                         headers=staff.headers)


async def _promo(api, host, code="ZIMA15", active=True, book_until=None) -> str:
    promo_id = uuid.uuid4()
    async with api.maker() as s:
        s.add(PromoCodeModel(id=promo_id, company_id=uuid.UUID(host.company_id), code=code,
                             discount_percent=Decimal("15"), is_active=active, book_until=book_until))
        await s.commit()
    return str(promo_id)


async def _approved_host(api):
    host, slug = await _host(api, ticked=True)
    await _put_in(api, host, "approved", True)
    return host, slug


DETAIL_KEYS = {
    "id", "title", "status", "tested_at", "created_at", "sent_at", "recipients", "sent", "waiting", "failed",
    "text", "photo_url", "button_kind", "button_label", "host_company_id", "promo_code_id", "audience", "length",
    "limit",
}
ITEM_KEYS = {"id", "title", "status", "tested_at", "created_at", "sent_at", "recipients", "sent", "waiting", "failed"}


# ---------- the whole way ----------


async def test_a_draft_is_tried_on_the_staff_member_then_sent_and_delivered(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 3)
    await _guest(ann, news=False)  # said no
    await _guest(ann, linked=False)  # never started the bot
    await _guest(ann, blocked=True)

    draft = await _draft(ann, staff)
    assert set(draft) == DETAIL_KEYS
    assert (draft["status"], draft["title"], draft["audience"], draft["tested_at"]) == (
        "draft", "Зимние скидки", 3, None)
    assert (draft["recipients"], draft["sent"], draft["waiting"], draft["failed"]) == (0, 0, 0, 0)

    tested = (await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)).json()
    assert tested["tested_at"] is not None
    (chat, body, markup), = ann.bot.sent
    assert chat == staff.chat and markup is None
    assert body == "<b>Зимние скидки</b>\nС 10 по 31 января — 15 %.\n\nНе присылать новости: /stop"

    sent = await _send(ann, staff, draft["id"], 3)
    assert sent.status_code == 200, sent.text
    assert (sent.json()["status"], sent.json()["recipients"], sent.json()["waiting"], sent.json()["audience"]) == (
        "sending", 3, 3, None)

    await _rounds(ann, ann.bot)
    assert sorted(c for c, _, _ in ann.bot.announcements() if c != staff.chat) == sorted(guests.values())
    done = (await ann.get(f"{BASE}/{draft['id']}", headers=staff.headers)).json()
    assert (done["status"], done["recipients"], done["sent"], done["waiting"], done["failed"]) == ("sent", 3, 3, 0, 0)
    assert done["sent_at"] is not None

    listing = (await ann.get(BASE, headers=staff.headers)).json()
    assert [set(i) for i in listing] == [ITEM_KEYS]
    assert listing[0]["id"] == draft["id"] and listing[0]["sent"] == 3

    # Sent for good: nothing of it can be changed, tried or sent again.
    for method, url, kw in [
        ("patch", f"{BASE}/{draft['id']}", {"json": {"text": "Другое"}}),
        ("delete", f"{BASE}/{draft['id']}", {}),
        ("post", f"{BASE}/{draft['id']}/test", {}),
        ("post", f"{BASE}/{draft['id']}/send", {"json": {"expected": 3}}),
        ("put", f"{BASE}/{draft['id']}/photo", {"files": {"file": ("a.jpg", _jpeg(), "image/jpeg")}}),
        ("delete", f"{BASE}/{draft['id']}/photo", {}),
    ]:
        answer = await getattr(ann, method)(url, headers=staff.headers, **kw)
        assert (answer.status_code, answer.json()["detail"]) == (409, {"code": "not_draft"}), (method, url)


async def test_the_log_says_who_sent_what_to_how_many_and_not_the_text_or_a_phone(ann, caplog):
    staff = await _staff_with_chat(ann)
    guests = await _guests(ann, 2)
    tested = await _tested(ann, staff, text="Секретная новинка\nТекст")
    caplog.set_level(logging.INFO)
    await _send(ann, staff, tested["id"], 2)
    await _rounds(ann, ann.bot)
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert f"Announcement {tested['id']} sent by user {staff.id} to 2 guests" in logged
    phones = await _sql(
        ann, "SELECT phone FROM guest_accounts WHERE id = ANY(:ids)", ids=[uuid.UUID(g) for g in guests])
    assert "Секретная" not in logged and not any(p[0] in logged for p in phones)


# ---------- once ----------


async def test_two_presses_at_once_make_one_mailing_and_one_row_per_guest(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 5)
    tested = await _tested(ann, staff)

    first, second = await asyncio.gather(
        _send(ann, staff, tested["id"], 5), _send(ann, staff, tested["id"], 5),
    )

    assert sorted([first.status_code, second.status_code]) == [200, 409]
    loser = first if first.status_code == 409 else second
    assert loser.json()["detail"] == {"code": "not_draft"}
    assert [a for a, _ in await _rows(ann, tested["id"])] == sorted(guests)
    assert await _scalar(ann, "SELECT count(*) FROM announcements WHERE status = 'sending'") == 1

    await _rounds(ann, ann.bot)
    await _rounds(ann, ann.bot)
    assert sorted(c for c, _, _ in ann.bot.announcements() if c != staff.chat) == sorted(guests.values())


async def test_the_press_is_refused_when_the_number_is_not_the_one_on_the_screen(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 3)
    tested = await _tested(ann, staff)
    assert tested["audience"] == 3

    await _guest(ann)  # someone agreed to news after the screen was drawn
    changed = await _send(ann, staff, tested["id"], 3)
    assert (changed.status_code, changed.json()["detail"]) == (409, {"code": "audience_changed", "audience": 4})
    assert await _rows(ann, tested["id"]) == []
    assert (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()["status"] == "draft"

    assert (await _send(ann, staff, tested["id"], 4)).status_code == 200
    assert len(await _rows(ann, tested["id"])) == 4 and len(guests) == 3


async def test_nobody_to_send_to_is_refused(ann):
    staff = await _staff_with_chat(ann)
    tested = await _tested(ann, staff)
    for expected in (0, 7):
        answer = await _send(ann, staff, tested["id"], expected)
        assert (answer.status_code, answer.json()["detail"]) == (409, {"code": "no_audience"})
    assert (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()["status"] == "draft"


async def test_an_untested_draft_is_not_sent(ann):
    staff = await _staff_with_chat(ann)
    await _guests(ann, 2)
    draft = await _draft(ann, staff)
    answer = await _send(ann, staff, draft["id"], 2)
    assert (answer.status_code, answer.json()["detail"]) == (409, {"code": "not_tested"})
    assert await _rows(ann, draft["id"]) == []


async def test_expected_must_be_a_number_of_guests(ann):
    staff = await _staff_with_chat(ann)
    tested = await _tested(ann, staff)
    for body in ({}, {"expected": -1}, {"expected": "many"}):
        assert (await ann.post(f"{BASE}/{tested['id']}/send", json=body, headers=staff.headers)).status_code == 422


@pytest.mark.parametrize("edit", ["text", "button", "photo", "photo_removed"])
async def test_any_edit_after_the_test_voids_it(ann, edit):
    staff = await _staff_with_chat(ann)
    await _guests(ann, 2)
    tested = await _tested(ann, staff)
    if edit == "text":
        changed = await ann.patch(f"{BASE}/{tested['id']}", json={"text": "Другой текст"}, headers=staff.headers)
    elif edit == "button":
        changed = await ann.patch(f"{BASE}/{tested['id']}", json={"button_kind": "catalog", "button_label": "Открыть"},
                                  headers=staff.headers)
    elif edit == "photo":
        changed = await _photo(ann, staff, tested["id"])
    else:
        assert (await _photo(ann, staff, tested["id"])).status_code == 200
        assert (await ann.post(f"{BASE}/{tested['id']}/test", headers=staff.headers)).status_code == 200
        changed = await ann.delete(f"{BASE}/{tested['id']}/photo", headers=staff.headers)
    assert changed.status_code == 200 and changed.json()["tested_at"] is None

    answer = await _send(ann, staff, tested["id"], 2)
    assert (answer.status_code, answer.json()["detail"]) == (409, {"code": "not_tested"})
    assert await _rows(ann, tested["id"]) == []


async def test_saving_what_is_already_there_keeps_the_test(ann):
    staff = await _staff_with_chat(ann)
    tested = await _tested(ann, staff)
    same = await ann.patch(f"{BASE}/{tested['id']}", json={"text": f"  {tested['text']}  "}, headers=staff.headers)
    assert same.json()["tested_at"] == tested["tested_at"]


# ---------- what fits ----------


async def test_the_limit_is_1024_with_a_photo_and_4096_without_the_footer_counted(ann):
    staff = await _staff_with_chat(ann)
    fits = await _draft(ann, staff, text="а" * (4096 - RESERVE))
    assert (fits["length"], fits["limit"]) == (4096, 4096)
    over = await ann.post(BASE, json={"text": "а" * (4096 - RESERVE + 1)}, headers=staff.headers)
    assert (over.status_code, over.json()["detail"]) == (
        422, {"code": "too_long", "limit": 4096, "length": 4097, "over": 1, "with_photo": False})

    short = await _draft(ann, staff, text="а" * (1024 - RESERVE))
    assert (await _photo(ann, staff, short["id"])).status_code == 200
    too_long = await ann.patch(
        f"{BASE}/{short['id']}", json={"text": "а" * (1024 - RESERVE + 3)}, headers=staff.headers)
    assert (too_long.status_code, too_long.json()["detail"]) == (
        422, {"code": "too_long", "limit": 1024, "length": 1027, "over": 3, "with_photo": True})


async def test_a_photo_cannot_be_added_to_a_text_that_is_too_long_for_it(ann):
    staff = await _staff_with_chat(ann)
    long = await _draft(ann, staff, text="б" * 2000)
    answer = await _photo(ann, staff, long["id"])
    assert answer.status_code == 422
    assert answer.json()["detail"] == {
        "code": "too_long", "limit": 1024, "length": 2000 + RESERVE, "over": 2000 + RESERVE - 1024, "with_photo": True}
    assert not ann.store.files
    assert (await ann.get(f"{BASE}/{long['id']}", headers=staff.headers)).json()["photo_url"] is None


async def test_an_emoji_counts_twice_and_markup_and_escapes_count_nothing(ann):
    staff = await _staff_with_chat(ann)
    emoji = "😀" * ((1024 - RESERVE) // 2)
    ok = await _draft(ann, staff, text=emoji)
    assert (await _photo(ann, staff, ok["id"])).status_code == 200  # 2 units each
    one_more = await ann.patch(f"{BASE}/{ok['id']}", json={"text": emoji + "😀"}, headers=staff.headers)
    # The room left was 0 or 1 unit; the emoji takes 2.
    assert one_more.status_code == 422 and one_more.json()["detail"]["code"] == "too_long"
    assert one_more.json()["detail"]["length"] == counted_length(emoji + "😀")

    # Typed angle brackets and ampersands are one character each for Telegram, not «&lt;» and «&amp;».
    tricky = "<b>&" * ((4096 - RESERVE) // 4)
    made = await _draft(ann, staff, text=tricky)
    assert made["length"] <= 4096
    for lang in ("ru", "kz", "en"):
        shown = render_announcement(made["text"], lang).replace("<b>", "", 1).replace("</b>", "", 1)
        assert utf16_len(html.unescape(shown)) <= 4096


async def test_a_text_is_needed_and_a_stranger_s_field_is_refused(ann):
    staff = await _staff_with_chat(ann)
    bodies = ({"text": ""}, {"text": "   \n "}, {"text": "x", "status": "sent"}, {"text": "x", "button_kind": "big"})
    for body in bodies:
        assert (await ann.post(BASE, json=body, headers=staff.headers)).status_code == 422


# ---------- the button ----------


async def test_the_button_needs_its_words_and_leads_where_it_says(ann):
    staff = await _staff_with_chat(ann)
    host, slug = await _approved_host(ann)
    code = await _promo(ann, host)
    await _guests(ann, 1)

    for body, wanted in [
        ({"button_kind": "catalog"}, "button_label_required"),
        ({"button_kind": "host", "button_label": "Смотреть"}, "button_host_required"),
    ]:
        refused = await ann.post(BASE, json={"text": "Т", **body}, headers=staff.headers)
        assert (refused.status_code, refused.json()["detail"]) == (422, {"code": wanted})

    catalog = await _tested(ann, staff, button_kind="catalog", button_label="Весь каталог")
    on_host = await _tested(ann, staff, text="Хозяин", button_kind="host", button_label="Смотреть квартиры",
                            host_company_id=host.company_id, promo_code_id=code)
    plain = await _tested(ann, staff, text="Просто", button_kind="none", button_label="лишнее",
                          host_company_id=host.company_id)
    assert (plain["button_label"], plain["host_company_id"]) == (None, None)

    buttons = {}
    for item in (catalog, on_host, plain):
        await _send(ann, staff, item["id"], 1)
        await _rounds(ann, ann.bot)
    for chat, body, markup in ann.bot.announcements():
        if chat != staff.chat:
            buttons[body.split("</b>")[0]] = markup
    assert buttons["<b>Зимние скидки"]["inline_keyboard"][0][0]["text"] == "Весь каталог"
    assert buttons["<b>Зимние скидки"]["inline_keyboard"][0][0]["web_app"]["url"].endswith("/me?go=%2F")
    host_button = buttons["<b>Хозяин"]["inline_keyboard"][0][0]
    assert host_button["text"] == "Смотреть квартиры"
    assert host_button["web_app"]["url"].endswith(f"?go=%2F{slug}%3Fpromo%3DZIMA15")
    assert buttons["<b>Просто"] is None


async def test_another_hosts_code_and_a_code_that_is_off_are_refused(ann):
    staff = await _staff_with_chat(ann)
    (mine, _), (other, _) = await _approved_host(ann), await _approved_host(ann)
    theirs = await _promo(ann, other, "DRUGOY")
    off = await _promo(ann, mine, "OFF10", active=False)
    good = await _promo(ann, mine)
    base = {"text": "Т", "button_kind": "host", "button_label": "Смотреть", "host_company_id": mine.company_id}

    for promo in (theirs, off, str(uuid.uuid4())):
        refused = await ann.post(BASE, json={**base, "promo_code_id": promo}, headers=staff.headers)
        assert (refused.status_code, refused.json()["detail"]) == (422, {"code": "promo_not_valid"})
    assert (await ann.post(BASE, json={**base, "promo_code_id": good}, headers=staff.headers)).status_code == 201
    assert (await ann.post(BASE, json=base, headers=staff.headers)).status_code == 201  # no code is fine


async def test_a_host_outside_the_catalogue_is_refused(ann):
    staff = await _staff_with_chat(ann)
    waiting, _ = await _host(ann, ticked=True)  # ticked, Day has not said yes
    unticked, _ = await _host(ann)
    approved, _ = await _approved_host(ann)
    await _put_in(ann, approved, "approved", False)  # approved once, the owner switched it off
    for host in (waiting, unticked, approved, None):
        refused = await ann.post(BASE, json={
            "text": "Т", "button_kind": "host", "button_label": "Смотреть",
            "host_company_id": host.company_id if host else str(uuid.uuid4())}, headers=staff.headers)
        assert (refused.status_code, refused.json()["detail"]) == (422, {"code": "host_not_in_catalog"})


async def test_a_host_hidden_between_saving_and_sending_stops_the_test_and_the_send(ann):
    staff = await _staff_with_chat(ann)
    host, _ = await _approved_host(ann)
    code = await _promo(ann, host)
    await _guests(ann, 2)
    kw = dict(button_kind="host", button_label="Смотреть", host_company_id=host.company_id, promo_code_id=code)
    tested = await _tested(ann, staff, **kw)
    other = await _draft(ann, staff, text="Второй", **kw)

    await _put_in(ann, host, "refused", False)  # Day hid it

    sent = await _send(ann, staff, tested["id"], 2)
    assert (sent.status_code, sent.json()["detail"]) == (409, {"code": "host_not_in_catalog"})
    assert await _rows(ann, tested["id"]) == []
    retried = await ann.post(f"{BASE}/{other['id']}/test", headers=staff.headers)
    assert (retried.status_code, retried.json()["detail"]) == (409, {"code": "host_not_in_catalog"})

    await _put_in(ann, host, "approved", True)
    await _sql(ann, "UPDATE promo_codes SET is_active = false WHERE id = :i", i=code)  # the host switched the code off
    sent = await _send(ann, staff, tested["id"], 2)
    assert (sent.status_code, sent.json()["detail"]) == (409, {"code": "promo_not_valid"})


async def test_targets_are_the_approved_ticked_hosts_with_their_codes_that_are_on(ann):
    staff = await _staff_with_chat(ann)
    host, slug = await _approved_host(ann)
    await _promo(ann, host, "ZIMA15")
    await _promo(ann, host, "OLD", active=False)
    hidden, _ = await _host(ann, ticked=True)
    await _promo(ann, hidden, "HIDDEN")

    targets = {t["company_id"]: t for t in (await ann.get(f"{BASE}/targets", headers=staff.headers)).json()}

    assert host.company_id in targets and hidden.company_id not in targets
    entry = targets[host.company_id]
    assert set(entry) == {"company_id", "title", "slug", "promo_codes"}
    assert (entry["title"], entry["slug"]) == ("Munar", slug)
    assert [(set(p), p["code"], p["discount_percent"], p["discount_fixed"]) for p in entry["promo_codes"]] == [
        ({"id", "code", "discount_percent", "discount_fixed"}, "ZIMA15", "15.00", None)]


async def test_a_code_past_its_last_day_is_not_offered_and_not_valid_but_its_last_day_still_is(ann):
    staff = await _staff_with_chat(ann)
    host, _ = await _approved_host(ann)
    today = datetime.now(ZoneInfo("Asia/Almaty")).date()  # the host's clock: the default zone
    last = await _promo(ann, host, "LAST", book_until=today)
    gone = await _promo(ann, host, "GONE", book_until=today - timedelta(days=1))

    targets = {t["company_id"]: t for t in (await ann.get(f"{BASE}/targets", headers=staff.headers)).json()}
    assert [p["code"] for p in targets[host.company_id]["promo_codes"]] == ["LAST"]

    base = {"text": "Т", "button_kind": "host", "button_label": "Смотреть", "host_company_id": host.company_id}
    refused = await ann.post(BASE, json={**base, "promo_code_id": gone}, headers=staff.headers)
    assert (refused.status_code, refused.json()["detail"]) == (422, {"code": "promo_not_valid"})
    assert (await ann.post(BASE, json={**base, "promo_code_id": last}, headers=staff.headers)).status_code == 201

    # Delivery drops a code that ran out since: the text and the button stay, the code does not.
    assert await _repo_promo(ann, host, last) == "LAST"
    await _sql(ann, "UPDATE promo_codes SET book_until = :d WHERE id = :i", d=today - timedelta(days=1), i=last)
    assert await _repo_promo(ann, host, last) is None


async def _repo_promo(api, host, promo_id):
    from app.infrastructure.repositories.announcements import SqlAnnouncementRepository

    async with api.maker() as s:
        return await SqlAnnouncementRepository(s).promo_code(uuid.UUID(host.company_id), uuid.UUID(promo_id))


# ---------- the test message ----------


async def test_the_test_needs_a_linked_chat_and_a_started_guest_bot_and_a_bot(ann):
    staff = await _staff(ann)  # no Telegram chat linked
    draft = await _draft(ann, staff)
    no_chat = await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert (no_chat.status_code, no_chat.json()["detail"]) == (409, {"code": "link_telegram"})

    chat = str(uuid.uuid4().int % 10**12)
    await _link_chat(ann, staff, chat)
    ann.bot.chat_errors[chat] = ProviderBlocked("Telegram returned 403: Forbidden: bot cannot start a chat")
    not_started = await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert (not_started.status_code, not_started.json()["detail"]) == (409, {"code": "start_guest_bot"})
    ann.bot.chat_errors[chat] = ProviderError("Telegram returned 400: Bad Request: chat not found")
    assert (await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)).json()["detail"] == {
        "code": "start_guest_bot"}
    ann.bot.chat_errors[chat] = ProviderError("Telegram returned 502: bad gateway")
    broken = await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert (broken.status_code, broken.json()["detail"]) == (502, {"code": "telegram_failed"})
    assert (await ann.get(f"{BASE}/{draft['id']}", headers=staff.headers)).json()["tested_at"] is None

    ann.bot.chat_errors.clear()
    ann.bot.is_configured = False
    off = await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert (off.status_code, off.json()["detail"]) == (503, {"code": "bot_off"})

    ann.bot.is_configured = True
    assert (await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)).json()["tested_at"] is not None


async def test_the_test_goes_to_the_staff_members_own_chat_not_a_colleagues(ann):
    staff, colleague = await _staff_with_chat(ann), await _staff_with_chat(ann)
    draft = await _draft(ann, staff)
    await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert [c for c, _, _ in ann.bot.sent] == [staff.chat] and colleague.chat != staff.chat


async def test_a_text_the_guest_reads_is_escaped(ann):
    staff = await _staff_with_chat(ann)
    draft = await _draft(ann, staff, text="Скидки <b>15 %</b> & ещё\nВторая <i>строка</i>")
    await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert ann.bot.sent[0][1] == (
        "<b>Скидки &lt;b&gt;15 %&lt;/b&gt; &amp; ещё</b>\nВторая &lt;i&gt;строка&lt;/i&gt;"
        "\n\nНе присылать новости: /stop")


# ---------- photo ----------


async def test_a_stored_photo_is_a_jpeg_without_metadata_shown_by_a_signed_link(ann):
    staff = await _staff_with_chat(ann)
    draft = await _draft(ann, staff)
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: (43.0, 15.0, 0.0), 3: "E", 4: (76.0, 57.0, 0.0)}
    out = io.BytesIO()
    Image.new("RGB", (3200, 2400), "green").save(out, "JPEG", exif=exif.tobytes())

    stored = await _photo(ann, staff, draft["id"], out.getvalue())

    assert stored.status_code == 200
    (key, data), = ann.store.files.items()
    assert key.startswith("announcements/")
    saved = Image.open(io.BytesIO(data))
    assert saved.format == "JPEG" and max(saved.size) == 2560 and len(saved.getexif()) == 0
    assert stored.json()["photo_url"] == f"https://files.test/{key}?signature=1" and stored.json()["limit"] == 1024

    replaced = await _photo(ann, staff, draft["id"], _jpeg())
    assert replaced.status_code == 200 and key not in ann.store.files and len(ann.store.files) == 1
    removed = await ann.delete(f"{BASE}/{draft['id']}/photo", headers=staff.headers)
    assert removed.json()["photo_url"] is None and not ann.store.files


async def test_what_is_not_a_photo_is_refused(ann):
    staff = await _staff_with_chat(ann)
    draft = await _draft(ann, staff)
    not_image = await _photo(ann, staff, draft["id"], b"%PDF-1.4 not a photo", "x.jpg")
    assert not_image.status_code == 415
    broken = await _photo(ann, staff, draft["id"], b"\xff\xd8\xff\xe0 truncated")
    assert (broken.status_code, broken.json()["detail"]) == (422, {"code": "photo_unreadable"})
    out = io.BytesIO()
    Image.new("RGB", (2500, 100)).save(out, "PNG")
    thin = await api_put(ann, staff, draft["id"], out.getvalue())
    assert (thin.status_code, thin.json()["detail"]) == (422, {"code": "photo_proportions"})
    assert not ann.store.files


async def api_put(api, staff, announcement_id, data):
    return await api.put(f"{BASE}/{announcement_id}/photo", files={"file": ("a.png", data, "image/png")},
                         headers=staff.headers)


async def test_the_photo_goes_up_once_in_the_test_and_every_guest_gets_it_by_its_file_id(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 4)
    draft = await _draft(ann, staff)
    await _photo(ann, staff, draft["id"])
    await ann.post(f"{BASE}/{draft['id']}/test", headers=staff.headers)
    assert [type(p) for _, p in ann.bot.photos] == [bytes]
    assert await _scalar(ann, "SELECT photo_file_id FROM announcements WHERE id = :i", i=draft["id"]) == "FILE-1"

    await _send(ann, staff, draft["id"], 4)
    await _rounds(ann, ann.bot)

    assert [p for _, p in ann.bot.photos[1:]] == ["FILE-1"] * 4
    assert sorted(c for c, _ in ann.bot.photos[1:]) == sorted(guests.values())


async def test_without_a_test_upload_the_first_message_uploads_and_the_rest_use_the_file_id(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 3)
    draft = await _draft(ann, staff)
    await _photo(ann, staff, draft["id"])
    await _sql(ann, "UPDATE announcements SET tested_at = now() WHERE id = :i", i=draft["id"])
    await _send(ann, staff, draft["id"], 3)

    await _rounds(ann, ann.bot)

    kinds = [type(p) for _, p in ann.bot.photos]
    assert kinds == [bytes, str, str] and len(guests) == 3
    assert await _scalar(ann, "SELECT photo_file_id FROM announcements WHERE id = :i", i=draft["id"]) == "FILE-1"


async def test_a_file_id_telegram_refuses_is_replaced_by_one_upload(ann):
    staff, _ = await _staff_with_chat(ann), await _guests(ann, 2)
    draft = await _draft(ann, staff)
    await _photo(ann, staff, draft["id"])
    await _sql(ann, "UPDATE announcements SET tested_at = now(), photo_file_id = 'STALE' WHERE id = :i", i=draft["id"])
    ann.bot.bad_file_ids = {"STALE"}
    ann.bot.next_file_id = "FRESH"
    await _send(ann, staff, draft["id"], 2)

    await _rounds(ann, ann.bot)

    assert [type(p) for _, p in ann.bot.photos] == [bytes, str] and ann.bot.photos[1][1] == "FRESH"
    assert (await ann.get(f"{BASE}/{draft['id']}", headers=staff.headers)).json()["status"] == "sent"


# ---------- the worker ----------


async def test_a_booking_message_planned_in_the_middle_of_a_mailing_goes_next(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 6)
    tested = await _tested(ann, staff)
    await _send(ann, staff, tested["id"], 6)

    async def another_instance_plans_a_stay(n):
        if n == 3:
            await _linked_stay(ann.maker, start=_local(_now()) + timedelta(days=10))
            async with ann.maker() as s:
                await build_guest_messages(s).plan(_now())
                await s.commit()

    bot = Bot()
    bot.hook = another_instance_plans_a_stay
    await _rounds(ann, bot)

    kinds = ["A" if text.endswith("/stop") else "B" for _, text, _ in bot.sent]
    third = [i for i, k in enumerate(kinds) if k == "A"][2]
    assert kinds[third + 1] == "B" and bot.sent[third + 1][1].startswith("<b>Бронь подтверждена</b>")
    assert kinds.count("A") == 6 and len(guests) == 6


async def test_a_guest_who_said_stop_or_blocked_the_bot_after_the_press_gets_nothing(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 4)
    tested = await _tested(ann, staff)
    await _send(ann, staff, tested["id"], 4)
    left, blocked, unlinked = list(guests)[:3]
    await _sql(ann, "UPDATE guest_accounts SET wants_news = false WHERE id = :i", i=left)  # «/stop»
    await _sql(ann, "UPDATE guest_accounts SET blocked_at = now() WHERE id = :i", i=blocked)
    await _sql(ann, "UPDATE guest_accounts SET telegram_id = NULL WHERE id = :i", i=unlinked)

    await _rounds(ann, ann.bot)

    reached = {c for c, _, _ in ann.bot.announcements() if c != staff.chat}
    assert reached == {guests[a] for a in guests if a not in (left, blocked, unlinked)}
    done = (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()
    assert (done["status"], done["recipients"], done["sent"], done["waiting"], done["failed"]) == ("sent", 4, 1, 0, 3)
    assert done["sent"] + done["waiting"] + done["failed"] == done["recipients"]
    assert {s for a, s in await _rows(ann, tested["id"]) if a in (left, blocked, unlinked)} == {"skipped"}


async def test_a_row_that_cannot_be_prepared_waits_and_the_other_guests_and_the_bookings_go(ann, monkeypatch):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 4)
    tested = await _tested(ann, staff)
    await _send(ann, staff, tested["id"], 4)
    broken = list(guests)[1]
    real_get = SqlGuestAccountRepository.get_by_id

    async def get_by_id(self, account_id):
        if str(account_id) == broken:
            # A real database error: the transaction is aborted, not only the Python call.
            await self._session.execute(sql_text("SELECT 1 / 0"))
        return await real_get(self, account_id)

    monkeypatch.setattr(SqlGuestAccountRepository, "get_by_id", get_by_id)

    async def a_stay_is_planned(n):
        if n == 1:
            await _linked_stay(ann.maker, start=_local(_now()) + timedelta(days=10))
            async with ann.maker() as s:
                await build_guest_messages(s).plan(_now())
                await s.commit()

    bot = Bot()
    bot.hook = a_stay_is_planned
    await _rounds(ann, bot)

    reached = {c for c, _, _ in bot.announcements() if c != staff.chat}
    assert reached == {guests[a] for a in guests if a != broken}
    assert any(text.startswith("<b>Бронь подтверждена</b>") for _, text, _ in bot.sent)
    row = await _sql(ann, "SELECT status, attempts, error FROM guest_messages WHERE announcement_id = :a AND "
                          "account_id = :i", a=tested["id"], i=uuid.UUID(broken))
    assert [tuple(r) for r in row] == [("pending", 1, "DataError")]


async def test_403_blocks_that_guest_only_and_429_stops_the_round_and_the_next_one_finishes(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 6)
    tested = await _tested(ann, staff)
    await _send(ann, staff, tested["id"], 6)
    bot = Bot()
    bot.errors = {2: ProviderBlocked("Telegram returned 403"), 4: ProviderRetryAfter("429", 17)}

    assert await _rounds(ann, bot) == 17

    mid = (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()
    assert (mid["status"], mid["sent"], mid["failed"], mid["waiting"]) == ("sending", 2, 1, 3)
    assert await _scalar(ann, "SELECT count(*) FROM guest_accounts WHERE blocked_at IS NOT NULL AND id = ANY(:ids)",
                         ids=[uuid.UUID(g) for g in guests]) == 1

    assert await _rounds(ann, bot) is None

    done = (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()
    assert (done["status"], done["sent"], done["failed"], done["waiting"]) == ("sent", 5, 1, 0)
    chats = [c for c, _, _ in bot.announcements()]
    assert len(chats) == len(set(chats)) == 5, "nobody twice"


async def test_a_restart_in_the_middle_finishes_the_mailing_without_doubles(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 7)
    tested = await _tested(ann, staff)
    await _send(ann, staff, tested["id"], 7)
    stop, bot = asyncio.Event(), Bot()

    async def stop_after_three(n):
        if n == 3:
            stop.set()

    bot.hook = stop_after_three
    await _rounds(ann, bot, stop=stop)  # the process is told to stop: honoured between messages
    mid = (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()
    assert (mid["status"], mid["sent"], mid["waiting"]) == ("sending", 3, 4)

    await _rounds(ann, bot)  # the process came back

    done = (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()
    assert (done["status"], done["sent"], done["waiting"], done["failed"]) == ("sent", 7, 0, 0)
    chats = sorted(c for c, _, _ in bot.announcements())
    assert chats == sorted(guests.values()), "each guest once"

    # Killed after the last row and before the mark: the next round marks it.
    await _sql(ann, "UPDATE announcements SET status = 'sending' WHERE id = :i", i=tested["id"])
    await _rounds(ann, bot)
    assert (await ann.get(f"{BASE}/{tested['id']}", headers=staff.headers)).json()["status"] == "sent"
    assert len(bot.announcements()) == 7


async def test_the_mailing_goes_at_25_a_second_with_a_fake_clock(ann):
    staff, guests = await _staff_with_chat(ann), await _guests(ann, 50)
    tested = await _tested(ann, staff)
    await _send(ann, staff, tested["id"], 50)
    clock, stamps = [1000.0], []

    async def sleep(seconds):
        clock[0] += seconds

    class Stamped(Bot):
        async def send_message(self, to, text, *, reply_markup=None):
            stamps.append(clock[0])
            await super().send_message(to, text, reply_markup=reply_markup)

    await _rounds(ann, Stamped(), pacer=Pacer(25, clock=lambda: clock[0], sleep=sleep))

    assert len(stamps) >= 50 and len(guests) == 50
    assert all(b - a >= 1 / 25 - 1e-9 for a, b in zip(stamps, stamps[1:]))
    assert stamps[-1] - stamps[0] >= (len(stamps) - 1) / 25 - 1e-9


async def test_the_guest_reads_the_footer_of_his_language(ann):
    staff = await _staff_with_chat(ann)
    kz, en = await _guest(ann, lang="kz"), await _guest(ann, lang="en")
    tested = await _tested(ann, staff, text="Жаңа\nмәтін")
    await _send(ann, staff, tested["id"], 2)
    await _rounds(ann, ann.bot)
    said = {c: t for c, t, _ in ann.bot.announcements() if c != staff.chat}
    assert said[kz[1]].endswith("Жаңалықтарды жібермеу: /stop") and said[en[1]].endswith("Stop the news: /stop")


# ---------- who is in ----------


async def test_the_announcement_routes_are_among_those_the_walk_over_day_shuts(ann):
    routes = set(_day_routes())
    for route in [
        ("GET", "/api/v1/day/announcements"), ("POST", "/api/v1/day/announcements"),
        ("GET", "/api/v1/day/announcements/targets"),
        ("GET", "/api/v1/day/announcements/{announcement_id}"),
        ("PATCH", "/api/v1/day/announcements/{announcement_id}"),
        ("DELETE", "/api/v1/day/announcements/{announcement_id}"),
        ("PUT", "/api/v1/day/announcements/{announcement_id}/photo"),
        ("DELETE", "/api/v1/day/announcements/{announcement_id}/photo"),
        ("POST", "/api/v1/day/announcements/{announcement_id}/test"),
        ("POST", "/api/v1/day/announcements/{announcement_id}/send"),
    ]:
        assert route in routes, route


async def test_a_host_a_manager_and_a_staff_member_without_two_factor_cannot_send_or_read(ann):
    owner = await _register(ann)
    no_two_factor = await _staff(ann, two_factor=False)
    staff = await _staff_with_chat(ann)
    draft = await _draft(ann, staff)
    for who, headers in (("owner", owner.headers), ("no two-factor", no_two_factor.headers), ("nobody", {})):
        for method, url, kw in [
            ("get", BASE, {}), ("get", f"{BASE}/{draft['id']}", {}), ("get", f"{BASE}/targets", {}),
            ("post", BASE, {"json": {"text": "Т"}}),
            ("post", f"{BASE}/{draft['id']}/send", {"json": {"expected": 1}}),
            ("post", f"{BASE}/{draft['id']}/test", {}),
        ]:
            answer = await getattr(ann, method)(url, headers=headers, **kw)
            assert answer.status_code in (401, 403), (who, method, url, answer.status_code)
    assert await _scalar(ann, "SELECT count(*) FROM announcements") == 1
    assert ann.bot.sent == []


async def test_a_draft_is_changed_and_deleted_by_staff_and_gone_after(ann):
    staff = await _staff_with_chat(ann)
    draft = await _draft(ann, staff)
    await _photo(ann, staff, draft["id"])
    changed = await ann.patch(f"{BASE}/{draft['id']}", json={"text": "Новый\nтекст"}, headers=staff.headers)
    assert (changed.json()["title"], changed.json()["text"]) == ("Новый", "Новый\nтекст")
    assert (await ann.delete(f"{BASE}/{draft['id']}", headers=staff.headers)).status_code == 204
    assert (await ann.get(f"{BASE}/{draft['id']}", headers=staff.headers)).status_code == 404
    assert (await ann.get(f"{BASE}/{uuid.uuid4()}", headers=staff.headers)).json() == {"detail": "Not found"}
    assert not ann.store.files, "the photo goes with the draft"


# ---------- a Day code on the catalogue button ----------


async def _day_promo(api, *, active=True, book_until=None) -> tuple[str, str]:
    """A Day code (no company). Random name: the test database is shared and kept."""
    promo_id, code = uuid.uuid4(), f"T{secrets.token_hex(5).upper()}"
    async with api.maker() as s:
        s.add(PromoCodeModel(id=promo_id, company_id=None, code=code, discount_percent=Decimal("10"),
                             is_active=active, book_until=book_until))
        await s.commit()
    return str(promo_id), code


CATALOG = {"button_kind": "catalog", "button_label": "Каталог Day"}


async def test_a_catalogue_button_with_a_day_code_is_saved_tried_sent_and_opens_the_catalogue_with_the_code(ann):
    staff = await _staff_with_chat(ann)
    promo_id, code = await _day_promo(ann)
    await _guests(ann, 1)

    tested = await _tested(ann, staff, **CATALOG, promo_code_id=promo_id)
    assert tested["promo_code_id"] == promo_id
    (chat, _, markup), = ann.bot.sent
    assert chat == staff.chat
    assert markup["inline_keyboard"][0][0]["web_app"]["url"].endswith(f"/me?go=%2F%3Fpromo%3D{code}")

    assert (await _send(ann, staff, tested["id"], 1)).status_code == 200
    await _rounds(ann, ann.bot)
    (_, _, guest_markup), = [m for m in ann.bot.announcements() if m[0] != staff.chat]
    assert guest_markup["inline_keyboard"][0][0]["web_app"]["url"].endswith(f"/me?go=%2F%3Fpromo%3D{code}")


async def test_a_day_code_is_refused_on_a_host_button_and_a_hosts_code_on_the_catalogue_button(ann):
    staff = await _staff_with_chat(ann)
    host, _ = await _approved_host(ann)
    day_id, _ = await _day_promo(ann)
    hosts_code = await _promo(ann, host, "ZIMA15")
    on_host = {"text": "Т", "button_kind": "host", "button_label": "Смотреть", "host_company_id": host.company_id}

    for body in (
        {**on_host, "promo_code_id": day_id},
        {"text": "Т", **CATALOG, "promo_code_id": hosts_code},
        {"text": "Т", **CATALOG, "promo_code_id": str(uuid.uuid4())},
    ):
        refused = await ann.post(BASE, json=body, headers=staff.headers)
        assert (refused.status_code, refused.json()["detail"]) == (422, {"code": "promo_not_valid"}), body
    # Each kind still takes its own.
    own = await ann.post(BASE, json={**on_host, "promo_code_id": hosts_code}, headers=staff.headers)
    assert own.status_code == 201
    assert (await ann.post(BASE, json={"text": "Т", **CATALOG}, headers=staff.headers)).status_code == 201


async def test_a_day_code_that_is_off_or_past_its_last_day_is_refused_and_a_last_day_is_not(ann):
    staff = await _staff_with_chat(ann)
    today = datetime.now(ZoneInfo("Asia/Almaty")).date()  # Day's default zone: an announcement has no host
    off, _ = await _day_promo(ann, active=False)
    gone, _ = await _day_promo(ann, book_until=today - timedelta(days=1))
    last, _ = await _day_promo(ann, book_until=today)
    for promo in (off, gone):
        refused = await ann.post(BASE, json={"text": "Т", **CATALOG, "promo_code_id": promo}, headers=staff.headers)
        assert (refused.status_code, refused.json()["detail"]) == (422, {"code": "promo_not_valid"})
    assert (await ann.post(BASE, json={"text": "Т", **CATALOG, "promo_code_id": last},
                           headers=staff.headers)).status_code == 201


@pytest.mark.parametrize("how", ["off", "expired"])
async def test_a_day_code_gone_after_the_save_stops_the_test_and_the_send_and_nothing_is_queued(ann, how):
    staff = await _staff_with_chat(ann)
    promo_id, _ = await _day_promo(ann)
    await _guests(ann, 2)
    tested = await _tested(ann, staff, **CATALOG, promo_code_id=promo_id)
    other = await _draft(ann, staff, text="Второй", **CATALOG, promo_code_id=promo_id)

    if how == "off":
        await _sql(ann, "UPDATE promo_codes SET is_active = false WHERE id = :i", i=promo_id)
    else:
        await _sql(ann, "UPDATE promo_codes SET book_until = :d WHERE id = :i",
                   d=datetime.now(ZoneInfo("Asia/Almaty")).date() - timedelta(days=1), i=promo_id)

    sent = await _send(ann, staff, tested["id"], 2)
    assert (sent.status_code, sent.json()["detail"]) == (409, {"code": "promo_not_valid"})
    assert await _rows(ann, tested["id"]) == []
    retried = await ann.post(f"{BASE}/{other['id']}/test", headers=staff.headers)
    assert (retried.status_code, retried.json()["detail"]) == (409, {"code": "promo_not_valid"})


async def test_the_lookup_of_a_day_code_never_returns_a_hosts_code_and_the_hosts_never_a_day_code(ann):
    from app.infrastructure.repositories.announcements import SqlAnnouncementRepository

    host, _ = await _approved_host(ann)
    day_id, code = await _day_promo(ann)
    hosts_code = await _promo(ann, host, "ZIMA15")
    async with ann.maker() as s:
        repo = SqlAnnouncementRepository(s)
        assert await repo.day_promo_code(uuid.UUID(day_id)) == code
        assert await repo.day_promo_code(uuid.UUID(hosts_code)) is None
        assert await repo.promo_code(uuid.UUID(host.company_id), uuid.UUID(day_id)) is None
        assert await repo.promo_code(None, uuid.UUID(day_id)) is None  # `== None` would read as IS NULL


async def test_the_day_codes_that_work_are_listed_apart_from_the_hosts_and_the_hosts_list_is_as_before(ann):
    staff = await _staff_with_chat(ann)
    host, _ = await _approved_host(ann)
    await _promo(ann, host, "ZIMA15")
    on_id, on_code = await _day_promo(ann)
    _, off_code = await _day_promo(ann, active=False)
    _, gone_code = await _day_promo(ann, book_until=datetime.now(ZoneInfo("Asia/Almaty")).date() - timedelta(days=1))

    listed = (await ann.get(f"{BASE}/day-codes", headers=staff.headers)).json()
    by_code = {c["code"]: c for c in listed}
    assert on_code in by_code and off_code not in by_code and gone_code not in by_code
    assert by_code[on_code] == {"id": on_id, "code": on_code, "discount_percent": "10.00", "discount_fixed": None}

    targets = (await ann.get(f"{BASE}/targets", headers=staff.headers)).json()
    assert isinstance(targets, list)
    assert on_code not in [p["code"] for t in targets for p in t["promo_codes"]]


async def test_a_code_goes_when_the_button_becomes_one_that_cannot_carry_it(ann):
    staff = await _staff_with_chat(ann)
    host, _ = await _approved_host(ann)
    hosts_code = await _promo(ann, host, "ZIMA15")
    day_id, _ = await _day_promo(ann)

    on_host = await _draft(ann, staff, button_kind="host", button_label="Смотреть",
                           host_company_id=host.company_id, promo_code_id=hosts_code)
    changed = await ann.patch(f"{BASE}/{on_host['id']}", json={"button_kind": "catalog"}, headers=staff.headers)
    assert (changed.json()["promo_code_id"], changed.json()["host_company_id"]) == (None, None)

    on_catalog = await _draft(ann, staff, **CATALOG, promo_code_id=day_id)
    changed = await ann.patch(f"{BASE}/{on_catalog['id']}", json={"button_kind": "none"}, headers=staff.headers)
    assert (changed.json()["promo_code_id"], changed.json()["button_label"]) == (None, None)
