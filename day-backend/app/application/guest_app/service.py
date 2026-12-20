"""What the guests' bot does with an update: pure decisions, no HTTP.

The service reads and changes accounts and returns the replies to send. The webhook commits
first and sends after, so a guest is never told "linked" about a number that was not saved.

The chat is kept to one message of the bot, the card, which changes: a button edits it in place, a
command or a word sends a fresh one at the bottom and deletes the old. The way to the card (the
greeting, /start, the guest's contact with their number) is deleted once the card is there.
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
from app.domain.guest_app.repositories import AccountClash, ChatMemory, GuestAccountRepository
from app.domain.phone import phone_e164
from app.domain.promo.repositories import PromoCodeRepository

logger = logging.getLogger(__name__)

NEWS_YES = "news:yes"
NEWS_NO = "news:no"

# What a sent message is, for the chat memory.
CARD = "card"
GREETING = "greeting"
# Sent only to take the «Отправить номер» keyboard away (only a message can), deleted at the end.
FLEETING = "fleeting"

# Two updates about the same number at once: the second one loses a unique constraint and
# looks again. A few rounds are plenty; the only other clash is a referral code by chance.
_ATTEMPTS = 5

_E164 = re.compile(r"^\+\d{10,15}$")


@dataclass(frozen=True)
class Reply:
    """One call to Telegram: send, edit, delete, or answer a button tap."""

    chat_id: str = ""
    text: str = ""
    markup: dict | None = None
    # Set: answer this button tap; `text` is the toast.
    callback_query_id: str | None = None
    # Set: edit this message of the chat instead of sending a new one.
    message_id: int | None = None
    # Set: delete these messages of the chat; nothing is sent.
    delete: tuple[int, ...] = ()
    # A sent message's role: CARD, GREETING or FLEETING.
    role: str | None = None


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
        memory: ChatMemory,
        *,
        codes: PromoCodeRepository,
        app_url: str,
        now: Callable[[], datetime] = datetime.utcnow,
    ) -> None:
        self._accounts = accounts
        # Asked only whether a Day code has a new personal code's name.
        self._codes = codes
        self._stays = stays
        self._messages = messages
        self._memory = memory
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
        incoming = message.get("message_id") if isinstance(message.get("message_id"), int) else None

        account = await self._accounts.get_by_telegram_id(telegram_id)
        lang = pick_language(account.language if account else None, sender.get("language_code"))
        if account:
            account.last_seen_at = self._now()
            await self._accounts.save(account)

        if message.get("contact"):
            return await self._contact(message["contact"], sender, chat_id, lang, incoming)

        command = _command((message.get("text") or "").strip())
        if account is None:
            if command in ("/start", "/stop", "/news"):
                # Kept until the card comes: the way to it is deleted at once.
                if incoming is not None:
                    await self._memory.add_trail(chat_id, incoming)
                return await self._greet(chat_id, lang)
            # The guest's own words stay; the greeting moves below them.
            return await self._greet(chat_id, lang, lead="quiet")
        if command in ("/stop", "/news"):
            account.wants_news = command == "/news"
            await self._accounts.save(account)
        if command in ("/start", "/stop", "/news"):
            return await self._fresh_card(account, chat_id, lang, gone=(incoming,))
        return await self._fresh_card(account, chat_id, lang, lead="quiet")

    async def _contact(
        self, contact: dict, sender: dict, chat_id: str, lang: str, incoming: int | None
    ) -> list[Reply]:
        # Telegram fills user_id only for a contact the user shared with the button; a card
        # forwarded from the phone book has none, and its number is someone else's.
        phone = telegram_phone(contact.get("phone_number"))
        if contact.get("user_id") != sender["id"] or phone is None:
            # The refused contact goes too: it holds someone's number.
            return await self._greet(chat_id, lang, lead="own_number_only", gone=(incoming,))

        account, linked = await self._bind(
            sender["id"], phone, sender.get("first_name") or "", sender.get("language_code")
        )
        lang = pick_language(account.language, None)
        now = self._now().replace(tzinfo=timezone.utc)
        if linked:
            await self._messages.skip_due(phone, now)
            await self._messages.skip_rewards(account.id, now)
            await self._messages.forget_chat(account.id)
        text, markup = await self._card(account, lang)
        trail = await self._memory.trail(chat_id)
        gone = (incoming, *trail, await self._memory.greeting(chat_id), await self._memory.card(chat_id))
        return [
            # Only a sent message takes a reply keyboard away for good (one-time only hides it).
            Reply(chat_id=chat_id, text=TEXTS[lang]["number_saved"], markup={"remove_keyboard": True}, role=FLEETING),
            Reply(chat_id=chat_id, text=text, markup=markup, role=CARD),
            *self._delete(chat_id, gone),
        ]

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
            # A friend's code is found after a Day code: one of the same name would never be reached.
            code = new_referral_code()
            while await self._codes.day_name_taken(code):
                code = new_referral_code()
            account = GuestAccount(
                phone=phone,
                referral_code=code,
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
        telegram_id = (query.get("from") or {}).get("id")
        account = await self._accounts.get_by_telegram_id(telegram_id) if isinstance(telegram_id, int) else None
        data = query.get("data")
        if account is None or data not in (NEWS_YES, NEWS_NO):
            return [Reply(callback_query_id=str(query.get("id")))]

        account.wants_news = data == NEWS_YES
        await self._accounts.save(account)
        lang = pick_language(account.language, None)
        toast = TEXTS[lang]["toast_on" if account.wants_news else "toast_off"]
        replies = [Reply(callback_query_id=str(query.get("id")), text=toast)]
        message = query.get("message") or {}
        if isinstance(message.get("message_id"), int):
            # The card changes in place; a second tap of the same answer changes nothing.
            chat_id = str((message.get("chat") or {}).get("id") or telegram_id)
            text, markup = await self._card(account, lang)
            replies.append(Reply(chat_id=chat_id, text=text, markup=markup, message_id=message["message_id"]))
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

    async def _greet(
        self, chat_id: str, lang: str, *, lead: str | None = None, gone: tuple[int | None, ...] = ()
    ) -> list[Reply]:
        """The greeting with the «Отправить номер» keyboard, at the bottom; the old greeting goes.
        A greeting cannot be edited: Telegram edits only messages without a reply keyboard."""
        words = TEXTS[lang]
        text = f"{words[lead]}\n\n{words['welcome_action']}" if lead else words["welcome"]
        old = await self._memory.greeting(chat_id)
        return [
            Reply(chat_id=chat_id, text=text, markup=self._contact_keyboard(lang), role=GREETING),
            *self._delete(chat_id, (*gone, old)),
        ]

    async def _fresh_card(
        self, account: GuestAccount, chat_id: str, lang: str, *, lead: str | None = None, gone: tuple = ()
    ) -> list[Reply]:
        """A fresh card at the bottom, where the guest is looking; the old one goes after it."""
        text, markup = await self._card(account, lang, lead)
        old = await self._memory.card(chat_id)
        return [Reply(chat_id=chat_id, text=text, markup=markup, role=CARD), *self._delete(chat_id, (*gone, old))]

    async def _card(self, account: GuestAccount, lang: str, lead: str | None = None) -> tuple[str, dict]:
        words = TEXTS[lang]
        # The cabinet's own count, so the two never disagree: going on now and ahead.
        stays = await self._stays.execute(account.phone, self._now().replace(tzinfo=timezone.utc))
        count = len(stays.current) + len(stays.upcoming)
        lines = [words["card_count"].format(count=count) if count else words["card_none"]]
        cabinet = [{"text": words["open_cabinet"], "web_app": {"url": self._app_url}}]
        if account.wants_news is None:
            lines.append(words["news_question"])
            answers = [
                {"text": words["yes"], "callback_data": NEWS_YES},
                {"text": words["no"], "callback_data": NEWS_NO},
            ]
            rows = [answers, cabinet]
        else:
            lines.append(words["news_state_on" if account.wants_news else "news_state_off"])
            switch = (
                {"text": words["command_stop"], "callback_data": NEWS_NO}
                if account.wants_news
                else {"text": words["command_news"], "callback_data": NEWS_YES}
            )
            rows = [cabinet, [switch]]
        text = f"<b>{words['card_title']}</b>\n\n" + "\n".join(lines)
        if lead:
            text = f"{words[lead]}\n\n{text}"
        return text, {"inline_keyboard": rows}

    @staticmethod
    def _delete(chat_id: str, ids: tuple[int | None, ...]) -> list[Reply]:
        ids = tuple(dict.fromkeys(i for i in ids if i is not None))
        return [Reply(chat_id=chat_id, delete=ids)] if ids else []

    def _contact_keyboard(self, lang: str) -> dict:
        return {
            "keyboard": [[{"text": TEXTS[lang]["share_number"], "request_contact": True}]],
            "resize_keyboard": True,
            "one_time_keyboard": True,
        }
