"""The guests who wrote to the company's WhatsApp lately, sent by the CRM.

The CRM reports each guest's message as it comes; the Mini App lists them when
a booking or a link needs a guest's number. Reports may arrive twice or out of
order, so an older or equal message never replaces a newer one.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta

from app.domain.leads.entities import RECENT_CHAT_DAYS, RECENT_CHAT_TEXT, RecentChat
from app.domain.leads.repositories import RecentChatRepository


def chat_phone(raw: str) -> str:
    """E.164 with its "+", or empty when it is no phone number.

    A Kazakh number may come as "8 701…", "701…" or "+7 701…"; any other keeps
    its own country code. E.164 holds 10 to 15 digits.
    """
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 11 and digits.startswith("8") and not raw.strip().startswith("+"):
        digits = "7" + digits[1:]
    elif len(digits) == 10 and digits.startswith("7") and not raw.strip().startswith("+"):
        digits = "7" + digits
    return f"+{digits}" if 10 <= len(digits) <= 15 else ""


class RecentChatsService:
    def __init__(self, chats: RecentChatRepository) -> None:
        self._chats = chats

    async def record(
        self,
        company_id: uuid.UUID,
        phone: str,
        *,
        last_message_at: datetime,
        now: datetime,
        name: str | None = None,
        last_message: str | None = None,
        source: str = "whatsapp",
    ) -> RecentChat:
        number = chat_phone(phone)
        if not number:
            raise ValueError("A phone holds 10 to 15 digits")
        # A clock ahead of ours would keep the chat on top for a month.
        at = min(last_message_at, now)
        existing = await self._chats.get(company_id, number)
        if existing is not None and existing.last_message_at >= at:
            return existing
        text = (last_message or "").strip()[:RECENT_CHAT_TEXT] or None
        saved = await self._chats.save(
            RecentChat(
                id=existing.id if existing else uuid.uuid4(),
                company_id=company_id,
                phone=number,
                name=(name or "").strip() or (existing.name if existing else None),
                last_message=text,
                last_message_at=at,
                source=source,
            )
        )
        await self._chats.delete_before(company_id, now - timedelta(days=RECENT_CHAT_DAYS))
        return saved

    async def recent(self, company_id: uuid.UUID, *, now: datetime, limit: int = 20) -> list[RecentChat]:
        return await self._chats.list_since(company_id, now - timedelta(days=RECENT_CHAT_DAYS), limit)
