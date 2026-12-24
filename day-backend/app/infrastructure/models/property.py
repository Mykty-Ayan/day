import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    Float,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.domain.property.entities import new_public_code, new_sticker_secret
from app.infrastructure.database import Base


class PropertyModel(Base):
    __tablename__ = "properties"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(255))
    internal_name: Mapped[str] = mapped_column(String(255))
    # Any flat written without one (a script, a test) still gets its code.
    public_code: Mapped[str] = mapped_column(String(16), unique=True, default=new_public_code)
    sticker_secret: Mapped[str] = mapped_column(String(32), default=new_sticker_secret)
    type: Mapped[str] = mapped_column(String(50))
    status: Mapped[str] = mapped_column(String(50), default="new")
    rental_mode: Mapped[str] = mapped_column(String(20), default="daily")
    position: Mapped[int | None] = mapped_column(Integer, nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)

    # Location
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    address_full: Mapped[str | None] = mapped_column(String(512), nullable=True)
    apartment_number: Mapped[str | None] = mapped_column(String(50), nullable=True)
    entrance: Mapped[str | None] = mapped_column(String(50), nullable=True)
    block: Mapped[str | None] = mapped_column(String(50), nullable=True)
    floor: Mapped[int | None] = mapped_column(Integer, nullable=True)
    complex_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    city: Mapped[str | None] = mapped_column(String(100), nullable=True)
    floors_total: Mapped[int | None] = mapped_column(Integer, nullable=True)
    map_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    whatsapp_product_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    video_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    listing_urls: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default="[]")
    hourly_listing_urls: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default="[]")
    min_nights: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_nights: Mapped[int | None] = mapped_column(Integer, nullable=True)
    buffer_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    min_lead_hours: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # Details
    rooms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    beds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_guests: Mapped[int | None] = mapped_column(Integer, nullable=True)
    bathrooms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    check_in_hour: Mapped[int | None] = mapped_column(Integer, nullable=True)
    check_out_hour: Mapped[int | None] = mapped_column(Integer, nullable=True)
    check_in_method: Mapped[str | None] = mapped_column(String(30), nullable=True)
    area_living: Mapped[float | None] = mapped_column(Float, nullable=True)
    area_total: Mapped[float | None] = mapped_column(Float, nullable=True)

    # Rules
    check_in_instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    check_out_instructions: Mapped[str | None] = mapped_column(Text, nullable=True)
    parking: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # The day the flat went on sale: its nights on offer in the reports count from it.
    sales_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    nearby: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default="[]")
    late_check_out_hour: Mapped[int | None] = mapped_column(Integer, nullable=True)
    late_check_out_price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    house_rules: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Access
    wifi_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    wifi_password: Mapped[str | None] = mapped_column(String(255), nullable=True)

    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, onupdate=datetime.utcnow)

    # Relationships
    photos: Mapped[list["PropertyPhotoModel"]] = relationship(back_populates="property", cascade="all, delete-orphan")
    pricing_config: Mapped["PricingConfigModel | None"] = relationship(
        back_populates="property", uselist=False, cascade="all, delete-orphan"
    )
    amenity_links: Mapped[list["PropertyAmenityModel"]] = relationship(
        back_populates="property", cascade="all, delete-orphan"
    )
    audit_logs: Mapped[list["PropertyAuditLogModel"]] = relationship(
        back_populates="property", cascade="all, delete-orphan"
    )
    bookings: Mapped[list["BookingModel"]] = relationship(  # type: ignore[name-defined]  # noqa: F821
        back_populates="property"
    )

    __table_args__ = (UniqueConstraint("company_id", "internal_name", name="uq_property_company_internal_name"),)


class PropertyPhotoModel(Base):
    __tablename__ = "property_photos"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"), index=True)
    url: Mapped[str] = mapped_column(String(1024))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_cover: Mapped[bool] = mapped_column(Boolean, default=False)
    caption: Mapped[str | None] = mapped_column(String(500), nullable=True)
    audience: Mapped[str] = mapped_column(String(20), default="public", server_default="public")
    kind: Mapped[str] = mapped_column(String(10), default="photo", server_default="photo")
    section: Mapped[str] = mapped_column(String(10), default="path", server_default="path")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    property: Mapped["PropertyModel"] = relationship(back_populates="photos")


class AmenityModel(Base):
    __tablename__ = "amenities"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(255), unique=True)
    icon: Mapped[str | None] = mapped_column(String(255), nullable=True)
    category: Mapped[str] = mapped_column(String(50))

    property_links: Mapped[list["PropertyAmenityModel"]] = relationship(back_populates="amenity")


class PropertyAmenityModel(Base):
    __tablename__ = "property_amenities"

    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"), primary_key=True)
    amenity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("amenities.id", ondelete="CASCADE"), primary_key=True)

    property: Mapped["PropertyModel"] = relationship(back_populates="amenity_links")
    amenity: Mapped["AmenityModel"] = relationship(back_populates="property_links")


class PricingConfigModel(Base):
    __tablename__ = "pricing_configs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    property_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("properties.id", ondelete="CASCADE"), unique=True, index=True
    )
    base_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    hourly_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    weekend_markup: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    default_deposit: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    hourly_deposit: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    extra_adult_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    extra_child_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    base_guests: Mapped[int] = mapped_column(Integer, default=1)
    price_3h: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    price_3h_weekend: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    price_6h: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    price_6h_weekend: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    price_night: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    price_night_weekend: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    late_from: Mapped[time] = mapped_column(Time, default=time(23), server_default="23:00")
    night_to: Mapped[time] = mapped_column(Time, default=time(10), server_default="10:00")
    night_max_hours: Mapped[int] = mapped_column(Integer, default=12, server_default="12")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, onupdate=datetime.utcnow)

    property: Mapped["PropertyModel"] = relationship(back_populates="pricing_config")
    seasonal_prices: Mapped[list["SeasonalPriceModel"]] = relationship(
        back_populates="pricing_config", cascade="all, delete-orphan"
    )
    discount_rules: Mapped[list["DiscountRuleModel"]] = relationship(
        back_populates="pricing_config", cascade="all, delete-orphan"
    )


class PropertyCostsModel(Base):
    """What the flat costs us, as opposed to what it charges the guest."""

    __tablename__ = "property_costs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    property_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("properties.id", ondelete="CASCADE"), unique=True, index=True
    )
    monthly_rent: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    monthly_utilities: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    cleaning_cost: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    consumables_per_night: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, onupdate=datetime.utcnow)


class PropertyDayPriceModel(Base):
    """A price for one night set on the calendar (migration 038)."""

    __tablename__ = "property_day_prices"
    __table_args__ = (
        UniqueConstraint("property_id", "date", name="uq_property_day_prices_night"),
        CheckConstraint("price > 0", name="ck_property_day_prices_price"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"))
    date: Mapped[date] = mapped_column(Date)
    price: Mapped[float] = mapped_column(Numeric(12, 2))
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, onupdate=datetime.utcnow)


class SeasonalPriceModel(Base):
    __tablename__ = "seasonal_prices"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    pricing_config_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("pricing_configs.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(255))
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    price_per_night: Mapped[float] = mapped_column(Numeric(12, 2))
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    pricing_config: Mapped["PricingConfigModel"] = relationship(back_populates="seasonal_prices")


class DiscountRuleModel(Base):
    __tablename__ = "discount_rules"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    pricing_config_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("pricing_configs.id", ondelete="CASCADE"), index=True
    )
    min_nights: Mapped[int] = mapped_column(Integer)
    discount_percent: Mapped[float] = mapped_column(Numeric(5, 2), default=0)
    discount_fixed: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    pricing_config: Mapped["PricingConfigModel"] = relationship(back_populates="discount_rules")


class PropertyAuditLogModel(Base):
    __tablename__ = "property_audit_logs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"), index=True)
    changed_by: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    field_name: Mapped[str] = mapped_column(String(255))
    old_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    new_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    action: Mapped[str] = mapped_column(String(50))
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    property: Mapped["PropertyModel"] = relationship(back_populates="audit_logs")


class PropertyTagModel(Base):
    __tablename__ = "property_tags"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(255))
    color: Mapped[str] = mapped_column(String(20), default="#3B82F6")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    property_links: Mapped[list["PropertyTagAssociationModel"]] = relationship(
        back_populates="tag", cascade="all, delete-orphan"
    )

    __table_args__ = (UniqueConstraint("company_id", "name", name="uq_property_tag_company_name"),)


class PropertyTagAssociationModel(Base):
    __tablename__ = "property_tag_associations"

    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"), primary_key=True)
    tag_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("property_tags.id", ondelete="CASCADE"), primary_key=True)

    property: Mapped["PropertyModel"] = relationship()
    tag: Mapped["PropertyTagModel"] = relationship(back_populates="property_links")


class CompanyFactModel(Base):
    """A rule for every flat of the company."""

    __tablename__ = "company_facts"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    audience: Mapped[str] = mapped_column(String(20), default="public")
    source: Mapped[str] = mapped_column(String(20), default="user")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)


class PropertyFactModel(Base):
    __tablename__ = "property_facts"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(index=True)
    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    audience: Mapped[str] = mapped_column(String(20), default="guest")
    source: Mapped[str] = mapped_column(String(20), default="user")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
