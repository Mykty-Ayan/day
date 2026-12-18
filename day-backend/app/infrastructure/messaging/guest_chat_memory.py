"""The guests' bot's chat memory in Redis: which of its messages a chat still holds."""

from __future__ import annotations

import asyncio
import logging

from app.application.guest_app.service import CARD
from app.domain.guest_app.repositories import ChatMemory
from app.infrastructure.redis_client import get_redis

logger = logging.getLogger(__name__)

# Telegram lets a bot delete a message for 48 hours; an id kept longer could only fail.
TTL_SECONDS = 48 * 3600


def _key(chat_id: str, slot: str) -> str:
    return f"guest_bot:chat:{chat_id}:{slot}"


class RedisChatMemory(ChatMemory):
    """Redis down or the key gone: nothing is remembered and nothing fails."""

    async def _run(self, work):
        redis = get_redis()
        if redis is None:
            return None
        try:
            return await asyncio.to_thread(work, redis)
        except Exception as exc:
            logger.warning("Guest bot chat memory is unavailable: %s", type(exc).__name__)
            return None

    async def _id(self, chat_id: str, slot: str) -> int | None:
        value = await self._run(lambda r: r.get(_key(chat_id, slot)))
        return int(value) if value else None

    async def card(self, chat_id: str) -> int | None:
        return await self._id(chat_id, "card")

    async def greeting(self, chat_id: str) -> int | None:
        return await self._id(chat_id, "greeting")

    async def trail(self, chat_id: str) -> list[int]:
        values = await self._run(lambda r: r.lrange(_key(chat_id, "trail"), 0, -1))
        return [int(v) for v in values or []]

    async def add_trail(self, chat_id: str, message_id: int) -> None:
        def work(redis) -> None:
            redis.rpush(_key(chat_id, "trail"), message_id)
            redis.expire(_key(chat_id, "trail"), TTL_SECONDS)

        await self._run(work)

    async def remember(self, chat_id: str, role: str, message_id: int) -> None:
        def work(redis) -> None:
            redis.set(_key(chat_id, role), message_id, ex=TTL_SECONDS)
            if role == CARD:
                redis.delete(_key(chat_id, "greeting"), _key(chat_id, "trail"))

        await self._run(work)
