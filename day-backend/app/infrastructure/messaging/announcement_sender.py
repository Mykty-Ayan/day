"""Sending one announcement message: text alone, or a photo with the text as its caption."""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from app.application.guest_app.announcements import Refused, TelegramGone
from app.application.guest_app.messages import PhotoRef
from app.infrastructure.messaging.providers import ProviderBadFile, ProviderBlocked, ProviderError, TelegramProvider


async def deliver(
    provider: TelegramProvider,
    chat_id: str,
    text: str,
    markup: dict | None,
    photo: PhotoRef | None,
    *,
    read_photo: Callable[[str], Awaitable[bytes]],
    remember: Callable[[PhotoRef, str | None], Awaitable[None]],
) -> None:
    """The photo goes up as a file once; Telegram's name for it is kept (`remember`) and every later
    message is sent by that name. A name Telegram does not accept is forgotten and the file is
    uploaded again, once."""
    if photo is None:
        await provider.send_message(chat_id, text, reply_markup=markup)
        return
    if photo.file_id:
        try:
            await provider.send_photo(chat_id, photo.file_id, text, reply_markup=markup)
            return
        except ProviderBadFile:
            await remember(photo, None)
    file_id = await provider.send_photo(chat_id, await read_photo(photo.key), text, reply_markup=markup)
    await remember(photo, file_id)


async def deliver_test(
    provider: TelegramProvider,
    chat_id: str,
    text: str,
    markup: dict | None,
    photo: PhotoRef | None,
    *,
    read_photo: Callable[[str], Awaitable[bytes]],
    remember: Callable[[PhotoRef, str | None], Awaitable[None]],
) -> None:
    """The same, to a staff member: what they can fix is told apart from what they cannot."""
    try:
        await deliver(provider, chat_id, text, markup, photo, read_photo=read_photo, remember=remember)
    except ProviderBlocked:
        # 403: the person never pressed «Start» in the guests' bot, or stopped it.
        raise TelegramGone from None
    except ProviderError as exc:
        if "chat not found" in str(exc).lower():
            raise TelegramGone from None
        raise Refused(502, "telegram_failed") from None
