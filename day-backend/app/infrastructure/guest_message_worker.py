"""Background rounds of the guests' bot: plan the booking messages that fell due, then send.

Runs inside every API process on a timer. Planning inserts with a unique key, so two
instances plan a message once; sending claims one row at a time with SKIP LOCKED and marks it
in the transaction that claimed it, so two instances never send one row twice.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.infrastructure.database import async_session
from app.infrastructure.messaging.factory import build_guest_messages, get_guest_provider
from app.infrastructure.messaging.providers import (
    ProviderBlocked,
    ProviderError,
    ProviderRetryAfter,
    TelegramProvider,
)

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 30
# Far below Telegram's 30 messages a second; the next round takes the rest.
SENDS_PER_ROUND = 25


async def run_once(
    maker: async_sessionmaker[AsyncSession] = async_session,
    provider: TelegramProvider | None = None,
    now: datetime | None = None,
) -> int | None:
    """One round. Returns the seconds Telegram asked to wait (429), else None."""
    provider = provider or get_guest_provider()
    if not provider.is_configured:
        # The bot is off: nothing is planned either, or switching it on would send a backlog.
        return None
    now = now or datetime.now(timezone.utc)

    async with maker() as session:
        await build_guest_messages(session).plan(now)
        await session.commit()

    for _ in range(SENDS_PER_ROUND):
        async with maker() as session:
            service = build_guest_messages(session)
            outgoing = await service.next_to_send(now)
            if outgoing is None:
                return None
            if not outgoing.text:
                await session.commit()  # deleted: no longer due
                continue
            message = outgoing.message
            # The row stays locked while Telegram answers and is marked in the same transaction.
            # If the process dies after Telegram took the message and before the commit, the lock
            # goes with the connection and the row is still pending: the next round sends it
            # again. That is the side chosen: at most one extra message, never silence about a
            # paid stay (marking it sent first would lose the message on the same crash).
            try:
                await provider.send_message(outgoing.chat_id, outgoing.text, reply_markup=outgoing.markup)
            except ProviderBlocked:
                logger.warning("Guest message %s: the guest blocked the bot", message.id)
                await service.blocked(message, now)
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
                await service.failed(message, error, now)
            else:
                await service.sent(message, now)
            await session.commit()
    return None


async def guest_message_worker(stop: asyncio.Event) -> None:
    logger.info("Guest message worker started")
    while not stop.is_set():
        wait = POLL_INTERVAL_SECONDS
        try:
            retry_after = await run_once()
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
