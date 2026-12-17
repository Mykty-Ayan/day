"""What the guests' bot does with an update: pure decisions, no HTTP.

The service reads and changes accounts and returns the replies to send. The webhook commits
first and sends after, so a guest is never told "linked" about a number that was not saved.
"""

from __future__ import annotations

import logging
import re
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone

from app.application.guest_app.messages import GuestMessagesService
from app.application.guest_app.stays import ListGuestStaysService
from app.application.guest_app.texts import TEXTS, pick_language
from app.domain.guest_app.entities import (
    REFERRAL_ALPHABET,
    REFERRAL_CODE_LENGTH,
    GuestAccount,
)
from app.domain.guest_app.repositories import AccountClash, GuestAccountRepository
from app.domain.phone import phone_e164

logger = logging.getLogger(__name__)

NEWS_YES = "news:yes"
NEWS_NO = "news:no"

# Two updates about the same number at once: the second one loses a unique constraint and
# looks again. A few rounds are plenty; the only other clash is a referral code by chance.
_ATTEMPTS = 5

_E164 = re.compile(r"^\+\d{10,15}$")


@dataclass(frozen=True)
class Reply:
    """One thing to send: a message, or the answer to a button tap."""

    chat_id: str = ""
    text: str = ""
    markup: dict | None = None
    callback_query_id: str | None = None
    # Set: edit this message of the chat instead of sending a new one.
    message_id: int | None = None


def telegram_phone(raw: str | None) -> str | None:
    """E.164 from a contact's `phone_number`, which comes with or without "+".

    Without "+" it is still international ("77471234567", "998901234567"), so "+" is put
    in front; phone_e164 alone would read ten digits from 7 as a Kazakh number without its code.
    """
    digits = re.sub(r"\D", "", raw or "")
    number = phone_e164(f"+{digits}") if digits else None
    return number if number and _E164.match(number) else None


def new_referral_code() -> str:
    return "".join(secrets.choice(REFERRAL_ALPHABET) for _ in range(REFERRAL_CODE_LENGTH))


def _command(text: str) -> str:
    """"/start g" and "/start@day_bot" are both "/start"."""
    head = text.split(maxsplit=1)[0] if text else ""
    return head.split("@", 1)[0].lower() if head.startswith("/") else ""


class GuestAppService:
    def __init__(
        self,
        accounts: GuestAccountRepository,
        stays: ListGuestStaysService,
        messages: GuestMessagesService,
        *,
        app_url: str,
        now: Callable[[], datetime] = datetime.utcnow,
    ) -> None:
        self._accounts = accounts
        self._stays = stays
        self._messages = messages
        self._app_url = app_url
        self._now = now

    async def handle_update(self, update: dict) -> list[Reply]:
        if update.get("message"):
            return await self._message(update["message"])
        if update.get("callback_query"):
            return await self._callback(update["callback_query"])
        if update.get("my_chat_member"):
            await self._membership(update["my_chat_member"])
        return []

    # --- messages ---

    async def _message(self, message: dict) -> list[Reply]:
        sender = message.get("from") or {}
        chat = message.get("chat") or {}
        if chat.get("type") != "private" or not isinstance(sender.get("id"), int):
            return []
        telegram_id: int = sender["id"]
        chat_id = str(chat.get("id"))

        account = await self._accounts.get_by_telegram_id(telegram_id)
        lang = pick_language(account.language if account else None, sender.get("language_code"))
        if account:
            account.last_seen_at = self._now()
            await self._accounts.save(account)

        if message.get("contact"):
            return await self._contact(message["contact"], sender, chat_id, lang)

        command = _command((message.get("text") or "").strip())
        if command == "/start":
            if account:
                return [self._say(chat_id, lang, "already_linked", markup=self._cabinet_markup(lang))]
            return [self._say(chat_id, lang, "welcome", markup=self._contact_keyboard(lang))]
        if command in ("/stop", "/news"):
            if account is None:
                return [self._say(chat_id, lang, "need_number", markup=self._contact_keyboard(lang))]
            account.wants_news = command == "/news"
            await self._accounts.save(account)
            return [self._say(chat_id, lang, "news_on" if account.wants_news else "news_off")]
        return [self._say(chat_id, lang, "hint")]

    async def _contact(self, contact: dict, sender: dict, chat_id: str, lang: str) -> list[Reply]:
        # Telegram fills user_id only for a contact the user shared with the button; a card
        # forwarded from the phone book has none, and its number is someone else's.
        phone = telegram_phone(contact.get("phone_number"))
        if contact.get("user_id") != sender["id"] or phone is None:
            return [self._say(chat_id, lang, "own_number_only", markup=self._contact_keyboard(lang))]

        account, linked = await self._bind(
            sender["id"], phone, sender.get("first_name") or "", sender.get("language_code")
        )
        lang = pick_language(account.language, None)
        now = self._now().replace(tzinfo=timezone.utc)
        if linked:
            await self._messages.skip_due(phone, now)
        # The cabinet's own count, so the two never disagree: going on now and ahead.
        stays = await self._stays.execute(phone, now)
        count = len(stays.current) + len(stays.upcoming)

        text = TEXTS[lang]["upcoming"].format(count=count) if count else TEXTS[lang]["number_saved"]
        # One message has one keyboard: the cabinet's button under «Спасибо, номер сохранён», the
        # question with its own. The «Отправить номер» keyboard hid itself on the tap (one-time); the reply to
        # the question takes it away for good.
        replies = [Reply(chat_id=chat_id, text=text, markup=self._cabinet_markup(lang))]
        if account.wants_news is None:
            replies.append(Reply(chat_id=chat_id, text=TEXTS[lang]["news_question"], markup=self._news_markup(lang)))
        return replies

    async def _bind(
        self, telegram_id: int, phone: str, first_name: str, language_code: str | None
    ) -> tuple[GuestAccount, bool]:
        """The number's account, and whether this Telegram was linked to it just now."""
        for attempt in range(_ATTEMPTS):
            try:
                return await self._bind_once(telegram_id, phone, first_name, language_code)
            except AccountClash:
                if attempt == _ATTEMPTS - 1:
                    raise
                logger.warning("Guest account clash, looking again (attempt %s)", attempt + 1)
        raise AssertionError("unreachable")

    async def _bind_once(
        self, telegram_id: int, phone: str, first_name: str, language_code: str | None
    ) -> tuple[GuestAccount, bool]:
        by_phone = await self._accounts.get_by_phone(phone)
        by_telegram = await self._accounts.get_by_telegram_id(telegram_id)

        if by_telegram is not None and (by_phone is None or by_telegram.id != by_phone.id):
            # This Telegram now speaks for another number. The old record keeps its number and
            # referral code, loses the Telegram, and its sessions end.
            by_telegram.telegram_id = None
            by_telegram.token_version += 1
            await self._accounts.save(by_telegram)

        if by_phone is None:
            account = GuestAccount(
                phone=phone,
                referral_code=new_referral_code(),
                telegram_id=telegram_id,
                # The name is taken once, here, and never overwritten: the guest may fix it later.
                name=first_name.strip()[:255],
                language=pick_language(None, language_code),
            )
            await self._accounts.add(account)
            return account, True

        linked = by_phone.telegram_id != telegram_id
        if linked:
            # The number moves to another Telegram: the old phone must not stay in the cabinet.
            by_phone.telegram_id = telegram_id
            by_phone.token_version += 1
        by_phone.blocked_at = None
        by_phone.last_seen_at = self._now()
        await self._accounts.save(by_phone)
        return by_phone, linked

    # --- buttons and membership ---

    async def _callback(self, query: dict) -> list[Reply]:
        answer = Reply(callback_query_id=str(query.get("id")))
        telegram_id = (query.get("from") or {}).get("id")
        account = await self._accounts.get_by_telegram_id(telegram_id) if isinstance(telegram_id, int) else None
        data = query.get("data")
        if account is None or data not in (NEWS_YES, NEWS_NO):
            return [answer]

        account.wants_news = data == NEWS_YES
        await self._accounts.save(account)
        message = query.get("message") or {}
        chat_id = str((message.get("chat") or {}).get("id") or telegram_id)
        lang = pick_language(account.language, None)
        replies = [answer]
        if isinstance(message.get("message_id"), int):
            # The question keeps the answer and loses its buttons: a second tap has nothing to change.
            said = TEXTS[lang]["yes" if account.wants_news else "no"]
            answered = TEXTS[lang]["your_answer"].format(answer=said)
            question = f"{TEXTS[lang]['news_question']}\n\n<b>{answered}</b>"
            replies.append(
                Reply(chat_id=chat_id, text=question, markup={"inline_keyboard": []}, message_id=message["message_id"])
            )
        replies.append(
            self._say(chat_id, lang, "news_on" if account.wants_news else "news_off", markup={"remove_keyboard": True})
        )
        return replies

    async def _membership(self, change: dict) -> None:
        chat = change.get("chat") or {}
        if chat.get("type") != "private" or not isinstance(chat.get("id"), int):
            return
        account = await self._accounts.get_by_telegram_id(chat["id"])
        if account is None:
            return
        status = (change.get("new_chat_member") or {}).get("status")
        if status == "kicked":
            account.blocked_at = self._now()
        elif status == "member":
            account.blocked_at = None
        else:
            return
        await self._accounts.save(account)

    # --- building replies ---

    def _say(self, chat_id: str, lang: str, key: str, *, markup: dict | None = None) -> Reply:
        return Reply(chat_id=chat_id, text=TEXTS[lang][key], markup=markup)

    def _contact_keyboard(self, lang: str) -> dict:
        return {
            "keyboard": [[{"text": TEXTS[lang]["share_number"], "request_contact": True}]],
            "resize_keyboard": True,
            "one_time_keyboard": True,
        }

    def _cabinet_button(self, lang: str) -> dict:
        return {"text": TEXTS[lang]["open_cabinet"], "web_app": {"url": self._app_url}}

    def _news_markup(self, lang: str) -> dict:
        return {
            "inline_keyboard": [
                [
                    {"text": TEXTS[lang]["yes"], "callback_data": NEWS_YES},
                    {"text": TEXTS[lang]["no"], "callback_data": NEWS_NO},
                ]
            ]
        }

    def _cabinet_markup(self, lang: str) -> dict:
        return {"inline_keyboard": [[self._cabinet_button(lang)]]}
