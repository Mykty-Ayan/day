"""Recent WhatsApp chats: the CRM reports them, the Mini App offers them as guests."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.leads.recent_chats import RecentChatsService
from app.domain.auth.permissions import Permission
from app.domain.booking.value_objects import BookingStatus
from app.infrastructure.database import get_session
from app.infrastructure.repositories.booking import SqlBookingRepository, SqlGuestRepository
from app.infrastructure.repositories.leads import SqlRecentChatRepository
from app.presentation.api.deps import get_company_id, require
from app.presentation.schemas.leads import RecentChatResponse, RecentChatUpsert

recent_chat_router = APIRouter(prefix="/recent-chats", tags=["recent-chats"])


@recent_chat_router.put(
    "/{phone}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require(Permission.CHATS_WRITE))],
)
async def report_chat(
    phone: str,
    body: RecentChatUpsert,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """Keep the guest's last message. An older report than the one kept changes nothing."""
    if body.last_message_at.tzinfo is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "last_message_at needs a time zone")
    try:
        await RecentChatsService(SqlRecentChatRepository(session)).record(
            company_id,
            phone,
            last_message_at=body.last_message_at,
            now=datetime.now(UTC),
            name=body.name,
            last_message=body.last_message,
            source=body.source,
        )
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e))
    await session.commit()


@recent_chat_router.get(
    "", response_model=list[RecentChatResponse], dependencies=[Depends(require(Permission.BOOKINGS_READ))]
)
async def list_recent_chats(
    limit: int = Query(default=20, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """The last 30 days, freshest first, each with the guest already kept under that number."""
    chats = await RecentChatsService(SqlRecentChatRepository(session)).recent(
        company_id, now=datetime.now(UTC), limit=limit
    )
    guests, bookings = SqlGuestRepository(session), SqlBookingRepository(session)
    items = []
    # One lookup per chat: at most 50 rows on a phone screen.
    for chat in chats:
        item = RecentChatResponse.model_validate(chat, from_attributes=True)
        found = await guests.list_by_phone(company_id, chat.phone)
        if found:
            item.guest_id = found[0].id
            for guest in found:
                stays = await bookings.list_by_guest(company_id, guest.id)
                item.bookings_count += sum(1 for b in stays if b.status != BookingStatus.CANCELLED)
        items.append(item)
    return items
