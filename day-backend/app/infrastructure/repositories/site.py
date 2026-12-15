from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import RentalMode
from app.domain.property.entities import Property
from app.domain.property.value_objects import PropertyStatus
from app.domain.site.entities import CompanySite
from app.domain.site.repositories import CatalogRepository, CompanySiteRepository, SlugTakenError
from app.infrastructure.models.property import PricingConfigModel, PropertyModel
from app.infrastructure.models.site import CompanySiteModel
from app.infrastructure.repositories.property import _model_to_property

_FIELDS = ("slug", "title", "tagline", "about", "logo_url", "cover_url", "accent_color", "whatsapp", "instagram",
           "in_catalog")


def _to_site(m: CompanySiteModel) -> CompanySite:
    return CompanySite(company_id=m.company_id, updated_at=m.updated_at, **{f: getattr(m, f) for f in _FIELDS})


class SqlCompanySiteRepository(CompanySiteRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get(self, company_id: uuid.UUID) -> CompanySite | None:
        model = await self._session.get(CompanySiteModel, company_id)
        return _to_site(model) if model else None

    async def get_by_slug(self, slug: str) -> CompanySite | None:
        model = await self._session.scalar(select(CompanySiteModel).where(CompanySiteModel.slug == slug))
        return _to_site(model) if model else None

    async def save(self, site: CompanySite) -> CompanySite:
        model = await self._session.get(CompanySiteModel, site.company_id)
        if model is None:
            model = CompanySiteModel(company_id=site.company_id)
            self._session.add(model)
        for f in _FIELDS:
            setattr(model, f, getattr(site, f))
        model.updated_at = datetime.utcnow()
        try:
            # A savepoint: the unique slug is checked here, two owners racing for one included.
            async with self._session.begin_nested():
                await self._session.flush()
        except IntegrityError as e:
            raise SlugTakenError(site.slug) from e
        return _to_site(model)


def _in_catalog(stmt):
    """What makes a flat one of the catalogue: its company's yes first, then a flat a guest
    can find and book by the night there: on sale, with a city and a price of a night."""
    return (
        stmt.join(CompanySiteModel, CompanySiteModel.company_id == PropertyModel.company_id)
        .join(PricingConfigModel, PricingConfigModel.property_id == PropertyModel.id)
        .where(
            CompanySiteModel.in_catalog.is_(True),
            PropertyModel.status == PropertyStatus.ACTIVE.value,
            PropertyModel.rental_mode != RentalMode.HOURLY.value,
            PropertyModel.city.is_not(None),
            PricingConfigModel.base_price > 0,
        )
    )


class SqlCatalogRepository(CatalogRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def cities(self) -> list[tuple[str, int]]:
        stmt = _in_catalog(select(PropertyModel.city, func.count()).select_from(PropertyModel))
        return [(city, flats) for city, flats in await self._session.execute(stmt.group_by(PropertyModel.city))]

    async def flats(self, spellings: tuple[str, ...] | None, *, limit: int) -> list[tuple[Property, CompanySite]]:
        stmt = _in_catalog(select(PropertyModel, CompanySiteModel).select_from(PropertyModel))
        if spellings is not None:
            stmt = stmt.where(PropertyModel.city.in_(spellings))
        stmt = stmt.order_by(PricingConfigModel.base_price, PropertyModel.id).limit(limit)
        return [(_model_to_property(flat), _to_site(site)) for flat, site in await self._session.execute(stmt)]
