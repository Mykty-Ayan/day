"""A new secret for the link on the sticker in a flat: the link before it opens nothing any more."""

from __future__ import annotations

import uuid

from app.domain.property.entities import PropertyAuditLog, new_sticker_secret
from app.domain.property.repositories import PropertyAuditLogRepository, PropertyRepository
from app.domain.property.value_objects import AuditAction


class ChangeStickerSecretService:
    def __init__(self, property_repo: PropertyRepository, audit_repo: PropertyAuditLogRepository) -> None:
        self._property_repo = property_repo
        self._audit_repo = audit_repo

    async def execute(
        self, property_id: uuid.UUID, company_id: uuid.UUID, *, changed_by: uuid.UUID | None = None
    ) -> str:
        prop = await self._property_repo.get_by_id(property_id)
        if prop is None or prop.company_id != company_id:
            raise ValueError("Property not found")
        secret = new_sticker_secret()
        await self._property_repo.set_sticker_secret(company_id, property_id, secret)
        await self._audit_repo.save(
            PropertyAuditLog(
                property_id=property_id,
                changed_by=changed_by,
                field_name="sticker_secret",
                old_value="***",
                new_value="***",
                action=AuditAction.UPDATE,
            )
        )
        return secret
