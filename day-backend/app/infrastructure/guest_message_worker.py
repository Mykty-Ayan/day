"""Background rounds of the guests' bot: plan the booking messages that fell due, then send.

Runs inside every API process on a timer. Planning inserts with a unique key, so two
instances plan a message once; sending claims one row at a time with SKIP LOCKED and marks it
in the transaction that claimed it, so two instances never send one row twice. The rows of an
announcement are made by its send; this worker only delivers them, after every due booking row.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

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
        await service.plan(moment())
        # A restart may have come after the last row and before the mark.
        await service.finish_announcements()
        await session.commit()

    while stop is None or not stop.is_set():
        async with maker() as session:
            service = build_guest_messages(session)
            current = moment()
            # Booking rows come first every time, also in the middle of a mailing.
            outgoing = await service.next_to_send(current)
            if outgoing is None:
                break
            if not outgoing.text:
                await session.commit()  # closed without sending: deleted (no longer due) or skipped
                continue
            message = outgoing.message
            # The row stays locked while Telegram answers and is marked in the same transaction.
            # If the process dies after Telegram took the message and before the commit, the lock
            # goes with the connection and the row is still pending: the next round sends it
            # again. That is the side chosen: at most one extra message, never silence about a
            # paid stay (marking it sent first would lose the message on the same crash).
            try:
                await pacer.wait()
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
                await service.sent(message, current)
            await session.commit()

    async with maker() as session:
        await build_guest_messages(session).finish_announcements()
        await session.commit()
    return None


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
