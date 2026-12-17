"""The Telegram provider's new calls, its typed errors, and the guest bot's own token."""

from __future__ import annotations

import json

import pytest

from app.config import settings
from app.domain.messaging.value_objects import Channel
from app.infrastructure.messaging import providers
from app.infrastructure.messaging.factory import get_guest_provider, get_provider, get_providers
from app.infrastructure.messaging.providers import (
    ProviderBlocked,
    ProviderError,
    ProviderRetryAfter,
    TelegramProvider,
)


class StubResponse:
    def __init__(self, status_code: int, body: dict) -> None:
        self.status_code = status_code
        self._body = body

    @property
    def text(self) -> str:
        return json.dumps(self._body)

    def json(self) -> dict:
        return self._body


@pytest.fixture
def calls(monkeypatch):
    """Records (url, payload) and answers each post with the next queued response."""
    class Recorded(list):
        queue: list[StubResponse]

    recorded = Recorded()
    queue: list[StubResponse] = []
    recorded.queue = queue

    class Client:
        def __call__(self, *a, **k):
            return self

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, json=None, **kw):
            recorded.append((url, json))
            return queue.pop(0) if queue else StubResponse(200, {"ok": True, "result": {"message_id": 5}})

    monkeypatch.setattr(providers.httpx, "AsyncClient", Client())
    return recorded


class TestTypedErrors:
    async def test_403_means_the_user_blocked_the_bot(self, calls):
        calls.queue.append(StubResponse(403, {"ok": False, "description": "Forbidden: bot was blocked by the user"}))

        with pytest.raises(ProviderBlocked):
            await TelegramProvider(token="t").send_message("1", "hi")

    async def test_429_carries_the_seconds_to_wait(self, calls):
        body = {"ok": False, "description": "Too Many Requests", "parameters": {"retry_after": 17}}
        calls.queue.append(StubResponse(429, body))

        with pytest.raises(ProviderRetryAfter) as caught:
            await TelegramProvider(token="t").send_message("1", "hi")

        assert caught.value.retry_after == 17

    async def test_429_without_the_parameter_still_raises(self, calls):
        calls.queue.append(StubResponse(429, {"ok": False}))

        with pytest.raises(ProviderRetryAfter) as caught:
            await TelegramProvider(token="t").send_message("1", "hi")

        assert caught.value.retry_after == 5, "a sender must never wait zero seconds"

    async def test_send_text_raises_them_too_and_callers_of_ProviderError_still_catch_them(self, calls):
        calls.queue.append(StubResponse(403, {"ok": False}))

        with pytest.raises(ProviderError):
            await TelegramProvider(token="t").send_text("1", "hi")

    async def test_other_failures_stay_plain(self, calls):
        calls.queue.append(StubResponse(400, {"ok": False, "description": "chat not found"}))

        with pytest.raises(ProviderError) as caught:
            await TelegramProvider(token="t").send_message("1", "hi")

        assert type(caught.value) is ProviderError


class TestNewCalls:
    async def test_send_message_carries_any_keyboard(self, calls):
        markup = {"keyboard": [[{"text": "Номер", "request_contact": True}]], "resize_keyboard": True}

        sent = await TelegramProvider(token="t").send_message("1", "hi", reply_markup=markup)

        url, payload = calls[0]
        assert url == "https://api.telegram.org/bott/sendMessage"
        assert payload["reply_markup"] == markup
        assert sent.provider_message_id == "5"

    async def test_answer_callback_query(self, calls):
        await TelegramProvider(token="t").answer_callback_query("cb")

        assert calls[0] == ("https://api.telegram.org/bott/answerCallbackQuery", {"callback_query_id": "cb"})

    async def test_set_commands_for_a_language(self, calls):
        await TelegramProvider(token="t").set_commands([{"command": "stop", "description": "x"}], "kk")

        assert calls[0][1]["language_code"] == "kk"

    async def test_the_webhook_takes_its_own_updates_and_keeps_pending(self, calls):
        await TelegramProvider(token="t").set_webhook(
            "https://x/y",
            "s",
            allowed_updates=["message", "callback_query", "my_chat_member"],
            drop_pending_updates=False,
        )

        payload = calls[0][1]
        assert payload["allowed_updates"] == ["message", "callback_query", "my_chat_member"]
        assert payload["drop_pending_updates"] is False

    async def test_the_staff_webhook_is_unchanged(self, calls):
        await TelegramProvider(token="t").set_webhook("https://x/y", "s")

        payload = calls[0][1]
        assert payload["allowed_updates"] == ["message"]
        assert payload["drop_pending_updates"] is True


class TestAnswersThatAreNotErrors:
    def _bad(self, description: str) -> StubResponse:
        return StubResponse(400, {"ok": False, "error_code": 400, "description": f"Bad Request: {description}"})

    async def test_delete(self, calls):
        bot = TelegramProvider(token="t")

        assert await bot.delete_message("1", 7) is True
        assert calls[0] == ("https://api.telegram.org/bott/deleteMessage", {"chat_id": "1", "message_id": 7})

    async def test_a_message_already_gone_counts_as_deleted(self, calls):
        calls.queue.append(self._bad("message to delete not found"))

        assert await TelegramProvider(token="t").delete_message("1", 7) is True

    async def test_a_message_too_old_says_so(self, calls):
        calls.queue.append(self._bad("message can't be deleted for everyone"))

        assert await TelegramProvider(token="t").delete_message("1", 7) is False

    async def test_other_delete_failures_raise(self, calls):
        calls.queue.append(self._bad("chat not found"))

        with pytest.raises(ProviderError):
            await TelegramProvider(token="t").delete_message("1", 7)

    async def test_an_edit_to_the_same_text_is_fine(self, calls):
        same = "message is not modified: specified new message content and reply markup are exactly the same"
        calls.queue.append(self._bad(same))

        await TelegramProvider(token="t").edit_message_text("1", 7, "x", reply_markup=None)

    async def test_other_edit_failures_raise(self, calls):
        calls.queue.append(self._bad("message to edit not found"))

        with pytest.raises(ProviderError):
            await TelegramProvider(token="t").edit_message_text("1", 7, "x", reply_markup=None)


class TestGuestTokenNeverFallsBack:
    async def test_an_empty_guest_token_is_not_the_staff_bot(self, calls, monkeypatch):
        monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "staff-token")
        monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "")

        provider = get_guest_provider()

        assert provider.is_configured is False
        with pytest.raises(ProviderError):
            await provider.send_message("1", "hi")
        with pytest.raises(ProviderError):
            await provider.set_webhook("https://x/y", "s")
        assert calls == [], "nothing may reach Telegram with the staff token"

    async def test_a_set_guest_token_is_used(self, calls, monkeypatch):
        monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "staff-token")
        monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "guest-token")

        await get_guest_provider().send_message("1", "hi")

        assert calls[0][0] == "https://api.telegram.org/botguest-token/sendMessage"

    def test_the_staff_dispatcher_cannot_reach_the_guest_bot(self):
        assert set(get_providers()) == {Channel.TELEGRAM, Channel.WHATSAPP}
        assert get_provider(Channel.TELEGRAM) is not get_guest_provider()

    def test_the_staff_bot_still_reads_its_own_setting(self, monkeypatch):
        monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "staff-token")

        assert TelegramProvider().is_configured is True
