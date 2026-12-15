from __future__ import annotations

import uuid
from datetime import date, datetime, time
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import (
    AliasChoices,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    computed_field,
    field_validator,
    model_validator,
)

from app.domain.booking.value_objects import RentalMode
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

# ---------- Property ----------

# A link the web shows and the CRM sends to guests: a web address and nothing else.
WebLink = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1024, pattern=r"^https?://\S+$")]
# A listing of the flat on Krisha, Booking, Airbnb, OLX; the CRM matches a guest's link against them.
ListingLink = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500, pattern=r"^https?://\S+$")]


def _one_spelling(value: object) -> object:
    if isinstance(value, str):
        return " ".join(value.split()) or None
    return value


# The city a flat is in. Outer and doubled spaces are typing, not another city; spaces alone are none.
City = Annotated[Annotated[str, StringConstraints(max_length=100)] | None, BeforeValidator(_one_spelling)]


class NearbyPlace(BaseModel):
    """A place near the flat for the guest: a shop, a park, the airport, and how far."""

    name: str = Field(min_length=1, max_length=80)
    minutes: int = Field(ge=1, le=240)
    by: Literal["walk", "car"] = "walk"

    @field_validator("name")
    @classmethod
    def _trimmed(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("A place needs a name")
        return value.strip()


class NearbyCopy(BaseModel):
    """The flats that take this flat's list «Рядом» in place of their own."""

    property_ids: list[uuid.UUID] = Field(min_length=1, max_length=1000)


class _TurnoverHours(BaseModel):
    @model_validator(mode="after")
    def _check_out_before_check_in(self):
        # Check-out after check-in would make back-to-back stays overlap, and
        # the database refuses overlapping stays.
        out, into = getattr(self, "check_out_hour", None), getattr(self, "check_in_hour", None)
        if out is not None and into is not None and out > into:
            raise ValueError("Check-out hour must not be later than the check-in hour")
        return self

    @model_validator(mode="after")
    def _no_listing_both_nightly_and_hourly(self):
        # The CRM tells the stay by the list the guest's link is in.
        both = set(getattr(self, "listing_urls", None) or []) & set(getattr(self, "hourly_listing_urls", None) or [])
        if both:
            raise ValueError(f"A listing link cannot be both nightly and hourly: {sorted(both)[0]}")
        return self

    @model_validator(mode="after")
    def _most_nights_not_below_fewest(self):
        # No stay could pass both; a PATCH with one side is checked against the saved one.
        fewest, most = getattr(self, "min_nights", None), getattr(self, "max_nights", None)
        if fewest is not None and most is not None and most < fewest:
            raise ValueError("max_nights must not be below min_nights")
        return self


class MapLink(BaseModel):
    url: str = Field(min_length=1, max_length=1000)


class MapPointResponse(BaseModel):
    latitude: float
    longitude: float


class PropertyCreate(_TurnoverHours):
    name: str = Field(..., min_length=1, max_length=255)
    internal_name: str = Field(..., min_length=1, max_length=255)
    type: PropertyType
    rental_mode: RentalMode = RentalMode.DAILY
    description: str | None = None
    source_url: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    address_full: str | None = None
    apartment_number: str | None = None
    entrance: str | None = None
    block: str | None = None
    floor: int | None = None
    complex_name: str | None = Field(default=None, max_length=255)
    city: City = None
    floors_total: int | None = Field(default=None, ge=1, le=200)
    map_url: WebLink | None = None
    whatsapp_product_url: WebLink | None = None
    video_url: WebLink | None = None
    listing_urls: list[ListingLink] = Field(default_factory=list, max_length=20)
    hourly_listing_urls: list[ListingLink] = Field(default_factory=list, max_length=20)
    # Stay rules for bookings made in Day; null is no rule.
    min_nights: int | None = Field(default=None, ge=1, le=365)
    max_nights: int | None = Field(default=None, ge=1, le=365)
    buffer_minutes: int | None = Field(default=None, ge=15, le=1440, multiple_of=15)
    min_lead_hours: int | None = Field(default=None, ge=1, le=24 * 30)
    rooms: int | None = None
    beds: int | None = None
    max_guests: int | None = Field(default=None, ge=1, le=50)
    bathrooms: int | None = Field(default=None, ge=1, le=50)
    check_in_hour: int | None = Field(default=None, ge=0, le=23)
    check_out_hour: int | None = Field(default=None, ge=0, le=23)
    late_check_out_hour: int | None = Field(default=None, ge=1, le=23)
    late_check_out_price: Decimal | None = Field(default=None, ge=0, le=10_000_000, decimal_places=2)
    check_in_method: CheckInMethod | None = None
    area_living: float | None = None
    area_total: float | None = None
    check_in_instructions: str | None = None
    check_out_instructions: str | None = None
    parking: str | None = Field(default=None, max_length=500)
    sales_start_date: date | None = None
    house_rules: str | None = None
    nearby: list[NearbyPlace] = Field(default_factory=list, max_length=12)
    wifi_name: str | None = Field(default=None, max_length=255)
    wifi_password: str | None = Field(default=None, max_length=255)


class PropertyUpdate(_TurnoverHours):
    name: str | None = None
    internal_name: str | None = None
    type: PropertyType | None = None
    rental_mode: RentalMode | None = None
    description: str | None = None
    source_url: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    address_full: str | None = None
    apartment_number: str | None = None
    entrance: str | None = None
    block: str | None = None
    floor: int | None = None
    complex_name: str | None = Field(default=None, max_length=255)
    city: City = None
    floors_total: int | None = Field(default=None, ge=1, le=200)
    map_url: WebLink | None = None
    whatsapp_product_url: WebLink | None = None
    video_url: WebLink | None = None
    listing_urls: list[ListingLink] = Field(default_factory=list, max_length=20)
    hourly_listing_urls: list[ListingLink] = Field(default_factory=list, max_length=20)
    # Stay rules for bookings made in Day; null is no rule.
    min_nights: int | None = Field(default=None, ge=1, le=365)
    max_nights: int | None = Field(default=None, ge=1, le=365)
    buffer_minutes: int | None = Field(default=None, ge=15, le=1440, multiple_of=15)
    min_lead_hours: int | None = Field(default=None, ge=1, le=24 * 30)
    rooms: int | None = None
    beds: int | None = None
    max_guests: int | None = Field(default=None, ge=1, le=50)
    bathrooms: int | None = Field(default=None, ge=1, le=50)
    check_in_hour: int | None = Field(default=None, ge=0, le=23)
    check_out_hour: int | None = Field(default=None, ge=0, le=23)
    late_check_out_hour: int | None = Field(default=None, ge=1, le=23)
    late_check_out_price: Decimal | None = Field(default=None, ge=0, le=10_000_000, decimal_places=2)
    check_in_method: CheckInMethod | None = None
    area_living: float | None = None
    area_total: float | None = None
    check_in_instructions: str | None = None
    check_out_instructions: str | None = None
    parking: str | None = Field(default=None, max_length=500)
    sales_start_date: date | None = None
    house_rules: str | None = None
    nearby: list[NearbyPlace] = Field(default_factory=list, max_length=12)
    wifi_name: str | None = Field(default=None, max_length=255)
    wifi_password: str | None = Field(default=None, max_length=255)


class PropertyResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    company_id: uuid.UUID
    name: str
    internal_name: str
    # The code of the flat's page for guests (/<company>/<code>).
    public_code: str | None = None
    type: PropertyType
    status: PropertyStatus
    rental_mode: RentalMode = RentalMode.DAILY
    description: str | None = None
    source_url: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    address_full: str | None = None
    apartment_number: str | None = None
    entrance: str | None = None
    block: str | None = None
    floor: int | None = None
    complex_name: str | None = None
    city: str | None = None
    floors_total: int | None = None
    map_url: str | None = None
    whatsapp_product_url: str | None = None
    # Read from the product link (wa.me/p/<id>/<phone>): the id Whapi sends a catalogue product by.
    whatsapp_product_id: str | None = None
    video_url: str | None = None
    listing_urls: list[str] = []
    hourly_listing_urls: list[str] = []
    min_nights: int | None = None
    max_nights: int | None = None
    buffer_minutes: int | None = None
    min_lead_hours: int | None = None
    rooms: int | None = None
    beds: int | None = None
    max_guests: int | None = None
    bathrooms: int | None = None
    check_in_hour: int | None = None
    check_out_hour: int | None = None
    late_check_out_hour: int | None = None
    late_check_out_price: float | None = None
    check_in_method: CheckInMethod | None = None
    area_living: float | None = None
    area_total: float | None = None
    check_in_instructions: str | None = None
    check_out_instructions: str | None = None
    parking: str | None = Field(default=None, max_length=500)
    sales_start_date: date | None = None
    house_rules: str | None = None
    nearby: list[NearbyPlace] = []
    wifi_name: str | None = None
    wifi_password: str | None = None
    photos: list["PropertyPhotoResponse"] = Field(default_factory=list)
    created_at: datetime | None = None
    updated_at: datetime | None = None


class PropertyStatusChange(BaseModel):
    # Accept both `target_status` (current) and `status` (legacy tests/clients)
    target_status: PropertyStatus = Field(validation_alias=AliasChoices("target_status", "status"))


class PropertyListResponse(BaseModel):
    items: list[PropertyResponse]
    total: int
    page: int
    per_page: int
    pages: int


# ---------- Photos ----------


class PropertyFactCreate(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    # guest: only for a guest with a confirmed stay (codes, passwords).
    audience: FactAudience = FactAudience.GUEST


class PropertyFactResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    property_id: uuid.UUID
    text: str
    audience: FactAudience
    source: FactSource
    created_at: datetime | None = None


class PropertyPhotoResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    property_id: uuid.UUID
    url: str
    sort_order: int
    is_cover: bool
    caption: str | None = None
    audience: FactAudience = FactAudience.PUBLIC
    # A check-in photo may be a video; where it stands on the guest's booking page.
    kind: MediaKind = MediaKind.PHOTO
    section: GuestMediaSection = GuestMediaSection.PATH
    created_at: datetime | None = None


class PhotoCreate(BaseModel):
    url: str = Field(..., min_length=1, max_length=1024)
    sort_order: int = 0
    is_cover: bool = False
    caption: str | None = Field(default=None, max_length=500)
    # guest: a check-in instruction (the entrance, the lock, the parking).
    audience: FactAudience = FactAudience.PUBLIC


class PhotoCaption(BaseModel):
    # null removes the caption.
    caption: str | None = Field(..., max_length=500)


class PhotoReorder(BaseModel):
    photo_ids: list[uuid.UUID]


# ---------- Amenity ----------


class AmenityCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    icon: str | None = None
    category: AmenityCategory


class AmenityResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    icon: str | None = None
    category: AmenityCategory


class PropertyAmenitiesSet(BaseModel):
    amenity_ids: list[uuid.UUID]


# ---------- Pricing ----------


class PricingConfigCreate(BaseModel):
    base_price: Decimal = Field(..., ge=0)
    hourly_price: Decimal = Field(default=Decimal("0"), ge=0)
    weekend_markup: Decimal = Field(default=Decimal("0"), ge=0)
    default_deposit: Decimal = Field(default=Decimal("0"), ge=0)
    # A stay by the hour has its own deposit; 0 is "not set", not the nightly one.
    hourly_deposit: Decimal = Field(default=Decimal("0"), ge=0)
    extra_adult_price: Decimal = Field(default=Decimal("0"), ge=0)
    extra_child_price: Decimal = Field(default=Decimal("0"), ge=0)
    base_guests: int = Field(default=1, ge=1)
    # Hourly tariffs; left out, the saved ones stay. 0 switches a tariff off, a weekend
    # price of 0 is the weekday one.
    price_3h: Decimal | None = Field(default=None, ge=0)
    price_3h_weekend: Decimal | None = Field(default=None, ge=0)
    price_6h: Decimal | None = Field(default=None, ge=0)
    price_6h_weekend: Decimal | None = Field(default=None, ge=0)
    price_night: Decimal | None = Field(default=None, ge=0)
    price_night_weekend: Decimal | None = Field(default=None, ge=0)
    late_from: time | None = None
    night_to: time | None = None
    night_max_hours: int | None = Field(default=None, ge=1, le=24)

    @model_validator(mode="after")
    def _night_crosses_midnight(self) -> PricingConfigCreate:
        if self.late_from is not None and self.night_to is not None and self.night_to >= self.late_from:
            raise ValueError("Late hours start in the evening, the night ends next morning: night_to before late_from")
        return self


class PropertyOrder(BaseModel):
    """The flats in their order on the chessboard; empty: back to the order by name."""

    property_ids: list[uuid.UUID] = Field(default_factory=list, max_length=500)


class PropertyCostsInput(BaseModel):
    """What the flat costs its subletter.

    Split by whether a guest triggers the spending: rent and utilities are paid
    regardless, cleaning and consumables only when someone stays. The first pair
    decides whether the flat is worth keeping; the second sets the price below
    which selling a night loses money.
    """

    monthly_rent: Decimal = Field(default=Decimal("0"), ge=0)
    monthly_utilities: Decimal = Field(default=Decimal("0"), ge=0)
    cleaning_cost: Decimal = Field(default=Decimal("0"), ge=0)
    consumables_per_night: Decimal = Field(default=Decimal("0"), ge=0)


class PropertyCostsResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, json_encoders={Decimal: float})

    id: uuid.UUID
    property_id: uuid.UUID
    monthly_rent: Decimal
    monthly_utilities: Decimal
    cleaning_cost: Decimal
    consumables_per_night: Decimal


class PricingConfigResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    id: uuid.UUID
    property_id: uuid.UUID
    base_price: Decimal
    hourly_price: Decimal
    weekend_markup: Decimal
    default_deposit: Decimal
    hourly_deposit: Decimal
    extra_adult_price: Decimal
    extra_child_price: Decimal
    base_guests: int
    price_3h: Decimal
    price_3h_weekend: Decimal
    price_6h: Decimal
    price_6h_weekend: Decimal
    price_night: Decimal
    price_night_weekend: Decimal
    late_from: time
    night_to: time
    night_max_hours: int
    created_at: datetime | None = None
    updated_at: datetime | None = None


class SeasonalPriceCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    start_date: date
    end_date: date
    # Accept both `price_per_night` (current) and `price` (legacy tests/clients)
    price_per_night: Decimal = Field(
        ...,
        ge=0,
        validation_alias=AliasChoices("price_per_night", "price"),
    )


class SeasonalPriceResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    id: uuid.UUID
    pricing_config_id: uuid.UUID
    name: str
    start_date: date
    end_date: date
    price_per_night: Decimal
    created_at: datetime | None = None

    @computed_field
    @property
    def price(self) -> Decimal:
        # Backward-compatible mirror for clients expecting `price`.
        return self.price_per_night


class DiscountRuleCreate(BaseModel):
    min_nights: int = Field(..., ge=1)
    discount_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100)
    discount_fixed: Decimal = Field(default=Decimal("0"), ge=0)

    @model_validator(mode="before")
    @classmethod
    def _accept_legacy_shape(cls, data):
        # Backward-compatible input: { type: 'percent'|'fixed', value: number }
        if not isinstance(data, dict):
            return data

        rule_type = data.get("type")
        value = data.get("value")
        if rule_type is None or value is None:
            return data

        if rule_type == "percent":
            data.setdefault("discount_percent", value)
            data.setdefault("discount_fixed", 0)
        elif rule_type == "fixed":
            data.setdefault("discount_fixed", value)
            data.setdefault("discount_percent", 0)
        return data


class DiscountRuleResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    id: uuid.UUID
    pricing_config_id: uuid.UUID
    min_nights: int
    discount_percent: Decimal
    discount_fixed: Decimal
    created_at: datetime | None = None

    @computed_field
    @property
    def type(self) -> str:
        return "percent" if self.discount_percent > 0 else "fixed"

    @computed_field
    @property
    def value(self) -> Decimal:
        return self.discount_percent if self.discount_percent > 0 else self.discount_fixed


# ---------- Audit ----------


class PropertyAuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    property_id: uuid.UUID
    changed_by: uuid.UUID | None = None
    # The person's name for the history; none for a change by an API key or the system.
    changed_by_name: str | None = None
    field_name: str
    old_value: str | None = None
    new_value: str | None = None
    action: AuditAction
    created_at: datetime | None = None


# ---------- Full detail ----------


class PropertyReadinessItem(BaseModel):
    property_id: uuid.UUID
    name: str
    internal_name: str
    status: PropertyStatus
    # Field name -> filled; never the value.
    fields: dict[str, bool]
    empty: list[str]


class PropertyReadinessResponse(BaseModel):
    # Whether the company has any rules for guests (documents, pets, smoking).
    company_facts: bool
    items: list[PropertyReadinessItem]


class PropertySetupItem(BaseModel):
    """What the flats list shows beyond a flat's own fields: its prices and whether its calendars read."""

    property_id: uuid.UUID
    pricing: PricingConfigResponse | None
    # A calendar from a site failed on its last read, so its nights may be sold twice.
    calendar_error: bool


class CompanyFactCreate(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    # public: anyone may hear it; guest: only a guest with a confirmed stay.
    audience: FactAudience = FactAudience.PUBLIC


class CompanyFactResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    text: str
    audience: FactAudience
    source: FactSource
    created_at: datetime | None = None


class PropertyDetailResponse(PropertyResponse):
    photos: list[PropertyPhotoResponse] = []
    amenities: list[AmenityResponse] = []
    pricing: PricingConfigResponse | None = None
    # Every fact, each with its audience; the reader decides who hears which.
    facts: list[PropertyFactResponse] = []
    # The company's rules, which hold in this flat too; the same audiences.
    company_facts: list[CompanyFactResponse] = []


# ---------- Tags ----------


class TagCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    color: str = Field(default="#3B82F6", max_length=20)


class TagUpdate(BaseModel):
    name: str | None = None
    color: str | None = None


class TagResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    company_id: uuid.UUID
    name: str
    color: str
    created_at: datetime | None = None


class TagAssign(BaseModel):
    tag_id: uuid.UUID


class BatchPricingUpdate(BaseModel):
    base_price: Decimal = Field(..., ge=0)


class DayPriceSet(BaseModel):
    """A price for the nights from start_date to the night before end_date (as a stay's)."""

    start_date: date
    end_date: date
    price: Decimal = Field(gt=0, le=Decimal("99999999.99"), decimal_places=2)

    @model_validator(mode="after")
    def _at_least_one_night(self):
        if self.end_date <= self.start_date:
            raise ValueError("end_date must be after start_date")
        return self


class DayPriceResponse(BaseModel):
    date: date
    price: float
