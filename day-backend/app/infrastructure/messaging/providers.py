"""Concrete message providers.

Each one implements `MessageProvider` and is the only place that knows a
vendor's HTTP shape.
"""

from __future__ import annotations

import json
import logging

import httpx

from app.config import settings
from app.domain.messaging.services import AppButton, SentMessage
from app.domain.messaging.value_objects import Channel

logger = logging.getLogger(__name__)

_TIMEOUT = httpx.Timeout(10.0, connect=5.0)
# A photo of a few MB goes up in the request itself.
_UPLOAD_TIMEOUT = httpx.Timeout(30.0, connect=5.0)


def _blames_button(error: str) -> bool:
    # BUTTON_TYPE_INVALID, BUTTON_URL_INVALID, WEBAPP_URL_INVALID and the like.
    upper = error.upper()
    return "BUTTON" in upper or "WEBAPP" in upper or "WEB_APP" in upper


class ProviderError(RuntimeError):
    """A message could not be delivered. Callers retry through the outbox."""


class ProviderBlocked(ProviderError):
    """Telegram answered 403: the user blocked the bot or deleted the chat."""


class ProviderBadFile(ProviderError):
    """Telegram does not know the file_id it was given: the photo has to be uploaded again."""


class ProviderRetryAfter(ProviderError):
    """Telegram answered 429: wait `retry_after` seconds before sending again."""

    def __init__(self, message: str, retry_after: int) -> None:
        super().__init__(message)
        self.retry_after = retry_after


_DEFAULT_RETRY_AFTER = 5


def _telegram_error(response) -> ProviderError:
    message = f"Telegram returned {response.status_code}: {response.text[:200]}"
    if response.status_code == 403:
        return ProviderBlocked(message)
    if response.status_code == 429:
        try:
            retry_after = int(response.json()["parameters"]["retry_after"])
        except (ValueError, KeyError, TypeError):
            # Never 0: a sender that waits "0 seconds" would loop without a pause.
            retry_after = _DEFAULT_RETRY_AFTER
        return ProviderRetryAfter(message, retry_after)
    return ProviderError(message)


class TelegramProvider:
    """Telegram Bot API — the host-facing channel."""

    channel = Channel.TELEGRAM

    def __init__(self, token: str | None = None) -> None:
        # None means the staff bot. An empty string stays empty: the guests' bot
        # must never fall back to the staff token when its own is not set.
        self._token = settings.TELEGRAM_BOT_TOKEN if token is None else token

    @property
    def is_configured(self) -> bool:
        return bool(self._token)

    async def send_text(self, to: str, text: str, *, buttons: list[AppButton] | None = None) -> SentMessage:
        if not self.is_configured:
            raise ProviderError("TELEGRAM_BOT_TOKEN is not set")

        url = f"https://api.telegram.org/bot{self._token}/sendMessage"
        payload = {
            "chat_id": to,
            "text": text,
            # HTML rather than Markdown: guest names and property titles contain
            # underscores and asterisks often enough that Markdown breaks.
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
        if buttons:
            payload["reply_markup"] = {
                "inline_keyboard": [[{"text": b.text, "web_app": {"url": b.url}} for b in buttons]]
            }
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            response = await client.post(url, json=payload)
            if response.status_code == 400 and buttons and _blames_button(response.text):
                # The button is a convenience; the notice is the point. Telegram
                # refuses the whole message over a button it dislikes.
                logger.warning("Telegram refused the button, sending the text alone: %s", response.text[:200])
                del payload["reply_markup"]
                response = await client.post(url, json=payload)

        if response.status_code != 200:
            raise _telegram_error(response)

        body = response.json()
        if not body.get("ok"):
            raise ProviderError(f"Telegram rejected the message: {body.get('description')}")
        return SentMessage(provider_message_id=str(body["result"]["message_id"]))

    async def _call(self, method: str, payload: dict) -> dict:
        if not self.is_configured:
            raise ProviderError("The Telegram bot token is not set")
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            response = await client.post(f"https://api.telegram.org/bot{self._token}/{method}", json=payload)
        if response.status_code != 200:
            raise _telegram_error(response)
        body = response.json()
        if not body.get("ok"):
            raise ProviderError(f"Telegram rejected {method}: {body.get('description')}")
        return body

    async def send_message(self, to: str, text: str, *, reply_markup: dict | None = None) -> SentMessage:
        """Send text with any keyboard Telegram knows: reply (request_contact), remove,
        or inline (callback, url, web_app). `send_text` only draws web_app buttons."""
        payload: dict = {"chat_id": to, "text": text, "parse_mode": "HTML", "disable_web_page_preview": True}
        if reply_markup:
            payload["reply_markup"] = reply_markup
        body = await self._call("sendMessage", payload)
        return SentMessage(provider_message_id=str(body["result"]["message_id"]))

    async def send_photo(
        self, to: str, photo: str | bytes, caption: str, *, reply_markup: dict | None = None
    ) -> str:
        """A photo with an HTML caption. `photo` is a Telegram file_id, or the JPEG's bytes (uploaded as
        a file). Returns the file_id Telegram gives the photo: sent by it, the file is not uploaded again."""
        if not self.is_configured:
            raise ProviderError("The Telegram bot token is not set")
        url = f"https://api.telegram.org/bot{self._token}/sendPhoto"
        fields: dict = {"chat_id": to, "caption": caption, "parse_mode": "HTML"}
        async with httpx.AsyncClient(timeout=_UPLOAD_TIMEOUT) as client:
            if isinstance(photo, bytes):
                # Multipart: a nested value goes as a JSON string.
                if reply_markup:
                    fields["reply_markup"] = json.dumps(reply_markup)
                response = await client.post(url, data=fields, files={"photo": ("photo.jpg", photo, "image/jpeg")})
            else:
                fields["photo"] = photo
                if reply_markup:
                    fields["reply_markup"] = reply_markup
                response = await client.post(url, json=fields)
        if response.status_code == 400 and isinstance(photo, str) and "file" in response.text.lower():
            # «wrong file identifier/HTTP URL specified» and its kin.
            raise ProviderBadFile(f"Telegram returned 400: {response.text[:200]}")
        if response.status_code != 200:
            raise _telegram_error(response)
        body = response.json()
        if not body.get("ok"):
            raise ProviderError(f"Telegram rejected sendPhoto: {body.get('description')}")
        # The sizes come smallest first; the last is the one that was stored.
        return str(body["result"]["photo"][-1]["file_id"])

    async def edit_message_text(self, chat_id: str, message_id: int, text: str, *, reply_markup: dict | None) -> None:
        """Rewrite a message the bot sent; an empty inline keyboard takes its buttons away. The same text
        and buttons again (two taps of one button) is an answer, not an error."""
        payload: dict = {"chat_id": chat_id, "message_id": message_id, "text": text, "parse_mode": "HTML"}
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        try:
            await self._call("editMessageText", payload)
        except ProviderError as exc:
            if "message is not modified" not in str(exc).lower():
                raise

    async def delete_message(self, chat_id: str, message_id: int) -> bool:
        """False when Telegram says the message can't be deleted (older than 48 hours). A message that
        is gone already counts as deleted."""
        try:
            await self._call("deleteMessage", {"chat_id": chat_id, "message_id": message_id})
        except ProviderError as exc:
            said = str(exc).lower()
            if "message to delete not found" in said:
                return True
            if "message can't be deleted" in said:
                return False
            raise
        return True

    async def answer_callback_query(self, callback_query_id: str, text: str | None = None) -> None:
        payload = {"callback_query_id": callback_query_id}
        if text:
            payload["text"] = text
        await self._call("answerCallbackQuery", payload)

    async def set_commands(self, commands: list[dict], language_code: str | None = None) -> None:
        """The bot's command list; `language_code` sets the list for that language only."""
        payload: dict = {"commands": commands}
        if language_code:
            payload["language_code"] = language_code
        await self._call("setMyCommands", payload)

    async def download_file(self, file_id: str, max_bytes: int) -> bytes:
        """Fetch a file the user sent us — a voice note, in practice.

        Two hops, because Telegram hands out a path before it hands out bytes.
        The size is checked against the metadata first so an oversized file
        costs one small request rather than a download.
        """
        if not self.is_configured:
            raise ProviderError("TELEGRAM_BOT_TOKEN is not set")

        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            described = await client.get(
                f"https://api.telegram.org/bot{self._token}/getFile", params={"file_id": file_id}
            )
            if described.status_code != 200:
                raise ProviderError(f"Telegram returned {described.status_code} for getFile")

            body = described.json()
            if not body.get("ok"):
                raise ProviderError(f"Telegram refused the file: {body.get('description')}")

            result = body.get("result") or {}
            path = result.get("file_path")
            if not path:
                raise ProviderError("Telegram returned no file path")
            size = result.get("file_size")
            if isinstance(size, int) and size > max_bytes:
                raise ProviderError(f"File is {size} bytes, over the {max_bytes} limit")

            downloaded = await client.get(f"https://api.telegram.org/file/bot{self._token}/{path}")
            if downloaded.status_code != 200:
                raise ProviderError(f"Telegram returned {downloaded.status_code} downloading the file")

        content = downloaded.content
        if len(content) > max_bytes:
            raise ProviderError(f"File is {len(content)} bytes, over the {max_bytes} limit")
        return content

    async def set_webhook(
        self,
        url: str,
        secret: str,
        *,
        allowed_updates: list[str] | None = None,
        drop_pending_updates: bool = True,
    ) -> None:
        """Point Telegram at our webhook. Safe to call on every boot."""
        if not self.is_configured:
            raise ProviderError("TELEGRAM_BOT_TOKEN is not set")

        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            response = await client.post(
                f"https://api.telegram.org/bot{self._token}/setWebhook",
                json={
                    "url": url,
                    "secret_token": secret,
                    "allowed_updates": allowed_updates or ["message"],
                    # Updates queued while the bot was down are stale by the time
                    # we boot; answering them would confuse the host.
                    "drop_pending_updates": drop_pending_updates,
                },
            )
        body = response.json()
        if response.status_code != 200 or not body.get("ok"):
            raise ProviderError(f"setWebhook failed: {body.get('description', response.text[:200])}")

    async def set_menu_button(self, url: str, text: str) -> None:
        """Point the bot's menu button at the Mini App.

        Nothing else registers the Mini App: the URL was previously typed into
        BotFather by hand, so a change of front-end domain left the button
        pointing at an address that no longer serves the app — and the failure
        was invisible here, because the request never reached us. Re-registering
        on every boot keeps the button and the deployment in step, the same way
        `set_webhook` already does for updates.
        """
        if not self.is_configured:
            raise ProviderError("TELEGRAM_BOT_TOKEN is not set")
        if not url.startswith("https://"):
            # Telegram rejects anything else, and a developer running against
            # localhost has no Mini App to point at anyway.
            raise ProviderError(f"Mini App URL must be https, got {url!r}")

        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            response = await client.post(
                f"https://api.telegram.org/bot{self._token}/setChatMenuButton",
                json={
                    # No chat_id: this sets the default button for every chat
                    # the bot is in, including ones opened after the deploy.
                    "menu_button": {
                        "type": "web_app",
                        "text": text,
                        "web_app": {"url": url},
                    }
                },
            )
        body = response.json()
        if response.status_code != 200 or not body.get("ok"):
            raise ProviderError(f"setChatMenuButton failed: {body.get('description', response.text[:200])}")


class WhapiProvider:
    """WhatsApp through whapi.cloud — the guest-facing channel."""

    channel = Channel.WHATSAPP

    def __init__(self, token: str | None = None, api_url: str | None = None) -> None:
        self._token = token or settings.WHAPI_TOKEN
        self._api_url = (api_url or settings.WHAPI_API_URL).rstrip("/")

    @property
    def is_configured(self) -> bool:
        return bool(self._token)

    async def send_text(self, to: str, text: str, *, buttons: list[AppButton] | None = None) -> SentMessage:
        # WhatsApp has no Mini App: buttons are dropped and the text goes alone.
        if not self.is_configured:
            raise ProviderError("WHAPI_TOKEN is not set")

        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            response = await client.post(
                f"{self._api_url}/messages/text",
                headers={"Authorization": f"Bearer {self._token}"},
                json={"to": to, "body": text},
            )

        if response.status_code >= 400:
            raise ProviderError(f"whapi returned {response.status_code}: {response.text[:200]}")

        body = response.json()
        if not body.get("sent", True):
            raise ProviderError(f"whapi did not send the message: {body}")
        return SentMessage(provider_message_id=str(body.get("message", {}).get("id", "")))


class FakeProvider:
    """Records what would have been sent. Used by every unit test."""

    def __init__(self, channel: Channel = Channel.TELEGRAM, fail_with: str | None = None) -> None:
        self.channel = channel
        self.sent: list[tuple[str, str]] = []
        self.buttons: list[list[AppButton] | None] = []
        self._fail_with = fail_with

    async def send_text(self, to: str, text: str, *, buttons: list[AppButton] | None = None) -> SentMessage:
        if self._fail_with:
            raise ProviderError(self._fail_with)
        self.sent.append((to, text))
        self.buttons.append(buttons)
        return SentMessage(provider_message_id=f"fake-{len(self.sent)}")
