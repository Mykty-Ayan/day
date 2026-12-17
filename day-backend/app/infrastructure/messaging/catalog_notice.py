"""The notices of the catalogue's review: a request to Day's staff, an answer to the company."""

from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.messaging.value_objects import NotificationEvent
from app.infrastructure.messaging.factory import build_notification_service
from app.infrastructure.repositories.auth import SqlCompanyRepository, SqlUserRepository


async def notify_catalog_requested(session: AsyncSession, company_id: uuid.UUID) -> None:
    """Tell each active member of Day's staff, in their own linked chat, that a company waits for a look."""
    company = await SqlCompanyRepository(session).get_by_id(company_id)
    notices = build_notification_service(session)
    for user in await SqlUserRepository(session).list_day_staff():
        await notices.notify_user(
            user.company_id, user.id, NotificationEvent.CATALOG_REQUESTED,
            {"company_name": company.name if company else "—"},
        )


async def notify_catalog_decided(
    session: AsyncSession, company_id: uuid.UUID, *, approved: bool, note: str | None
) -> None:
    """Tell the company's owners what Day decided, with the reason of a refusal."""
    await build_notification_service(session).notify_company(
        company_id, NotificationEvent.CATALOG_DECIDED, {"approved": approved, "note": note}, owners_only=True
    )
