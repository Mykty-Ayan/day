from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import case, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import RentalMode
from app.domain.property.entities import (
    TARIFF_PRICES,
    Amenity,
    CompanyFact,
    DayPrice,
    DiscountRule,
    PricingConfig,
    Property,
    PropertyAuditLog,
    PropertyCosts,
    PropertyFact,
    PropertyPhoto,
    SeasonalPrice,
)
from app.domain.property.repositories import (
    AmenityRepository,
    CompanyFactRepository,
    DayPriceRepository,
    DiscountRuleRepository,
    PricingConfigRepository,
    PropertyAuditLogRepository,
    PropertyCostsRepository,
    PropertyFactRepository,
    PropertyPhotoRepository,
    PropertyRepository,
    SeasonalPriceRepository,
)
from app.domain.property.value_objects import (
    AmenityCategory,
    AuditAction,
    CheckInMethod,
    FactAudience,
    FactSource,
    GuestMediaSection,
    MediaKind,
    PropertyStatus,
    PropertyType,
)
from app.infrastructure.models.property import (
    AmenityModel,
    CompanyFactModel,
    DiscountRuleModel,
    PricingConfigModel,
    PropertyAmenityModel,
    PropertyAuditLogModel,
    PropertyCostsModel,
    PropertyDayPriceModel,
    PropertyFactModel,
    PropertyModel,
    PropertyPhotoModel,
    PropertyTagAssociationModel,
    PropertyTagModel,
    SeasonalPriceModel,
)

# ---------- helpers ----------


def _model_to_property(m: PropertyModel) -> Property:
    return Property(
        id=m.id,
        company_id=m.company_id,
        name=m.name,
        internal_name=m.internal_name,
        public_code=m.public_code,
        sticker_secret=m.sticker_secret,
        type=PropertyType(m.type),
        status=PropertyStatus(m.status),
        rental_mode=RentalMode(m.rental_mode),
        position=m.position,
        description=m.description,
        source_url=m.source_url,
        latitude=m.latitude,
        longitude=m.longitude,
        address_full=m.address_full,
        apartment_number=m.apartment_number,
        entrance=m.entrance,
        block=m.block,
        floor=m.floor,
        complex_name=m.complex_name,
        city=m.city,
        floors_total=m.floors_total,
        map_url=m.map_url,
        whatsapp_product_url=m.whatsapp_product_url,
        video_url=m.video_url,
        listing_urls=list(m.listing_urls or []),
        hourly_listing_urls=list(m.hourly_listing_urls or []),
        min_nights=m.min_nights,
        max_nights=m.max_nights,
        buffer_minutes=m.buffer_minutes,
        min_lead_hours=m.min_lead_hours,
        rooms=m.rooms,
        beds=m.beds,
        max_guests=m.max_guests,
        bathrooms=m.bathrooms,
        check_in_hour=m.check_in_hour,
        check_out_hour=m.check_out_hour,
        check_in_method=CheckInMethod(m.check_in_method) if m.check_in_method else None,
        area_living=m.area_living,
        area_total=m.area_total,
        check_in_instructions=m.check_in_instructions,
        check_out_instructions=m.check_out_instructions,
        parking=m.parking,
        sales_start_date=m.sales_start_date,
        nearby=list(m.nearby or []),
        late_check_out_hour=m.late_check_out_hour,
        late_check_out_price=m.late_check_out_price,
        house_rules=m.house_rules,
        wifi_name=m.wifi_name,
        wifi_password=m.wifi_password,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _property_to_dict(p: Property) -> dict:
    return {
        "company_id": p.company_id,
        "name": p.name,
        "internal_name": p.internal_name,
        "public_code": p.public_code,
        "type": p.type.value,
        "status": p.status.value,
        "rental_mode": p.rental_mode.value,
        "description": p.description,
        "source_url": p.source_url,
        "latitude": p.latitude,
        "longitude": p.longitude,
        "address_full": p.address_full,
        "apartment_number": p.apartment_number,
        "entrance": p.entrance,
        "block": p.block,
        "floor": p.floor,
        "complex_name": p.complex_name,
        "city": p.city,
        "floors_total": p.floors_total,
        "map_url": p.map_url,
        "whatsapp_product_url": p.whatsapp_product_url,
        "video_url": p.video_url,
        "listing_urls": list(p.listing_urls),
        "hourly_listing_urls": list(p.hourly_listing_urls),
        "min_nights": p.min_nights,
        "max_nights": p.max_nights,
        "buffer_minutes": p.buffer_minutes,
        "min_lead_hours": p.min_lead_hours,
        "rooms": p.rooms,
        "beds": p.beds,
        "max_guests": p.max_guests,
        "bathrooms": p.bathrooms,
        "check_in_hour": p.check_in_hour,
        "check_out_hour": p.check_out_hour,
        "check_in_method": p.check_in_method.value if p.check_in_method else None,
        "area_living": p.area_living,
        "area_total": p.area_total,
        "check_in_instructions": p.check_in_instructions,
        "check_out_instructions": p.check_out_instructions,
        "parking": p.parking,
        "sales_start_date": p.sales_start_date,
        "nearby": list(p.nearby),
        "late_check_out_hour": p.late_check_out_hour,
        "late_check_out_price": p.late_check_out_price,
        "house_rules": p.house_rules,
        "wifi_name": p.wifi_name,
        "wifi_password": p.wifi_password,
    }


def _model_to_photo(m: PropertyPhotoModel) -> PropertyPhoto:
    return PropertyPhoto(
        id=m.id,
        property_id=m.property_id,
        url=m.url,
        sort_order=m.sort_order,
        is_cover=m.is_cover,
        caption=m.caption,
        audience=FactAudience(m.audience),
        kind=MediaKind(m.kind),
        section=GuestMediaSection(m.section),
        created_at=m.created_at,
    )


def _model_to_amenity(m: AmenityModel) -> Amenity:
    return Amenity(
        id=m.id,
        name=m.name,
        icon=m.icon,
        category=AmenityCategory(m.category),
    )


def _model_to_pricing(m: PricingConfigModel) -> PricingConfig:
    return PricingConfig(
        id=m.id,
        property_id=m.property_id,
        base_price=Decimal(str(m.base_price)),
        hourly_price=Decimal(str(m.hourly_price)),
        weekend_markup=Decimal(str(m.weekend_markup)),
        default_deposit=Decimal(str(m.default_deposit)),
        hourly_deposit=Decimal(str(m.hourly_deposit)),
        extra_adult_price=Decimal(str(m.extra_adult_price)),
        extra_child_price=Decimal(str(m.extra_child_price)),
        base_guests=m.base_guests,
        **{f: Decimal(str(getattr(m, f))) for f in TARIFF_PRICES},
        late_from=m.late_from,
        night_to=m.night_to,
        night_max_hours=m.night_max_hours,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _model_to_seasonal(m: SeasonalPriceModel) -> SeasonalPrice:
    return SeasonalPrice(
        id=m.id,
        pricing_config_id=m.pricing_config_id,
        name=m.name,
        start_date=m.start_date,
        end_date=m.end_date,
        price_per_night=Decimal(str(m.price_per_night)),
        created_at=m.created_at,
    )


def _model_to_discount(m: DiscountRuleModel) -> DiscountRule:
    return DiscountRule(
        id=m.id,
        pricing_config_id=m.pricing_config_id,
        min_nights=m.min_nights,
        discount_percent=Decimal(str(m.discount_percent)),
        discount_fixed=Decimal(str(m.discount_fixed)),
        created_at=m.created_at,
    )


def _model_to_audit(m: PropertyAuditLogModel) -> PropertyAuditLog:
    return PropertyAuditLog(
        id=m.id,
        property_id=m.property_id,
        changed_by=m.changed_by,
        field_name=m.field_name,
        old_value=m.old_value,
        new_value=m.new_value,
        action=AuditAction(m.action),
        created_at=m.created_at,
    )


# ---------- implementations ----------


def _wearing_tag(company_id: uuid.UUID, tag_id: uuid.UUID):
    # The tag must be the company's own: another company's tag matches no flat,
    # even if a stray row links it to one of ours.
    return (
        select(PropertyTagAssociationModel.property_id)
        .join(PropertyTagModel, PropertyTagModel.id == PropertyTagAssociationModel.tag_id)
        .where(PropertyTagModel.id == tag_id, PropertyTagModel.company_id == company_id)
    )


def _listed(stmt, company_id: uuid.UUID, *, status, search, tag_id):
    """The flat list's filters, shared by the page and its count so the pager adds up."""
    stmt = stmt.where(PropertyModel.company_id == company_id)
    if status is not None:
        stmt = stmt.where(PropertyModel.status == status.value)
    if search:
        # The owner knows a flat by either name: "Кв. 12" or the guests' "Студия у парка".
        pattern = f"%{search}%"
        stmt = stmt.where(or_(PropertyModel.internal_name.ilike(pattern), PropertyModel.name.ilike(pattern)))
    if tag_id is not None:
        stmt = stmt.where(PropertyModel.id.in_(_wearing_tag(company_id, tag_id)))
    return stmt


class SqlPropertyRepository(PropertyRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_by_id(self, property_id: uuid.UUID) -> Property | None:
        result = await self._session.get(PropertyModel, property_id)
        return _model_to_property(result) if result else None

    async def get_by_public_code(self, code: str) -> Property | None:
        result = await self._session.scalar(select(PropertyModel).where(PropertyModel.public_code == code))
        return _model_to_property(result) if result else None

    async def list_by_company(
        self,
        company_id: uuid.UUID,
        *,
        offset: int = 0,
        limit: int = 50,
        status: PropertyStatus | None = None,
        search: str | None = None,
        tag_id: uuid.UUID | None = None,
    ) -> list[Property]:
        stmt = _listed(select(PropertyModel), company_id, status=status, search=search, tag_id=tag_id)
        # The chessboard's order (get_gantt_data): the placed flats by their place, then the rest by name.
        stmt = stmt.order_by(
            PropertyModel.position.is_(None), PropertyModel.position, PropertyModel.internal_name, PropertyModel.id
        )
        stmt = stmt.offset(offset).limit(limit)
        result = await self._session.scalars(stmt)
        return [_model_to_property(m) for m in result.all()]

    async def count_by_company(
        self,
        company_id: uuid.UUID,
        *,
        status: PropertyStatus | None = None,
        search: str | None = None,
        tag_id: uuid.UUID | None = None,
    ) -> int:
        stmt = _listed(
            select(func.count()).select_from(PropertyModel), company_id, status=status, search=search, tag_id=tag_id
        )
        result = await self._session.scalar(stmt)
        return result or 0

    async def save(self, prop: Property) -> Property:
        model = PropertyModel(id=prop.id, **_property_to_dict(prop))
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_property(model)

    async def update(self, prop: Property) -> Property:
        stmt = (
            update(PropertyModel)
            .where(PropertyModel.id == prop.id)
            .values(**_property_to_dict(prop), updated_at=datetime.utcnow())
        )
        await self._session.execute(stmt)
        await self._session.flush()
        result = await self._session.get(PropertyModel, prop.id)
        return _model_to_property(result)  # type: ignore[arg-type]

    async def set_positions(self, company_id: uuid.UUID, positions: dict[uuid.UUID, int]) -> None:
        # One statement over all the company's flats: two orders saved at once leave
        # one of them whole, never a mix, and no card is written back.
        place = case(positions, value=PropertyModel.id, else_=None) if positions else None
        await self._session.execute(
            update(PropertyModel).where(PropertyModel.company_id == company_id).values(position=place)
        )
        await self._session.flush()

    async def set_sticker_secret(self, company_id: uuid.UUID, property_id: uuid.UUID, secret: str) -> None:
        await self._session.execute(
            update(PropertyModel)
            .where(PropertyModel.id == property_id, PropertyModel.company_id == company_id)
            .values(sticker_secret=secret)
        )
        await self._session.flush()

    async def exists_internal_name(
        self,
        company_id: uuid.UUID,
        internal_name: str,
        *,
        exclude_id: uuid.UUID | None = None,
    ) -> bool:
        stmt = (
            select(func.count())
            .select_from(PropertyModel)
            .where(
                PropertyModel.company_id == company_id,
                PropertyModel.internal_name == internal_name,
            )
        )
        if exclude_id is not None:
            stmt = stmt.where(PropertyModel.id != exclude_id)
        result = await self._session.scalar(stmt)
        return (result or 0) > 0

    async def find_next_clone_name(self, company_id: uuid.UUID, base_name: str) -> str:
        import re

        # Strip existing "-N" suffix to get the root name
        root = re.sub(r"-\d+$", "", base_name)
        # Find all names matching the pattern root or root-N
        pattern = f"{root}%"
        stmt = select(PropertyModel.internal_name).where(
            PropertyModel.company_id == company_id,
            PropertyModel.internal_name.like(pattern),
        )
        result = await self._session.scalars(stmt)
        existing_names = set(result.all())

        max_suffix = 0
        for name in existing_names:
            if name == root:
                max_suffix = max(max_suffix, 0)
            else:
                match = re.match(rf"^{re.escape(root)}-(\d+)$", name)
                if match:
                    max_suffix = max(max_suffix, int(match.group(1)))

        return f"{root}-{max_suffix + 1}"


class SqlPropertyPhotoRepository(PropertyPhotoRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_by_property(self, property_id: uuid.UUID) -> list[PropertyPhoto]:
        stmt = (
            select(PropertyPhotoModel)
            .where(PropertyPhotoModel.property_id == property_id)
            # Ties (photos added by URL all start at 0) keep the order they were added in.
            .order_by(PropertyPhotoModel.sort_order, PropertyPhotoModel.created_at, PropertyPhotoModel.id)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_photo(m) for m in result.all()]

    async def save(self, photo: PropertyPhoto) -> PropertyPhoto:
        model = PropertyPhotoModel(
            id=photo.id,
            property_id=photo.property_id,
            url=photo.url,
            sort_order=photo.sort_order,
            is_cover=photo.is_cover,
            caption=photo.caption,
            audience=photo.audience.value,
            kind=photo.kind.value,
            section=photo.section.value,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_photo(model)

    async def delete(self, photo_id: uuid.UUID) -> None:
        stmt = delete(PropertyPhotoModel).where(PropertyPhotoModel.id == photo_id)
        await self._session.execute(stmt)
        await self._session.flush()

    async def set_caption(self, photo_id: uuid.UUID, caption: str | None) -> None:
        await self._session.execute(
            update(PropertyPhotoModel).where(PropertyPhotoModel.id == photo_id).values(caption=caption)
        )
        await self._session.flush()

    async def set_cover(self, property_id: uuid.UUID, photo_id: uuid.UUID) -> None:
        # One UPDATE: the flat never has two covers, nor none, between two writes.
        await self._session.execute(
            update(PropertyPhotoModel)
            .where(PropertyPhotoModel.property_id == property_id)
            .values(is_cover=PropertyPhotoModel.id == photo_id)
        )
        await self._session.flush()

    async def reorder(self, property_id: uuid.UUID, photo_ids: list[uuid.UUID]) -> None:
        for idx, pid in enumerate(photo_ids):
            stmt = (
                update(PropertyPhotoModel)
                .where(
                    PropertyPhotoModel.id == pid,
                    PropertyPhotoModel.property_id == property_id,
                )
                .values(sort_order=idx)
            )
            await self._session.execute(stmt)
        await self._session.flush()


class SqlAmenityRepository(AmenityRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_all(self) -> list[Amenity]:
        stmt = select(AmenityModel).order_by(AmenityModel.category, AmenityModel.name)
        result = await self._session.scalars(stmt)
        return [_model_to_amenity(m) for m in result.all()]

    async def get_by_id(self, amenity_id: uuid.UUID) -> Amenity | None:
        result = await self._session.get(AmenityModel, amenity_id)
        return _model_to_amenity(result) if result else None

    async def save(self, amenity: Amenity) -> Amenity:
        model = AmenityModel(
            id=amenity.id,
            name=amenity.name,
            icon=amenity.icon,
            category=amenity.category.value,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_amenity(model)

    async def set_property_amenities(self, property_id: uuid.UUID, amenity_ids: list[uuid.UUID]) -> None:
        # Remove existing links
        stmt = delete(PropertyAmenityModel).where(PropertyAmenityModel.property_id == property_id)
        await self._session.execute(stmt)
        # Add new links
        for aid in amenity_ids:
            self._session.add(PropertyAmenityModel(property_id=property_id, amenity_id=aid))
        await self._session.flush()

    async def get_property_amenities(self, property_id: uuid.UUID) -> list[Amenity]:
        stmt = (
            select(AmenityModel)
            .join(PropertyAmenityModel, AmenityModel.id == PropertyAmenityModel.amenity_id)
            .where(PropertyAmenityModel.property_id == property_id)
            .order_by(AmenityModel.category, AmenityModel.name)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_amenity(m) for m in result.all()]


def _model_to_costs(m: PropertyCostsModel) -> PropertyCosts:
    return PropertyCosts(
        id=m.id,
        property_id=m.property_id,
        monthly_rent=Decimal(str(m.monthly_rent or 0)),
        monthly_utilities=Decimal(str(m.monthly_utilities or 0)),
        cleaning_cost=Decimal(str(m.cleaning_cost or 0)),
        consumables_per_night=Decimal(str(m.consumables_per_night or 0)),
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


class SqlPropertyCostsRepository(PropertyCostsRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_by_property(self, property_id: uuid.UUID) -> PropertyCosts | None:
        stmt = select(PropertyCostsModel).where(PropertyCostsModel.property_id == property_id)
        model = await self._session.scalar(stmt)
        return _model_to_costs(model) if model else None

    async def list_for_properties(
        self, property_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, PropertyCosts]:
        if not property_ids:
            return {}
        stmt = select(PropertyCostsModel).where(PropertyCostsModel.property_id.in_(property_ids))
        rows = await self._session.scalars(stmt)
        return {m.property_id: _model_to_costs(m) for m in rows.all()}

    async def upsert(self, costs: PropertyCosts) -> PropertyCosts:
        existing = await self._session.scalar(
            select(PropertyCostsModel).where(PropertyCostsModel.property_id == costs.property_id)
        )
        if existing is None:
            existing = PropertyCostsModel(id=costs.id, property_id=costs.property_id)
            self._session.add(existing)

        existing.monthly_rent = costs.monthly_rent
        existing.monthly_utilities = costs.monthly_utilities
        existing.cleaning_cost = costs.cleaning_cost
        existing.consumables_per_night = costs.consumables_per_night
        await self._session.flush()
        await self._session.refresh(existing)
        return _model_to_costs(existing)


def _tariff_values(config: PricingConfig) -> dict:
    return {
        **{f: float(getattr(config, f)) for f in TARIFF_PRICES},
        "late_from": config.late_from,
        "night_to": config.night_to,
        "night_max_hours": config.night_max_hours,
    }


class SqlPricingConfigRepository(PricingConfigRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_by_property(self, property_id: uuid.UUID) -> PricingConfig | None:
        stmt = select(PricingConfigModel).where(PricingConfigModel.property_id == property_id)
        result = await self._session.scalar(stmt)
        return _model_to_pricing(result) if result else None

    async def save(self, config: PricingConfig) -> PricingConfig:
        model = PricingConfigModel(
            id=config.id,
            property_id=config.property_id,
            base_price=float(config.base_price),
            hourly_price=float(config.hourly_price),
            weekend_markup=float(config.weekend_markup),
            default_deposit=float(config.default_deposit),
            hourly_deposit=float(config.hourly_deposit),
            extra_adult_price=float(config.extra_adult_price),
            extra_child_price=float(config.extra_child_price),
            base_guests=config.base_guests,
            **_tariff_values(config),
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_pricing(model)

    async def update(self, config: PricingConfig) -> PricingConfig:
        stmt = (
            update(PricingConfigModel)
            .where(PricingConfigModel.id == config.id)
            .values(
                base_price=float(config.base_price),
                hourly_price=float(config.hourly_price),
                weekend_markup=float(config.weekend_markup),
                default_deposit=float(config.default_deposit),
                hourly_deposit=float(config.hourly_deposit),
                extra_adult_price=float(config.extra_adult_price),
                extra_child_price=float(config.extra_child_price),
                base_guests=config.base_guests,
                **_tariff_values(config),
                updated_at=datetime.utcnow(),
            )
        )
        await self._session.execute(stmt)
        await self._session.flush()
        result = await self._session.get(PricingConfigModel, config.id)
        return _model_to_pricing(result)  # type: ignore[arg-type]


class SqlDayPriceRepository(DayPriceRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_for_property(self, property_id: uuid.UUID, date_from: date, date_to: date) -> list[DayPrice]:
        stmt = select(PropertyDayPriceModel).where(
            PropertyDayPriceModel.property_id == property_id,
            PropertyDayPriceModel.date >= date_from,
            PropertyDayPriceModel.date < date_to,
        ).order_by(PropertyDayPriceModel.date)
        return [_model_to_day_price(m) for m in (await self._session.scalars(stmt)).all()]

    async def list_for_company(self, company_id: uuid.UUID, date_from: date, date_to: date) -> list[DayPrice]:
        stmt = select(PropertyDayPriceModel).where(
            PropertyDayPriceModel.company_id == company_id,
            PropertyDayPriceModel.date >= date_from,
            PropertyDayPriceModel.date < date_to,
        ).order_by(PropertyDayPriceModel.property_id, PropertyDayPriceModel.date)
        return [_model_to_day_price(m) for m in (await self._session.scalars(stmt)).all()]

    async def set_prices(
        self, company_id: uuid.UUID, property_id: uuid.UUID, nights: Sequence[date], price: Decimal
    ) -> None:
        if not nights:
            return
        stmt = insert(PropertyDayPriceModel).values(
            [
                {
                    "id": uuid.uuid4(),
                    "company_id": company_id,
                    "property_id": property_id,
                    "date": night,
                    "price": price,
                }
                for night in nights
            ]
        )
        stmt = stmt.on_conflict_do_update(
            constraint="uq_property_day_prices_night",
            set_={"price": stmt.excluded.price, "updated_at": func.now()},
        )
        await self._session.execute(stmt)

    async def clear(self, property_id: uuid.UUID, date_from: date, date_to: date) -> None:
        await self._session.execute(
            delete(PropertyDayPriceModel).where(
                PropertyDayPriceModel.property_id == property_id,
                PropertyDayPriceModel.date >= date_from,
                PropertyDayPriceModel.date < date_to,
            )
        )


class SqlSeasonalPriceRepository(SeasonalPriceRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_by_pricing_config(self, pricing_config_id: uuid.UUID) -> list[SeasonalPrice]:
        stmt = (
            select(SeasonalPriceModel)
            .where(SeasonalPriceModel.pricing_config_id == pricing_config_id)
            .order_by(SeasonalPriceModel.start_date)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_seasonal(m) for m in result.all()]

    async def save(self, price: SeasonalPrice) -> SeasonalPrice:
        model = SeasonalPriceModel(
            id=price.id,
            pricing_config_id=price.pricing_config_id,
            name=price.name,
            start_date=price.start_date,
            end_date=price.end_date,
            price_per_night=float(price.price_per_night),
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_seasonal(model)

    async def update(self, price: SeasonalPrice) -> SeasonalPrice:
        model = await self._session.get(SeasonalPriceModel, price.id)
        if model is None:
            raise ValueError("Seasonal price not found")
        model.name = price.name
        model.start_date = price.start_date
        model.end_date = price.end_date
        model.price_per_night = float(price.price_per_night)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_seasonal(model)

    async def delete(self, price_id: uuid.UUID) -> None:
        stmt = delete(SeasonalPriceModel).where(SeasonalPriceModel.id == price_id)
        await self._session.execute(stmt)
        await self._session.flush()


class SqlDiscountRuleRepository(DiscountRuleRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_by_pricing_config(self, pricing_config_id: uuid.UUID) -> list[DiscountRule]:
        stmt = (
            select(DiscountRuleModel)
            .where(DiscountRuleModel.pricing_config_id == pricing_config_id)
            .order_by(DiscountRuleModel.min_nights)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_discount(m) for m in result.all()]

    async def save(self, rule: DiscountRule) -> DiscountRule:
        model = DiscountRuleModel(
            id=rule.id,
            pricing_config_id=rule.pricing_config_id,
            min_nights=rule.min_nights,
            discount_percent=float(rule.discount_percent),
            discount_fixed=float(rule.discount_fixed),
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_discount(model)

    async def delete(self, rule_id: uuid.UUID) -> None:
        stmt = delete(DiscountRuleModel).where(DiscountRuleModel.id == rule_id)
        await self._session.execute(stmt)
        await self._session.flush()


class SqlPropertyAuditLogRepository(PropertyAuditLogRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_by_property(
        self,
        property_id: uuid.UUID,
        *,
        offset: int = 0,
        limit: int = 50,
    ) -> list[PropertyAuditLog]:
        stmt = (
            select(PropertyAuditLogModel)
            .where(PropertyAuditLogModel.property_id == property_id)
            .order_by(PropertyAuditLogModel.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_audit(m) for m in result.all()]

    async def save(self, log: PropertyAuditLog) -> PropertyAuditLog:
        model = PropertyAuditLogModel(
            id=log.id,
            property_id=log.property_id,
            changed_by=log.changed_by,
            field_name=log.field_name,
            old_value=log.old_value,
            new_value=log.new_value,
            action=log.action.value,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_audit(model)


def _model_to_tag(m):
    from app.domain.property.entities import PropertyTag

    return PropertyTag(
        id=m.id,
        company_id=m.company_id,
        name=m.name,
        color=m.color,
        created_at=m.created_at,
    )


class SqlPropertyTagRepository:
    """SQL implementation of PropertyTagRepository."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_by_id(self, tag_id: uuid.UUID):
        from app.infrastructure.models.property import PropertyTagModel

        result = await self._session.get(PropertyTagModel, tag_id)
        return _model_to_tag(result) if result else None

    async def list_by_company(self, company_id: uuid.UUID):
        from app.infrastructure.models.property import PropertyTagModel

        stmt = select(PropertyTagModel).where(PropertyTagModel.company_id == company_id).order_by(PropertyTagModel.name)
        result = await self._session.scalars(stmt)
        return [_model_to_tag(m) for m in result.all()]

    async def save(self, tag):
        from app.infrastructure.models.property import PropertyTagModel

        model = PropertyTagModel(
            id=tag.id,
            company_id=tag.company_id,
            name=tag.name,
            color=tag.color,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_tag(model)

    async def update(self, tag):
        from app.infrastructure.models.property import PropertyTagModel

        stmt = update(PropertyTagModel).where(PropertyTagModel.id == tag.id).values(name=tag.name, color=tag.color)
        await self._session.execute(stmt)
        await self._session.flush()
        result = await self._session.get(PropertyTagModel, tag.id)
        return _model_to_tag(result)

    async def delete(self, tag_id: uuid.UUID) -> None:
        from app.infrastructure.models.property import PropertyTagModel

        stmt = delete(PropertyTagModel).where(PropertyTagModel.id == tag_id)
        await self._session.execute(stmt)
        await self._session.flush()

    async def exists_name(self, company_id: uuid.UUID, name: str, *, exclude_id: uuid.UUID | None = None) -> bool:
        from app.infrastructure.models.property import PropertyTagModel

        stmt = (
            select(func.count())
            .select_from(PropertyTagModel)
            .where(PropertyTagModel.company_id == company_id, PropertyTagModel.name == name)
        )
        if exclude_id is not None:
            stmt = stmt.where(PropertyTagModel.id != exclude_id)
        result = await self._session.scalar(stmt)
        return (result or 0) > 0

    async def assign_tag(self, property_id: uuid.UUID, tag_id: uuid.UUID) -> None:
        from app.infrastructure.models.property import PropertyTagAssociationModel

        self._session.add(PropertyTagAssociationModel(property_id=property_id, tag_id=tag_id))
        await self._session.flush()

    async def remove_tag(self, property_id: uuid.UUID, tag_id: uuid.UUID) -> None:
        from app.infrastructure.models.property import PropertyTagAssociationModel

        stmt = delete(PropertyTagAssociationModel).where(
            PropertyTagAssociationModel.property_id == property_id,
            PropertyTagAssociationModel.tag_id == tag_id,
        )
        await self._session.execute(stmt)
        await self._session.flush()

    async def get_property_tags(self, property_id: uuid.UUID):
        from app.infrastructure.models.property import PropertyTagAssociationModel, PropertyTagModel

        stmt = (
            select(PropertyTagModel)
            .join(PropertyTagAssociationModel, PropertyTagModel.id == PropertyTagAssociationModel.tag_id)
            .where(PropertyTagAssociationModel.property_id == property_id)
            .order_by(PropertyTagModel.name)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_tag(m) for m in result.all()]

    async def get_property_ids_by_tag(self, tag_id: uuid.UUID) -> list[uuid.UUID]:
        from app.infrastructure.models.property import PropertyTagAssociationModel

        stmt = select(PropertyTagAssociationModel.property_id).where(PropertyTagAssociationModel.tag_id == tag_id)
        result = await self._session.scalars(stmt)
        return list(result.all())


def _model_to_fact(m: PropertyFactModel) -> PropertyFact:
    return PropertyFact(
        id=m.id,
        company_id=m.company_id,
        property_id=m.property_id,
        text=m.text,
        audience=FactAudience(m.audience),
        source=FactSource(m.source),
        created_at=m.created_at,
    )


class SqlPropertyFactRepository(PropertyFactRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_by_property(self, property_id: uuid.UUID) -> list[PropertyFact]:
        result = await self._session.scalars(
            select(PropertyFactModel)
            .where(PropertyFactModel.property_id == property_id)
            .order_by(PropertyFactModel.created_at, PropertyFactModel.id)
        )
        return [_model_to_fact(m) for m in result.all()]

    async def find_by_text(self, property_id: uuid.UUID, text: str) -> PropertyFact | None:
        result = await self._session.scalar(
            select(PropertyFactModel).where(
                PropertyFactModel.property_id == property_id, PropertyFactModel.text == text
            )
        )
        return _model_to_fact(result) if result else None

    async def get_by_id(self, fact_id: uuid.UUID) -> PropertyFact | None:
        result = await self._session.get(PropertyFactModel, fact_id)
        return _model_to_fact(result) if result else None

    async def create(self, fact: PropertyFact) -> PropertyFact:
        model = PropertyFactModel(
            id=fact.id,
            company_id=fact.company_id,
            property_id=fact.property_id,
            text=fact.text,
            audience=fact.audience.value,
            source=fact.source.value,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_fact(model)

    async def delete(self, fact_id: uuid.UUID) -> None:
        await self._session.execute(delete(PropertyFactModel).where(PropertyFactModel.id == fact_id))
        await self._session.flush()


def _model_to_company_fact(m: CompanyFactModel) -> CompanyFact:
    return CompanyFact(
        id=m.id,
        company_id=m.company_id,
        text=m.text,
        audience=FactAudience(m.audience),
        source=FactSource(m.source),
        created_at=m.created_at,
    )


class SqlCompanyFactRepository(CompanyFactRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_by_company(self, company_id: uuid.UUID) -> list[CompanyFact]:
        result = await self._session.scalars(
            select(CompanyFactModel)
            .where(CompanyFactModel.company_id == company_id)
            .order_by(CompanyFactModel.created_at, CompanyFactModel.id)
        )
        return [_model_to_company_fact(m) for m in result.all()]

    async def find_by_text(self, company_id: uuid.UUID, text: str, audience: FactAudience) -> CompanyFact | None:
        result = await self._session.scalar(
            select(CompanyFactModel).where(
                CompanyFactModel.company_id == company_id,
                CompanyFactModel.text == text,
                CompanyFactModel.audience == audience.value,
            )
        )
        return _model_to_company_fact(result) if result else None

    async def get(self, company_id: uuid.UUID, fact_id: uuid.UUID) -> CompanyFact | None:
        result = await self._session.scalar(
            select(CompanyFactModel).where(CompanyFactModel.id == fact_id, CompanyFactModel.company_id == company_id)
        )
        return _model_to_company_fact(result) if result else None

    async def create(self, fact: CompanyFact) -> CompanyFact:
        model = CompanyFactModel(
            id=fact.id,
            company_id=fact.company_id,
            text=fact.text,
            audience=fact.audience.value,
            source=fact.source.value,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_company_fact(model)

    async def delete(self, company_id: uuid.UUID, fact_id: uuid.UUID) -> None:
        await self._session.execute(
            delete(CompanyFactModel).where(CompanyFactModel.id == fact_id, CompanyFactModel.company_id == company_id)
        )
        await self._session.flush()


def _model_to_day_price(m: PropertyDayPriceModel) -> DayPrice:
    return DayPrice(company_id=m.company_id, property_id=m.property_id, date=m.date, price=Decimal(str(m.price)))
