"""The notice of a new Day promo code, to the owners of the companies in the catalogue."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.messaging.entities import OutboundNotification
from app.domain.messaging.value_objects import Channel, NotificationEvent
from app.domain.promo.entities import PromoCode
from app.infrastructure.repositories.messaging import SqlChannelIdentityRepository, SqlOutboundNotificationRepository


async def notify_day_code_made(session: AsyncSession, promo: PromoCode) -> int:
    """Queue one notice for each chat of each such owner (a chat is one row, so never two for one chat).
    A chat with no user behind it is not in the list: a message about agreeing to pay reaches an owner only."""
    payload = {
        "code": promo.code,
        "discount_percent": str(promo.discount_percent) if promo.discount_percent is not None else None,
        "discount_fixed": str(promo.discount_fixed) if promo.discount_fixed is not None else None,
        "book_until": promo.book_until.isoformat() if promo.book_until else None,
        "stay_from": promo.stay_from.isoformat() if promo.stay_from else None,
        "stay_until": promo.stay_until.isoformat() if promo.stay_until else None,
        "min_nights": promo.min_nights,
        "max_uses": promo.max_uses,
        "once_per_guest": promo.once_per_guest,
        "calendar_nights": promo.calendar_nights,
    }
    outbox = SqlOutboundNotificationRepository(session)
    chats = await SqlChannelIdentityRepository(session).list_catalog_owner_chats(Channel.TELEGRAM)
    for chat in chats:
        await outbox.save(OutboundNotification(
            company_id=chat.company_id, channel=chat.channel, target=chat.external_id,
            event=NotificationEvent.DAY_PROMO_CREATED, payload=payload,
        ))
    return len(chats)
