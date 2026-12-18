"""The guests' webhook: secret, switch-off, repeats, Redis down, and errors that must stay quiet."""

from __future__ import annotations

import logging

import pytest
from httpx import ASGITransport, AsyncClient

from app.application.guest_app.service import GuestAppService
from app.config import settings
from app.domain.messaging.services import SentMessage
from app.infrastructure.database import get_session
from app.infrastructure.messaging import guest_bot_setup
from app.infrastructure.messaging.providers import ProviderBlocked, ProviderRetryAfter
from app.main import app
from app.presentation.api.v1 import webhooks
from tests.test_guest_app_service import KZ, FakeAccounts, FakeMemory, contact_update, make_bot, text_update

SECRET = "guest-secret"


class FakeSession:
    def __init__(self) -> None:
        self.commits = 0
        self.rollbacks = 0

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        self.rollbacks += 1


class SpyBot:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str, dict | None]] = []
        self.answered: list[str] = []
        self.edited: list[tuple] = []
        self.deleted: list[tuple[str, int]] = []
        self.fail_with: Exception | None = None

    async def send_message(self, to, text, *, reply_markup=None):
        if self.fail_with:
            raise self.fail_with
        self.sent.append((to, text, reply_markup))
        return SentMessage(provider_message_id=str(100 + len(self.sent)))

    async def delete_message(self, chat_id, message_id):
        self.deleted.append((chat_id, message_id))
        return True

    async def answer_callback_query(self, callback_query_id, text=None):
        self.answered.append(callback_query_id)

    async def edit_message_text(self, chat_id, message_id, text, *, reply_markup):
        self.edited.append((chat_id, message_id, text, reply_markup))


class FakeRedis:
    def __init__(self) -> None:
        self.seen: set[str] = set()

    def set(self, key, value, nx=False, ex=None):
        if nx and key in self.seen:
            return None
        self.seen.add(key)
        return True


class BrokenRedis:
    def set(self, *args, **kwargs):
        raise ConnectionError("redis is down")


@pytest.fixture
def wired(monkeypatch):
    accounts = FakeAccounts()
    session = FakeSession()
    bot = SpyBot()
    redis = FakeRedis()
    memory = FakeMemory()
    monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "guest-token")
    monkeypatch.setattr(settings, "GUEST_BOT_WEBHOOK_SECRET", SECRET)
    monkeypatch.setattr(webhooks, "build_guest_app", lambda _s: make_bot(accounts, memory=memory))
    monkeypatch.setattr(webhooks, "get_guest_chat_memory", lambda: memory)
    monkeypatch.setattr(webhooks, "get_guest_provider", lambda: bot)
    monkeypatch.setattr(webhooks, "get_redis", lambda: redis)
    app.dependency_overrides[get_session] = lambda: session
    yield type("Wired", (), {"accounts": accounts, "session": session, "bot": bot, "redis": redis})
    app.dependency_overrides.pop(get_session, None)


async def post(update: dict, secret: str = SECRET):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        return await client.post(
            "/api/v1/webhooks/telegram-guest",
            json=update,
            headers={"X-Telegram-Bot-Api-Secret-Token": secret},
        )


def with_id(update_id: int, update: dict) -> dict:
    return {"update_id": update_id, **update}


class TestSwitchAndSecret:
    async def test_an_empty_token_switches_the_endpoint_off(self, wired, monkeypatch):
        monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "")

        assert (await post(with_id(1, text_update(10, "/start")))).status_code == 503
        assert wired.bot.sent == []

    async def test_an_empty_secret_switches_it_off(self, wired, monkeypatch):
        monkeypatch.setattr(settings, "GUEST_BOT_WEBHOOK_SECRET", "")

        assert (await post(with_id(1, text_update(10, "/start")), secret="")).status_code == 503

    async def test_a_wrong_secret_is_refused(self, wired):
        assert (await post(with_id(1, text_update(10, "/start")), secret="nope")).status_code == 403
        assert wired.bot.sent == []

    async def test_the_staff_secret_does_not_open_it(self, wired, monkeypatch):
        monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "staff-secret")

        assert (await post(with_id(1, text_update(10, "/start")), secret="staff-secret")).status_code == 403


class TestHandling:
    async def test_a_contact_is_saved_then_answered(self, wired):
        response = await post(with_id(1, contact_update(10, "77471234567")))

        assert response.status_code == 200
        assert (await wired.accounts.get_by_phone(KZ)).telegram_id == 10
        assert wired.session.commits == 1
        assert wired.bot.sent[0][1] == "Спасибо, номер сохранён."

    async def test_a_button_tap_is_answered_through_answer_callback_query(self, wired):
        await post(with_id(1, contact_update(10, "77471234567")))
        query = {"id": "cb9", "from": {"id": 10}, "message": {"chat": {"id": 10}}, "data": "news:yes"}

        await post(with_id(2, {"callback_query": query}))

        assert wired.bot.answered == ["cb9"]

    async def test_the_card_is_edited_in_place(self, wired):
        await post(with_id(1, contact_update(10, "77471234567")))
        sent = len(wired.bot.sent)
        query = {"id": "cb9", "from": {"id": 10}, "message": {"message_id": 7, "chat": {"id": 10}}, "data": "news:no"}

        await post(with_id(2, {"callback_query": query}))

        [(chat, message_id, text, _)] = wired.bot.edited
        assert (chat, message_id) == ("10", 7) and "Новости и скидки: выключены" in text
        assert len(wired.bot.sent) == sent, "nothing new in the chat"

    async def test_a_repeated_update_id_is_handled_once(self, wired):
        update = with_id(5, contact_update(10, "77471234567"))

        await post(update)
        sent_once = len(wired.bot.sent)
        response = await post(update)

        assert response.status_code == 200
        assert len(wired.bot.sent) == sent_once
        assert wired.session.commits == 1

    async def test_redis_down_the_update_is_still_processed(self, wired, monkeypatch):
        monkeypatch.setattr(webhooks, "get_redis", lambda: BrokenRedis())

        response = await post(with_id(6, contact_update(10, "77471234567")))

        assert response.status_code == 200
        assert (await wired.accounts.get_by_phone(KZ)) is not None

    async def test_no_redis_at_all_the_update_is_still_processed(self, wired, monkeypatch):
        monkeypatch.setattr(webhooks, "get_redis", lambda: None)

        await post(with_id(7, contact_update(10, "77471234567")))

        assert (await wired.accounts.get_by_phone(KZ)) is not None


class TestErrorsStayQuiet:
    """An ERROR goes to the owner's alert chat; a guest's blocked chat must not."""

    async def test_a_failure_inside_is_a_warning_and_the_answer_is_200(self, wired, monkeypatch, caplog):
        async def boom(self, update):
            raise RuntimeError("database fell over")

        monkeypatch.setattr(GuestAppService, "handle_update", boom)
        caplog.set_level(logging.DEBUG)

        response = await post(with_id(8, text_update(10, "/start")))

        assert response.status_code == 200
        assert wired.session.rollbacks == 1
        assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []
        assert any(r.levelno == logging.WARNING for r in caplog.records)

    async def test_garbage_in_the_body_is_a_warning_too(self, wired, caplog):
        caplog.set_level(logging.DEBUG)

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post(
                "/api/v1/webhooks/telegram-guest",
                content=b"not json",
                headers={"X-Telegram-Bot-Api-Secret-Token": SECRET},
            )

        assert response.status_code == 200
        assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []

    @pytest.mark.parametrize(
        "error", [ProviderBlocked("403"), ProviderRetryAfter("429", 30), RuntimeError("network")]
    )
    async def test_a_failed_send_is_a_warning(self, wired, caplog, error):
        wired.bot.fail_with = error
        caplog.set_level(logging.DEBUG)

        response = await post(with_id(9, contact_update(10, "77471234567")))

        assert response.status_code == 200
        assert wired.session.commits == 1, "the number is kept even when the answer could not be sent"
        assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []
        assert wired.bot.deleted == [], "no card: nothing of the way to it is deleted"


class SpyRegistration:
    def __init__(self) -> None:
        self.calls: list[tuple] = []

    async def set_webhook(self, url, secret, **kwargs):
        self.calls.append(("webhook", url, secret, kwargs))

    async def set_menu_button(self, url, text):
        self.calls.append(("menu", url, text))

    async def set_commands(self, commands, language_code=None):
        self.calls.append(("commands", language_code, [c["command"] for c in commands]))


class TestRegistration:
    async def test_an_empty_token_registers_nothing(self, monkeypatch):
        spy = SpyRegistration()
        monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "")
        monkeypatch.setattr(guest_bot_setup, "get_guest_provider", lambda: spy)

        await guest_bot_setup.register_guest_bot()

        assert spy.calls == []

    async def test_a_token_registers_webhook_menu_and_commands(self, monkeypatch):
        spy = SpyRegistration()
        monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "guest-token")
        monkeypatch.setattr(settings, "GUEST_BOT_WEBHOOK_SECRET", SECRET)
        monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://api.example.com")
        monkeypatch.setattr(settings, "PUBLIC_APP_URL", "https://day.example.com/")
        monkeypatch.setattr(guest_bot_setup, "get_guest_provider", lambda: spy)

        await guest_bot_setup.register_guest_bot()

        webhook = spy.calls[0]
        assert webhook[1] == "https://api.example.com/api/v1/webhooks/telegram-guest"
        assert webhook[3] == {
            "allowed_updates": ["message", "callback_query", "my_chat_member"],
            "drop_pending_updates": False,
        }
        assert ("menu", "https://day.example.com/me", "Открыть Day") in spy.calls
        assert [c[1] for c in spy.calls if c[0] == "commands"] == [None, "kk", "en"]
