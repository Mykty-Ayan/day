from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import RentalMode
from app.domain.property.entities import Property
from app.domain.property.value_objects import PropertyStatus
from app.domain.site.entities import CompanySite
from app.domain.site.repositories import CatalogRepository, CatalogRequest, CompanySiteRepository, SlugTakenError
from app.infrastructure.models.auth import CompanyModel
from app.infrastructure.models.promo import PromoCodeHostModel
from app.infrastructure.models.property import PricingConfigModel, PropertyModel
from app.infrastructure.models.site import CompanySiteModel
from app.infrastructure.repositories.property import _model_to_property

_FIELDS = ("slug", "title", "tagline", "about", "logo_url", "cover_url", "accent_color", "whatsapp", "instagram",
           "in_catalog")


# Day's answer is not in _FIELDS: that tuple is what a save of the owner's form writes, and a review
# in it would be reset by every save of the site. These are read here and written by the methods below.
_REVIEW = ("catalog_review", "catalog_review_note", "catalog_review_at")


def _to_site(m: CompanySiteModel) -> CompanySite:
    return CompanySite(
        company_id=m.company_id, updated_at=m.updated_at,
        **{f: getattr(m, f) for f in _FIELDS + _REVIEW},
    )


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


    async def apply_tick(self, company_id: uuid.UUID, ticked: bool, *, auto_approve: bool) -> bool:
        # One conditional UPDATE a move: a save racing Day's answer cannot undo it.
        now = datetime.utcnow()
        if ticked:
            state = "approved" if auto_approve else "pending"
            moved = await self._move(company_id, state, ("none", "refused"), now)
            return moved and state == "pending"
        await self._move(company_id, "none", ("pending",), now)
        return False

    async def decide(self, company_id: uuid.UUID, *, approve: bool, note: str | None = None) -> bool:
        if approve:
            return await self._move(company_id, "approved", ("pending", "refused"), datetime.utcnow(), in_catalog=True)
        return await self._move(
            company_id, "refused", ("pending", "approved"), datetime.utcnow(), in_catalog=False, note=note
        )

    async def _move(
        self, company_id: uuid.UUID, state: str, from_states: tuple[str, ...], now: datetime,
        *, in_catalog: bool | None = None, note: str | None = None,
    ) -> bool:
        values = {"catalog_review": state, "catalog_review_note": note, "catalog_review_at": now}
        if in_catalog is not None:
            values["in_catalog"] = in_catalog
        result = await self._session.execute(
            update(CompanySiteModel)
            .where(CompanySiteModel.company_id == company_id, CompanySiteModel.catalog_review.in_(from_states))
            .values(**values)
            .execution_options(synchronize_session=False)
        )
        if result.rowcount:
            # The row read earlier in this session is now old.
            await self._session.get(CompanySiteModel, company_id, populate_existing=True)
        return bool(result.rowcount)

    async def requests(self) -> list[CatalogRequest]:
        flats = (
            select(func.count()).where(
                PropertyModel.company_id == CompanySiteModel.company_id,
                PropertyModel.status == PropertyStatus.ACTIVE.value,
            ).scalar_subquery()
        )
        stmt = (
            select(CompanySiteModel, CompanyModel.name, flats)
            .join(CompanyModel, CompanyModel.id == CompanySiteModel.company_id)
            .where(CompanySiteModel.catalog_review != "none")
            .order_by(CompanySiteModel.catalog_review_at.desc())
        )
        return [
            CatalogRequest(
                company_id=site.company_id, company_name=name, site_title=site.title, site_slug=site.slug,
                flats=count, state=site.catalog_review, note=site.catalog_review_note, at=site.catalog_review_at,
            )
            for site, name, count in await self._session.execute(stmt)
        ]


def _in_catalog(stmt):
    """What makes a flat one of the catalogue: its company's yes, and Day's yes to it, then a flat a guest
    can find and book by the night there: on sale, with a city and a price of a night."""
    return (
        stmt.join(CompanySiteModel, CompanySiteModel.company_id == PropertyModel.company_id)
        .join(PricingConfigModel, PricingConfigModel.property_id == PropertyModel.id)
        .where(
            CompanySiteModel.in_catalog.is_(True),
            CompanySiteModel.catalog_review == "approved",
            PropertyModel.status == PropertyStatus.ACTIVE.value,
            PropertyModel.rental_mode != RentalMode.HOURLY.value,
            PropertyModel.city.is_not(None),
            PricingConfigModel.base_price > 0,
        )
    )


def _taking_part(stmt, day_code: uuid.UUID | None):
    """With a Day code's id, only the flats of the companies that take part in it now. It filters the
    catalogue's own set, so it never lets a company in: that is the owner's tick and Day's yes.
    Reads the participation of every company, as the catalogue reads flats of every company: a guest
    may know which flats a code works in, nothing else of the participants. Inside the query, so the
    limit and the count by city are of the participants' flats."""
    if day_code is None:
        return stmt
    return stmt.where(
        PropertyModel.company_id.in_(
            select(PromoCodeHostModel.company_id).where(
                PromoCodeHostModel.promo_code_id == day_code, PromoCodeHostModel.left_at.is_(None)
            )
        )
    )


class SqlCatalogRepository(CatalogRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def cities(self, *, day_code: uuid.UUID | None = None) -> list[tuple[str, int]]:
        stmt = _in_catalog(select(PropertyModel.city, func.count()).select_from(PropertyModel))
        stmt = _taking_part(stmt, day_code)
        return [(city, flats) for city, flats in await self._session.execute(stmt.group_by(PropertyModel.city))]

    async def complexes(self) -> list[tuple[str, str, int]]:
        # Across companies, as the catalogue itself: only names and counts of what it shows.
        stmt = _in_catalog(
            select(PropertyModel.city, PropertyModel.complex_name, func.count()).select_from(PropertyModel)
        ).where(PropertyModel.complex_name.is_not(None))
        stmt = stmt.group_by(PropertyModel.city, PropertyModel.complex_name)
        return [(city, name, flats) for city, name, flats in await self._session.execute(stmt)]

    async def flats(
        self,
        spellings: tuple[str, ...] | None,
        *,
        limit: int,
        day_code: uuid.UUID | None = None,
        complexes: tuple[str, ...] | None = None,
    ) -> list[tuple[Property, CompanySite]]:
        stmt = _taking_part(_in_catalog(select(PropertyModel, CompanySiteModel).select_from(PropertyModel)), day_code)
        if spellings is not None:
            stmt = stmt.where(PropertyModel.city.in_(spellings))
        if complexes is not None:
            names = [name.lower() for name in complexes]
            stmt = stmt.where(func.lower(func.trim(PropertyModel.complex_name)).in_(names))
        stmt = stmt.order_by(PricingConfigModel.base_price, PropertyModel.id).limit(limit)
        return [(_model_to_property(flat), _to_site(site)) for flat, site in await self._session.execute(stmt)]
