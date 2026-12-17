"""The guests' bot's chat as the guest sees it: one card that changes, and nothing of the way to it.

Each test runs updates through the webhook against a fake Telegram that keeps the chat (who wrote what,
the reply keyboard, the toasts) with Telegram's own rules: a bot deletes any message of a private chat
younger than 48 hours, and edits only a message without a reply keyboard. The chat memory is the real
Redis one over an in-memory Redis with expiry.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.domain.messaging.services import SentMessage
from app.infrastructure.database import get_session
from app.infrastructure.messaging import guest_chat_memory
from app.infrastructure.messaging.guest_chat_memory import RedisChatMemory
from app.infrastructure.messaging.providers import ProviderError
from app.main import app
from app.presentation.api.v1 import webhooks
from tests.test_guest_app_service import FakeAccounts, make_bot

SECRET = "guest-secret"
TG = 10
START = datetime(2026, 12, 18, 12, 0)

CARD_QUESTION = (
    "<b>Ваш кабинет Day</b>\n\nПредстоящих броней пока нет\nПрисылать новости и скидки Day?"
)
CARD_ON = "<b>Ваш кабинет Day</b>\n\nПредстоящих броней пока нет\nНовости и скидки: включены"
CARD_OFF = (
    "<b>Ваш кабинет Day</b>\n\nПредстоящих броней пока нет\n"
    "Новости и скидки: выключены. О вашей брони напишем всё равно"
)
QUIET = "Я не отвечаю на сообщения. На вопросы отвечает хозяин: его контакт — на странице брони."


class Clock:
    def __init__(self) -> None:
        self.now = START

    def pass_(self, **delta) -> None:
        self.now += timedelta(**delta)


class Telegram:
    """One private chat, kept as Telegram keeps it."""

    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        self.chat: dict[int, dict] = {}
        self.keyboard: dict | None = None
        self.toasts: list[str | None] = []
        self.calls: list[tuple] = []
        self._next_id = 1
        self.fail_sends_with: Exception | None = None

    def _add(self, who: str, text: str, markup: dict | None = None) -> int:
        message_id = self._next_id
        self._next_id += 1
        self.chat[message_id] = {"who": who, "text": text, "markup": markup, "at": self.clock.now}
        return message_id

    # --- the guest ---

    def guest_text(self, text: str) -> dict:
        message_id = self._add("guest", text)
        return {"message_id": message_id, "from": {"id": TG}, "chat": {"id": TG, "type": "private"}, "text": text}

    def guest_contact(self, phone: str, user_id: int | None = TG) -> dict:
        message_id = self._add("guest", f"contact {phone}")
        contact = {"phone_number": phone, "first_name": "Aida"}
        if user_id is not None:
            contact["user_id"] = user_id
        return {
            "message_id": message_id,
            "from": {"id": TG, "first_name": "Aida"},
            "chat": {"id": TG, "type": "private"},
            "contact": contact,
        }

    def tap(self, message_id: int, data: str, query_id: str = "q") -> dict:
        message = {"message_id": message_id, "chat": {"id": TG}}
        return {"id": query_id, "from": {"id": TG}, "data": data, "message": message}

    # --- the bot's calls ---

    async def send_message(self, to, text, *, reply_markup=None):
        self.calls.append(("send", text.split("\n")[0]))
        if self.fail_sends_with:
            raise self.fail_sends_with
        if reply_markup and "keyboard" in reply_markup:
            self.keyboard = reply_markup
        if reply_markup and reply_markup.get("remove_keyboard"):
            self.keyboard = None
        return SentMessage(provider_message_id=str(self._add("bot", text, reply_markup)))

    async def edit_message_text(self, chat_id, message_id, text, *, reply_markup):
        self.calls.append(("edit", message_id))
        message = self.chat.get(message_id)
        if message is None:
            raise ProviderError("Telegram returned 400: Bad Request: message to edit not found")
        if message["markup"] and "keyboard" in message["markup"]:
            raise ProviderError("Telegram returned 400: Bad Request: message can't be edited")
        message["text"], message["markup"] = text, reply_markup

    async def delete_message(self, chat_id, message_id):
        self.calls.append(("delete", message_id))
        message = self.chat.get(message_id)
        if message is None:
            return True
        if self.clock.now - message["at"] >= timedelta(hours=48):
            return False
        del self.chat[message_id]
        return True

    async def answer_callback_query(self, callback_query_id, text=None):
        self.calls.append(("toast", text))
        self.toasts.append(text)

    # --- what the guest sees ---

    def bot_messages(self) -> list[dict]:
        return [m for m in self.chat.values() if m["who"] == "bot"]

    def seen(self) -> list[str]:
        return [f"{m['who']}: {m['text']}" for _, m in sorted(self.chat.items())]

    def id_of(self, text_start: str) -> int:
        return next(i for i, m in self.chat.items() if m["who"] == "bot" and m["text"].startswith(text_start))


class FakeRedis:
    """get, set with ex, rpush, expire, lrange, delete; keys expire on the test's clock."""

    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        self.data: dict[str, object] = {}
        self.expires: dict[str, datetime] = {}

    def _live(self, key):
        if key in self.expires and self.clock.now >= self.expires[key]:
            self.data.pop(key, None)
            self.expires.pop(key, None)
        return self.data.get(key)

    def get(self, key):
        value = self._live(key)
        return None if value is None else str(value)

    def set(self, key, value, nx=False, ex=None):
        if nx and self._live(key) is not None:
            return None
        self.data[key] = value
        if ex:
            self.expires[key] = self.clock.now + timedelta(seconds=ex)
        return True

    def rpush(self, key, value):
        self.data.setdefault(key, [])
        self.data[key].append(str(value))

    def expire(self, key, seconds):
        self.expires[key] = self.clock.now + timedelta(seconds=seconds)

    def lrange(self, key, start, end):
        return list(self._live(key) or [])

    def delete(self, *keys):
        for key in keys:
            self.data.pop(key, None)


class BrokenRedis:
    def __getattr__(self, name):
        def fail(*args, **kwargs):
            raise ConnectionError("redis is down")

        return fail


class FakeSession:
    async def commit(self) -> None: ...

    async def rollback(self) -> None: ...


@pytest.fixture
def tg(monkeypatch):
    clock = Clock()
    telegram = Telegram(clock)
    redis = FakeRedis(clock)
    accounts = FakeAccounts()
    monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "guest-token")
    monkeypatch.setattr(settings, "GUEST_BOT_WEBHOOK_SECRET", SECRET)
    monkeypatch.setattr(
        webhooks, "build_guest_app", lambda _s: make_bot(accounts, memory=RedisChatMemory(), now=lambda: clock.now)
    )
    monkeypatch.setattr(webhooks, "get_guest_provider", lambda: telegram)
    monkeypatch.setattr(webhooks, "get_redis", lambda: redis)
    monkeypatch.setattr(guest_chat_memory, "get_redis", lambda: redis)
    app.dependency_overrides[get_session] = lambda: FakeSession()
    telegram.accounts = accounts
    telegram.redis = redis
    yield telegram
    app.dependency_overrides.pop(get_session, None)


_update_ids = iter(range(1, 10_000))


async def send(update_body: dict, key: str = "message", update_id: int | None = None) -> None:
    update = {"update_id": update_id or next(_update_ids), key: update_body}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(
            "/api/v1/webhooks/telegram-guest", json=update, headers={"X-Telegram-Bot-Api-Secret-Token": SECRET}
        )
    assert response.status_code == 200


async def link(tg: Telegram) -> int:
    """The whole first conversation; returns the card's id."""
    await send(tg.guest_text("/start"))
    await send(tg.guest_contact("77471234567"))
    return tg.id_of("<b>Ваш кабинет Day</b>")


class TestFirstConversation:
    async def test_ends_with_exactly_one_bot_message_and_none_of_the_guests(self, tg):
        await send(tg.guest_text("/start"))
        assert tg.seen() == [
            "guest: /start",
            "bot: Здравствуйте! Я бот Day. Пишу о ваших бронях и присылаю новости и скидки.\n\n"
            "Нажмите «Отправить номер» — я найду ваши брони у всех хозяев Day.",
        ]
        assert tg.keyboard["keyboard"][0][0]["request_contact"] is True

        tg.calls.clear()
        await send(tg.guest_contact("77471234567"))

        assert tg.seen() == [f"bot: {CARD_QUESTION}"]
        assert tg.keyboard is None, "the reply keyboard is taken away, not only hidden"
        # The keyboard goes with a message of its own, the card comes, then the way to it goes.
        assert tg.calls == [
            ("send", "Спасибо, номер сохранён."),
            ("send", "<b>Ваш кабинет Day</b>"),
            ("delete", 3),  # the contact with the number
            ("delete", 1),  # /start
            ("delete", 2),  # the greeting
            ("delete", 4),  # the message that took the keyboard away, last
        ]

    async def test_someone_elses_contact_twice_then_ones_own(self, tg):
        await send(tg.guest_text("/start"))
        refused = (
            "bot: Принимаем только номер этого Telegram.\n\n"
            "Нажмите «Отправить номер» — я найду ваши брони у всех хозяев Day."
        )

        await send(tg.guest_contact("77019998877", user_id=999))
        assert tg.seen() == ["guest: /start", refused], "the contact and the old greeting are gone"
        await send(tg.guest_contact("77019998877", user_id=None))
        assert tg.seen() == ["guest: /start", refused], "no second greeting piles up"
        assert tg.keyboard is not None

        await send(tg.guest_contact("77471234567"))
        assert tg.seen() == [f"bot: {CARD_QUESTION}"]

    async def test_redis_down_the_card_still_comes_and_nothing_fails(self, tg, monkeypatch):
        broken = BrokenRedis()
        monkeypatch.setattr(guest_chat_memory, "get_redis", lambda: broken)
        monkeypatch.setattr(webhooks, "get_redis", lambda: broken)

        await send(tg.guest_text("/start"))
        await send(tg.guest_contact("77471234567"))

        # Without the memory only the contact (its id comes with the update) can go.
        assert [m.split("\n")[0] for m in tg.seen()] == [
            "guest: /start",
            "bot: Здравствуйте! Я бот Day. Пишу о ваших бронях и присылаю новости и скидки.",
            "bot: <b>Ваш кабинет Day</b>",
        ]
        assert tg.keyboard is None
        await send(tg.guest_text("/start"))
        assert len([m for m in tg.bot_messages() if m["text"].startswith("<b>Ваш")]) == 2, "a fresh card, the old stays"

    async def test_a_repeated_update_changes_nothing(self, tg):
        await send(tg.guest_text("/start"))
        contact = tg.guest_contact("77471234567")
        await send(contact, update_id=5000)
        seen = tg.seen()

        await send(contact, update_id=5000)

        assert tg.seen() == seen


class TestButtons:
    async def test_the_answer_changed_back_and_forth_edits_one_card(self, tg):
        card = await link(tg)
        tg.calls.clear()

        await send(tg.tap(card, "news:yes"), key="callback_query")
        assert tg.seen() == [f"bot: {CARD_ON}"]
        switch = tg.chat[card]["markup"]["inline_keyboard"][1]
        assert switch == [{"text": "Выключить новости", "callback_data": "news:no"}]

        await send(tg.tap(card, "news:no"), key="callback_query")
        assert tg.seen() == [f"bot: {CARD_OFF}"]
        switch = tg.chat[card]["markup"]["inline_keyboard"][1]
        assert switch == [{"text": "Включить новости", "callback_data": "news:yes"}]

        await send(tg.tap(card, "news:yes"), key="callback_query")
        assert tg.seen() == [f"bot: {CARD_ON}"]
        assert tg.toasts == ["Новости включены", "Новости выключены", "Новости включены"]
        assert [c[0] for c in tg.calls if c[0] in ("send", "delete")] == [], "nothing new, nothing gone"

    async def test_two_taps_at_once_keep_the_card(self, tg):
        card = await link(tg)

        await asyncio.gather(
            send(tg.tap(card, "news:yes", "a"), key="callback_query"),
            send(tg.tap(card, "news:yes", "b"), key="callback_query"),
        )

        assert tg.seen() == [f"bot: {CARD_ON}"]
        assert tg.toasts == ["Новости включены", "Новости включены"]


class TestCommands:
    @pytest.mark.parametrize("command, card_text", [("/stop", CARD_OFF), ("/news", CARD_ON), ("/start", CARD_QUESTION)])
    async def test_the_command_and_the_old_card_go_a_fresh_card_comes_at_the_bottom(self, tg, command, card_text):
        old = await link(tg)
        tg.calls.clear()

        await send(tg.guest_text(command))

        assert tg.seen() == [f"bot: {card_text}"]
        assert old not in tg.chat
        assert tg.calls[0] == ("send", "<b>Ваш кабинет Day</b>"), "the new card first, deletions after"

    async def test_stop_when_already_off(self, tg):
        await link(tg)
        await send(tg.guest_text("/stop"))

        await send(tg.guest_text("/stop"))

        assert tg.seen() == [f"bot: {CARD_OFF}"]

    async def test_the_card_follows_the_state_the_command_set(self, tg):
        await link(tg)
        await send(tg.guest_text("/news"))

        await send(tg.guest_text("/start"))

        assert tg.seen() == [f"bot: {CARD_ON}"]


class TestOtherText:
    async def test_the_guests_words_stay_and_the_card_moves_below_them(self, tg):
        await link(tg)

        await send(tg.guest_text("а когда заезд?"))
        await send(tg.guest_text("алло"))

        assert tg.seen() == [
            "guest: а когда заезд?",
            "guest: алло",
            f"bot: {QUIET}\n\n{CARD_QUESTION}",
        ]

    async def test_a_tap_on_the_moved_card_drops_the_line(self, tg):
        await link(tg)
        await send(tg.guest_text("привет"))
        card = tg.id_of(QUIET)

        await send(tg.tap(card, "news:no"), key="callback_query")

        assert tg.seen() == ["guest: привет", f"bot: {CARD_OFF}"]


class TestOld:
    async def test_a_card_older_than_48_hours_stays_and_a_fresh_one_comes(self, tg):
        old = await link(tg)
        tg.clock.pass_(hours=49)

        await send(tg.guest_text("/start"))

        assert [m["text"] for m in tg.bot_messages()] == [CARD_QUESTION, CARD_QUESTION]
        assert ("delete", old) not in tg.calls, "the memory forgot it with Telegram's limit"

    async def test_an_old_card_is_still_edited_by_its_buttons(self, tg):
        card = await link(tg)
        tg.clock.pass_(days=10)

        await send(tg.tap(card, "news:yes"), key="callback_query")

        assert tg.chat[card]["text"] == CARD_ON


class TestFailures:
    async def test_a_card_that_could_not_be_sent_leaves_the_way_in_place(self, tg):
        await send(tg.guest_text("/start"))
        tg.fail_sends_with = ProviderError("Telegram returned 502: bad gateway")

        await send(tg.guest_contact("77471234567"))

        assert len(tg.seen()) == 3 and not any(c[0] == "delete" for c in tg.calls)
