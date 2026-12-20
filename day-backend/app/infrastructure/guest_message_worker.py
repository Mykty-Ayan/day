"""Background rounds of the guests' bot: plan the booking messages that fell due, then send.

Runs inside every API process on a timer. Planning inserts with a unique key, so two
instances plan a message once; sending claims one row at a time with SKIP LOCKED and marks it
in the transaction that claimed it, so two instances never send one row twice. The rows of an
announcement are made by its send; this worker only delivers them, after every due booking row.

One booking keeps one live message in the chat. A booking's message comes as a new one (an edit makes
no sound), then the booking's older message is deleted, or shortened when Telegram no longer lets it go.
New first and old after: a failure leaves one message too many, never none.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.application.guest_app.messages import Outgoing
from app.infrastructure.database import async_session
from app.infrastructure.messaging import announcement_sender
from app.infrastructure.messaging.factory import build_guest_messages, get_guest_provider
from app.infrastructure.messaging.providers import (
    ProviderBlocked,
    ProviderError,
    ProviderRetryAfter,
    TelegramProvider,
)
from app.infrastructure.storage.s3 import read_announcement_photo

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 30
# Telegram allows 30 messages a second to different chats; 25 leaves room for the staff bot's own
# traffic from the same address. Booking messages and announcements share this one pace.
SENDS_PER_SECOND = 25


class Pacer:
    """Lets `rate` sends through a second. The clock and the sleep are parameters, so a test runs it without waiting."""

    def __init__(self, rate: int = SENDS_PER_SECOND, clock=time.monotonic, sleep=asyncio.sleep) -> None:
        self._gap = 1 / rate
        self._clock = clock
        self._sleep = sleep
        self._next = 0.0

    async def wait(self) -> None:
        now = self._clock()
        if now < self._next:
            await self._sleep(self._next - now)
            now = self._next
        self._next = now + self._gap


async def run_once(
    maker: async_sessionmaker[AsyncSession] = async_session,
    provider: TelegramProvider | None = None,
    now: datetime | None = None,
    *,
    stop: asyncio.Event | None = None,
    pacer: Pacer | None = None,
    read_photo=read_announcement_photo,
) -> int | None:
    """One round: it goes on while there is a row to send, so a mailing of a thousand takes about
    forty seconds in one round, not forty rounds. Returns the seconds Telegram asked to wait (429),
    else None. A stop request is honoured between two messages."""
    provider = provider or get_guest_provider()
    if not provider.is_configured:
        # The bot is off: nothing is planned either, or switching it on would send a backlog.
        return None
    pacer = pacer or Pacer()
    # `now` is fixed only by a test; a long round must see time pass.
    def moment() -> datetime:
        return now or datetime.now(timezone.utc)

    async with maker() as session:
        service = build_guest_messages(session)
        try:
            await service.plan(moment())
        except Exception as exc:
            # The rows queued before still go this round; planning is tried again in the next one.
            logger.error("Guest messages: planning failed: %s", type(exc).__name__)
            await session.rollback()
        try:
            # In a savepoint: a failure here undoes only the rewards' rows, never the booking rows just planned.
            async with session.begin_nested():
                await service.plan_rewards(moment())
        except Exception as exc:
            logger.error("Guest messages: planning the rewards failed: %s", type(exc).__name__)
        # A restart may have come after the last row and before the mark.
        await service.finish_announcements()
        await session.commit()

    while stop is None or not stop.is_set():
        async with maker() as session:
            service = build_guest_messages(session)
            current = moment()
            # Booking rows come first every time, also in the middle of a mailing.
            message = await service.claim(current)
            if message is None:
                break
            try:
                # In a savepoint: a failed read rolls back only what came after the claim, so the row stays
                # locked and its failure is marked in the transaction that claimed it. A full rollback would
                # free the row to another worker before the mark, and the mark would go with it.
                async with session.begin_nested():
                    outgoing = await service.prepare(message, current)
            except Exception as exc:
                # Error, not warning: this is our own code or data, not Telegram. The row backs off like a
                # failed send, so it cannot stand first in the queue and hold every other guest's message.
                logger.error(
                    "Guest message %s (%s) could not be prepared, attempt %s: %s",
                    message.id,
                    message.kind.value,
                    message.attempts + 1,
                    type(exc).__name__,
                )
                await service.failed(message, type(exc).__name__, current)
                await session.commit()
                continue
            if not outgoing.text:
                await session.commit()  # closed without sending: deleted (no longer due) or skipped
                continue
            # The row stays locked while Telegram answers and is marked in the same transaction.
            # If the process dies after Telegram took the message and before the commit, the lock
            # goes with the connection and the row is still pending: the next round sends it
            # again. That is the side chosen: at most one extra message, never silence about a
            # paid stay (marking it sent first would lose the message on the same crash).
            telegram_message_id = None
            try:
                await pacer.wait()
                # A row of the booking queue (a guest's own stay, a friend's reward) keeps its id for the next
                # message to clean; an announcement is never cleaned.
                if outgoing.message.announcement_id is None:
                    sent = await provider.send_message(outgoing.chat_id, outgoing.text, reply_markup=outgoing.markup)
                    telegram_message_id = int(sent.provider_message_id)
                else:
                    await announcement_sender.deliver(
                        provider,
                        outgoing.chat_id,
                        outgoing.text,
                        outgoing.markup,
                        outgoing.photo,
                        read_photo=read_photo,
                        remember=service.remember_photo,
                    )
            except ProviderBlocked:
                logger.warning("Guest message %s: the guest blocked the bot", message.id)
                await service.blocked(message, current)
            except ProviderRetryAfter as exc:
                # Telegram throttles the whole bot: stop the round, leave the row as it was.
                logger.warning("Guest messages: Telegram asks to wait %s s", exc.retry_after)
                await session.rollback()
                return exc.retry_after
            except Exception as exc:
                # Warning, not error: an error pages the owner. Never the text or the number.
                logger.warning(
                    "Guest message %s (%s) failed, attempt %s: %s",
                    message.id,
                    message.kind.value,
                    message.attempts + 1,
                    type(exc).__name__,
                )
                # Only our own provider errors keep their words: anything else may carry the bot's URL.
                error = str(exc) if isinstance(exc, ProviderError) else type(exc).__name__
                await service.failed(message, error, current)
            else:
                await service.sent(message, current, telegram_message_id)
            await session.commit()
            if telegram_message_id is not None:
                await _clean_older(maker, provider, pacer, outgoing, current)

    async with maker() as session:
        await build_guest_messages(session).finish_announcements()
        await session.commit()
    return None


async def _clean_older(maker, provider: TelegramProvider, pacer: Pacer, sent: Outgoing, now: datetime) -> None:
    """After the new message is sent and marked. Whatever fails here is logged at info and left: the old
    message stays one too many, the new one is never sent again and the round goes on."""
    try:
        async with maker() as session:
            service = build_guest_messages(session)
            for older in await service.older(sent, now):
                message_id = older.message.telegram_message_id
                try:
                    await pacer.wait()
                    gone = older.deletable and await provider.delete_message(older.chat_id, message_id)
                    if not gone:
                        await pacer.wait()
                        await provider.edit_message_text(
                            older.chat_id, message_id, older.line, reply_markup={"inline_keyboard": []}
                        )
                except Exception as exc:
                    logger.info("Guest message %s stays in the chat: %s", older.message.id, type(exc).__name__)
                    continue
                await service.cleaned(older.message)
                await session.commit()
    except Exception as exc:
        logger.info("Guest message %s: the older ones were not cleaned: %s", sent.message.id, type(exc).__name__)


async def guest_message_worker(stop: asyncio.Event) -> None:
    logger.info("Guest message worker started")
    while not stop.is_set():
        wait = POLL_INTERVAL_SECONDS
        try:
            retry_after = await run_once(stop=stop)
            if retry_after:
                wait = max(wait, retry_after)
        except asyncio.CancelledError:
            raise
        except Exception:
            # The queue is durable; a lost round costs half a minute.
            logger.exception("Guest message round failed")

        try:
            await asyncio.wait_for(stop.wait(), timeout=wait)
        except asyncio.TimeoutError:
            continue

    logger.info("Guest message worker stopped")
