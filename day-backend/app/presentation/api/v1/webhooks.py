"""Inbound webhooks for the Telegram and WhatsApp bots.

These are the only unauthenticated endpoints in the product, so each one proves
the caller is the provider before doing anything:

* Telegram echoes a secret we set at `setWebhook` in a header.
* whapi sends no signature, so the secret is a path segment — the URL itself is
  the credential and must be treated as one.

Both always answer 200. A provider that receives an error retries the same
update for hours; a message we could not handle is logged, not replayed.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.guest_app.service import CARD, FLEETING, GREETING, Reply
from app.application.messaging.guest_bot import GuestBotService
from app.application.messaging.host_bot import HostBotService
from app.application.messaging.notifications import NotificationService
from app.config import settings
from app.domain.assistant.gateway import ChatMessage
from app.domain.assistant.value_objects import AssistantUnavailable
from app.domain.messaging.entities import ChannelIdentity, Conversation, Message
from app.domain.messaging.services import AppButton
from app.domain.messaging.value_objects import (
    Channel,
    MessageDirection,
    MessageStatus,
    NotificationEvent,
)
from app.infrastructure.assistant.openrouter import OpenRouterTranscriber
from app.infrastructure.channex.factory import build_booking_event_service
from app.infrastructure.database import get_session
from app.infrastructure.messaging.factory import (
    build_guest_app,
    build_guest_bot,
    build_host_bot,
    build_notification_service,
    get_guest_chat_memory,
    get_guest_provider,
    get_provider,
)
from app.infrastructure.messaging.providers import ProviderBlocked, ProviderRetryAfter
from app.infrastructure.redis_client import get_redis
from app.infrastructure.repositories.messaging import (
    SqlChannelIdentityRepository,
    SqlConversationRepository,
    SqlMessageRepository,
)
from app.presentation.api.v1.channels import CHANNEL_BINDING_PREFIX

logger = logging.getLogger(__name__)

webhook_router = APIRouter(prefix="/webhooks", tags=["webhooks"])

def _ok() -> dict:
    return {"ok": True}


async def _conversation_for(
    session: AsyncSession,
    identity_id: uuid.UUID,
    company_id: uuid.UUID,
    channel: Channel,
) -> Conversation:
    return await SqlConversationRepository(session).get_or_create(identity_id, company_id, channel)


async def _record(
    session: AsyncSession,
    conversation_id: uuid.UUID,
    direction: MessageDirection,
    body: str,
    provider_message_id: str | None,
    status_value: MessageStatus,
    payload: dict | None = None,
) -> None:
    await SqlMessageRepository(session).save(
        Message(
            conversation_id=conversation_id,
            direction=direction,
            body=body,
            provider_message_id=provider_message_id,
            status=status_value,
            payload=payload or {},
        )
    )


# Long enough for a sentence someone dictates while walking; short enough that a
# forwarded podcast cannot bill us for transcribing it.
_MAX_VOICE_BYTES = 2 * 1024 * 1024
_MAX_VOICE_SECONDS = 120

_VOICE_FAILED = "Не разобрал голосовое. Напишите текстом или откройте «Панель»."
_NOT_LINKED_VOICE = "Этот чат не привязан к компании. Отправьте /start и код из приложения."


async def _reply(chat_id: str, text: str, buttons: list[AppButton] | None = None) -> None:
    """Say something back without letting a failed send retry the update."""
    try:
        await get_provider(Channel.TELEGRAM).send_text(chat_id, text, buttons=buttons or None)
    except Exception as exc:
        logger.warning("Telegram reply to %s failed: %s", chat_id, exc)


# Enough for a follow-up to make sense; short enough that a long-running chat
# does not quietly grow every prompt.
_HISTORY_TURNS = 6


async def _recent_turns(session: AsyncSession, conversation_id: uuid.UUID) -> list[ChatMessage]:
    """The last few things said, oldest first, as the assistant expects them."""
    stored = await SqlMessageRepository(session).list_by_conversation(
        conversation_id, limit=_HISTORY_TURNS
    )
    turns: list[ChatMessage] = []
    for message in reversed(stored):
        body = (message.body or "").strip()
        if not body:
            continue
        role = "user" if message.direction is MessageDirection.INBOUND else "assistant"
        turns.append(ChatMessage(role=role, content=body))
    return turns


async def _transcribe_voice(voice: dict) -> str:
    """Best-effort transcription. An empty string means "say so and move on"."""
    duration = voice.get("duration")
    if isinstance(duration, int) and duration > _MAX_VOICE_SECONDS:
        logger.info("Voice note of %ss is over the limit", duration)
        return ""

    file_id = voice.get("file_id")
    if not isinstance(file_id, str) or not file_id:
        return ""

    provider = get_provider(Channel.TELEGRAM)
    download = getattr(provider, "download_file", None)
    if download is None:
        return ""

    try:
        audio = await download(file_id, _MAX_VOICE_BYTES)
        return await OpenRouterTranscriber().transcribe(audio, voice.get("mime_type") or "audio/ogg")
    except AssistantUnavailable as exc:
        logger.info("Transcription unavailable: %s", exc)
        return ""
    except Exception:
        logger.exception("Could not transcribe a voice note")
        return ""


def _secret_matches(given: str | None, expected: str) -> bool:
    """Constant-time: a plain != returns sooner the earlier the first wrong byte,
    which lets a prober learn the secret one byte at a time."""
    return given is not None and hmac.compare_digest(given.encode(), expected.encode())


@webhook_router.post("/telegram", include_in_schema=False)
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
):
    if not settings.TELEGRAM_WEBHOOK_SECRET:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Bot is not configured")
    if not _secret_matches(x_telegram_bot_api_secret_token, settings.TELEGRAM_WEBHOOK_SECRET):
        # Not the provider. Say nothing useful.
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    update = await request.json()
    message = update.get("message") or {}
    chat = message.get("chat") or {}
    text = (message.get("text") or "").strip()
    chat_id = str(chat.get("id") or "")
    voice = message.get("voice") or message.get("audio") or {}

    if not chat_id or not (text or voice):
        # Photos, stickers, edits and joins are not commands.
        return _ok()

    provider_message_id = f"tg:{chat_id}:{message.get('message_id')}"
    if await SqlMessageRepository(session).exists_provider_message(provider_message_id):
        return _ok()

    display_name = " ".join(
        part for part in [chat.get("first_name"), chat.get("last_name")] if part
    ) or chat.get("username", "")

    identities = SqlChannelIdentityRepository(session)
    identity = await identities.get_by_external_id(Channel.TELEGRAM, chat_id)

    # The conversation has to exist before the bot answers, because the answer
    # depends on what was said a moment ago: "а на послезавтра?" means nothing
    # on its own.
    conversation = None
    history: list[ChatMessage] = []
    if identity is not None and identity.is_active:
        conversation = await _conversation_for(
            session, identity.id, identity.company_id, Channel.TELEGRAM
        )
        history = await _recent_turns(session, conversation.id)

    # An operator on the move dictates rather than types. Once transcribed the
    # voice note is an ordinary message and takes exactly the same path.
    #
    # Transcription happens only for a chat that is already linked: anyone can
    # find the bot, and an unlinked stranger's voice notes would otherwise bill
    # a model call each before we ever look at who they are.
    if not text and voice:
        if identity is None or not identity.is_active:
            await _reply(chat_id, _NOT_LINKED_VOICE)
            return _ok()
        text = await _transcribe_voice(voice)
        if not text:
            await _reply(chat_id, _VOICE_FAILED)
            return _ok()

    bot: HostBotService = build_host_bot(session)
    reply = await bot.handle(identity, chat_id, text, display_name, history=history)

    # The identity may have just been created by /start.
    identity = identity or await identities.get_by_external_id(Channel.TELEGRAM, chat_id)
    if identity is not None:
        if conversation is None:
            conversation = await _conversation_for(
                session, identity.id, identity.company_id, Channel.TELEGRAM
            )
        await _record(
            session,
            conversation.id,
            MessageDirection.INBOUND,
            text,
            provider_message_id,
            MessageStatus.RECEIVED,
            {"chat_id": chat_id, "voice": bool(voice)},
        )
        # The bot's own words are half the thread; without them the next
        # question has nothing to refer back to.
        if reply.text:
            await _record(
                session,
                conversation.id,
                MessageDirection.OUTBOUND,
                reply.text,
                None,
                MessageStatus.SENT,
                {"chat_id": chat_id},
            )

    await session.commit()

    if reply.text:
        await _reply(chat_id, reply.text, reply.buttons)

    return _ok()


# Telegram numbers its updates and may redeliver one; a day is longer than it keeps trying.
_GUEST_UPDATE_TTL_SECONDS = 86400


async def _first_delivery(update_id) -> bool:
    """False when this update was already handled. Redis down: handle it, a twin is cheaper
    than a lost phone number (the account code copes with the same number twice)."""
    redis = get_redis()
    if redis is None or not isinstance(update_id, int):
        return True
    try:
        marked = await asyncio.to_thread(
            redis.set, f"guest_bot:update:{update_id}", "1", nx=True, ex=_GUEST_UPDATE_TTL_SECONDS
        )
    except Exception as exc:
        logger.warning("Guest bot could not check update %s in Redis: %s", update_id, exc)
        return True
    return bool(marked)


def _quiet(exc: Exception, chat_id: str) -> None:
    # Warning, not error: an error goes to the owner's alert chat, and a guest who
    # blocks the bot or a Telegram hiccup is no reason to wake anyone.
    if isinstance(exc, ProviderRetryAfter):
        logger.warning("Guest bot: Telegram asks to wait %s s: %s", exc.retry_after, exc)
    elif isinstance(exc, ProviderBlocked):
        logger.warning("Guest bot: chat %s blocked the bot: %s", chat_id, exc)
    else:
        logger.warning("Guest bot reply to %s failed: %s", chat_id, exc)


async def _delete_each(provider, chat_id: str, message_ids) -> None:
    """One by one: a message that cannot go does not keep the others."""
    for message_id in message_ids:
        try:
            await provider.delete_message(chat_id, message_id)
        except Exception as exc:
            _quiet(exc, chat_id)


async def _send_guest_replies(replies: list[Reply]) -> None:
    """In the service's order. A card or a greeting that could not be sent stops the rest: the old
    messages stay, so the guest is never left with nothing. A message sent only to take the reply
    keyboard away goes last, once everything else is done."""
    provider = get_guest_provider()
    memory = get_guest_chat_memory()
    fleeting: list[tuple[str, int]] = []
    for reply in replies:
        if reply.delete:
            await _delete_each(provider, reply.chat_id, reply.delete)
            continue
        try:
            if reply.callback_query_id:
                await provider.answer_callback_query(reply.callback_query_id, reply.text or None)
            elif reply.message_id is not None:
                await provider.edit_message_text(reply.chat_id, reply.message_id, reply.text, reply_markup=reply.markup)
            else:
                sent = await provider.send_message(reply.chat_id, reply.text, reply_markup=reply.markup)
                message_id = int(sent.provider_message_id)
                if reply.role == FLEETING:
                    fleeting.append((reply.chat_id, message_id))
                elif reply.role:
                    await memory.remember(reply.chat_id, reply.role, message_id)
        except Exception as exc:
            _quiet(exc, reply.chat_id)
            if reply.role in (CARD, GREETING):
                return
    for chat_id, message_id in fleeting:
        await _delete_each(provider, chat_id, (message_id,))


@webhook_router.post("/telegram-guest", include_in_schema=False)
async def telegram_guest_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
    session: AsyncSession = Depends(get_session),
):
    """The guests' bot. Own token, own secret; empty token means the bot is off."""
    if not settings.GUEST_BOT_TOKEN or not settings.GUEST_BOT_WEBHOOK_SECRET:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Bot is not configured")
    if not _secret_matches(x_telegram_bot_api_secret_token, settings.GUEST_BOT_WEBHOOK_SECRET):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    try:
        update = await request.json()
        if not await _first_delivery(update.get("update_id")):
            return _ok()
        replies = await build_guest_app(session).handle_update(update)
        await session.commit()
    except Exception:
        # Always 200: Telegram would redeliver the same update for hours.
        logger.warning("Guest bot update failed", exc_info=True)
        await session.rollback()
        return _ok()

    await _send_guest_replies(replies)
    return _ok()


@webhook_router.post("/channex/{secret}", include_in_schema=False)
async def channex_webhook(
    secret: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
):
    """Inbound Channex events. Booking events are applied through the revision
    pipeline (idempotent by revision id); ARI echoes are ignored."""
    if not settings.CHANNEX_WEBHOOK_SECRET:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Channex is not configured")
    if not _secret_matches(secret, settings.CHANNEX_WEBHOOK_SECRET):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    event = await request.json()
    event_name = str(event.get("event") or "")
    if not event_name.startswith("booking"):
        return _ok()

    payload = event.get("payload") or {}
    if not payload:
        return _ok()

    service = build_booking_event_service(session)
    try:
        result = await service.execute(payload)
    except Exception as exc:
        # Partial flushes (booking updates, the event row) must not survive a
        # failed revision; the un-acked revision stays in the feed and the next
        # delivery retries it from scratch. Channex must still get a 200.
        await session.rollback()
        logger.warning("Channex event failed: %s", exc)
        return _ok()

    if result.applied:
        await session.commit()
    return _ok()


@webhook_router.post("/whatsapp/{secret}", include_in_schema=False)
async def whatsapp_webhook(
    secret: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
):
    if not settings.WHAPI_WEBHOOK_SECRET:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Bot is not configured")
    if not _secret_matches(secret, settings.WHAPI_WEBHOOK_SECRET):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")

    payload = await request.json()
    channel_id = str(payload.get("channel_id") or "")
    identities = SqlChannelIdentityRepository(session)

    # One whapi channel belongs to one company; the owner registers its id in
    # the app, which is what lets an inbound message find its tenant.
    binding = await identities.get_by_external_id(
        Channel.WHATSAPP, f"{CHANNEL_BINDING_PREFIX}{channel_id}"
    )
    if binding is None:
        logger.warning("WhatsApp message for unregistered channel %s", channel_id)
        return _ok()

    guest_bot: GuestBotService = build_guest_bot(session)
    notifications: NotificationService = build_notification_service(session)
    conversations = SqlConversationRepository(session)
    messages = SqlMessageRepository(session)

    for raw in payload.get("messages", []):
        if raw.get("from_me") or raw.get("type") != "text":
            continue

        provider_message_id = f"wa:{raw.get('id')}"
        if await messages.exists_provider_message(provider_message_id):
            continue

        chat_id = str(raw.get("chat_id") or raw.get("from") or "")
        phone = str(raw.get("from") or "").split("@")[0]
        text = (raw.get("text") or {}).get("body", "").strip()
        if not chat_id or not text:
            continue

        identity = await identities.get_by_external_id(Channel.WHATSAPP, chat_id)
        if identity is None:
            identity = await identities.save(
                ChannelIdentity(
                    company_id=binding.company_id,
                    channel=Channel.WHATSAPP,
                    external_id=chat_id,
                    display_name=raw.get("from_name", ""),
                )
            )

        conversation = await _conversation_for(
            session, identity.id, identity.company_id, Channel.WHATSAPP
        )
        await _record(
            session,
            conversation.id,
            MessageDirection.INBOUND,
            text,
            provider_message_id,
            MessageStatus.RECEIVED,
            {"chat_id": chat_id, "phone": phone},
        )

        reply = await guest_bot.handle(
            conversation, text, phone, display_name=raw.get("from_name", "")
        )
        await conversations.update(conversation)

        if reply.handoff:
            await notifications.notify_company(
                identity.company_id,
                NotificationEvent.GUEST_HANDOFF,
                {"phone": phone, "guest_name": raw.get("from_name", ""), "text": text},
            )
        if reply.booking_id is not None:
            await notifications.notify_company(
                identity.company_id,
                NotificationEvent.BOOKING_CREATED,
                {
                    "guest_name": raw.get("from_name", "") or phone,
                    "source": "WhatsApp",
                    "booking_id": str(reply.booking_id),
                },
            )

        await session.commit()

        if reply.text:
            provider = get_provider(Channel.WHATSAPP)
            try:
                sent = await provider.send_text(chat_id, reply.text)
                await _record(
                    session,
                    conversation.id,
                    MessageDirection.OUTBOUND,
                    reply.text,
                    f"wa:{sent.provider_message_id}",
                    MessageStatus.SENT,
                )
            except Exception as exc:
                logger.warning("WhatsApp reply to %s failed: %s", chat_id, exc)
                await _record(
                    session,
                    conversation.id,
                    MessageDirection.OUTBOUND,
                    reply.text,
                    None,
                    MessageStatus.FAILED,
                )
            await session.commit()

    return _ok()
