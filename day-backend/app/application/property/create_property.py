from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from app.config import settings
from app.domain.booking.value_objects import RentalMode
from app.domain.property.entities import Property, PropertyAuditLog
from app.domain.property.repositories import PropertyAuditLogRepository, PropertyRepository
from app.domain.property.value_objects import AuditAction, CheckInMethod, PropertyStatus, PropertyType


def check_turnover_hours(check_in_hour: int | None, check_out_hour: int | None) -> None:
    """Refuse hours under which back-to-back stays overlap; an empty hour is the company default."""
    into = settings.DEFAULT_CHECK_IN_HOUR if check_in_hour is None else check_in_hour
    out = settings.DEFAULT_CHECK_OUT_HOUR if check_out_hour is None else check_out_hour
    if out > into:
        raise ValueError("Check-out hour must not be later than the check-in hour")


def check_late_check_out(check_out_hour: int | None, late_hour: int | None, late_price: Decimal | None) -> None:
    """Refuse a late check-out that is not later than check-out, or a price with no hour to sell."""
    if late_hour is None:
        if late_price is not None:
            raise ValueError("A late check-out price needs its hour")
        return
    out = settings.DEFAULT_CHECK_OUT_HOUR if check_out_hour is None else check_out_hour
    if late_hour <= out:
        raise ValueError("A late check-out must be later than the check-out hour")


def check_stay_nights(min_nights: int | None, max_nights: int | None) -> None:
    """Refuse a most-nights rule below the fewest-nights one: no stay could pass both."""
    if min_nights is not None and max_nights is not None and max_nights < min_nights:
        raise ValueError("max_nights must not be below min_nights")


def check_listing_kinds(listing_urls: list[str], hourly_listing_urls: list[str]) -> None:
    """Refuse a link that is both a nightly and an hourly listing: the CRM tells the
    guest's stay by the list their link is in."""
    both = set(listing_urls) & set(hourly_listing_urls)
    if both:
        raise ValueError(f"A listing link cannot be both nightly and hourly: {sorted(both)[0]}")


@dataclass
class CreatePropertyInput:
    company_id: uuid.UUID
    name: str
    internal_name: str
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
    complex_name: str | None = None
    city: str | None = None
    floors_total: int | None = None
    map_url: str | None = None
    whatsapp_product_url: str | None = None
    video_url: str | None = None
    listing_urls: list[str] = field(default_factory=list)
    hourly_listing_urls: list[str] = field(default_factory=list)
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
    check_in_method: CheckInMethod | None = None
    area_living: float | None = None
    area_total: float | None = None
    check_in_instructions: str | None = None
    check_out_instructions: str | None = None
    parking: str | None = None
    sales_start_date: date | None = None
    nearby: list[dict] = field(default_factory=list)
    late_check_out_hour: int | None = None
    late_check_out_price: Decimal | None = None
    house_rules: str | None = None
    wifi_name: str | None = None
    wifi_password: str | None = None
    # Set from the authenticated caller; a service key attributes the change
    # to the operator who issued it.
    changed_by: uuid.UUID | None = None


class CreatePropertyService:
    def __init__(
        self,
        property_repo: PropertyRepository,
        audit_repo: PropertyAuditLogRepository,
    ) -> None:
        self._property_repo = property_repo
        self._audit_repo = audit_repo

    async def execute(self, inp: CreatePropertyInput) -> Property:
        check_turnover_hours(inp.check_in_hour, inp.check_out_hour)
        check_late_check_out(inp.check_out_hour, inp.late_check_out_hour, inp.late_check_out_price)
        check_stay_nights(inp.min_nights, inp.max_nights)
        check_listing_kinds(inp.listing_urls, inp.hourly_listing_urls)
        if await self._property_repo.exists_internal_name(
            inp.company_id, inp.internal_name
        ):
            raise ValueError(
                f"Property with internal name '{inp.internal_name}' already exists"
            )

        prop = Property(
            id=uuid.uuid4(),
            company_id=inp.company_id,
            name=inp.name,
            internal_name=inp.internal_name,
            type=inp.type,
            status=PropertyStatus.NEW,
            rental_mode=inp.rental_mode,
            description=inp.description,
            source_url=inp.source_url,
            latitude=inp.latitude,
            longitude=inp.longitude,
            address_full=inp.address_full,
            apartment_number=inp.apartment_number,
            entrance=inp.entrance,
            block=inp.block,
            floor=inp.floor,
            complex_name=inp.complex_name,
            city=inp.city,
            floors_total=inp.floors_total,
            map_url=inp.map_url,
            whatsapp_product_url=inp.whatsapp_product_url,
            video_url=inp.video_url,
            listing_urls=list(inp.listing_urls),
            hourly_listing_urls=list(inp.hourly_listing_urls),
            min_nights=inp.min_nights,
            max_nights=inp.max_nights,
            buffer_minutes=inp.buffer_minutes,
            min_lead_hours=inp.min_lead_hours,
            rooms=inp.rooms,
            beds=inp.beds,
            max_guests=inp.max_guests,
            bathrooms=inp.bathrooms,
            check_in_hour=inp.check_in_hour,
            check_out_hour=inp.check_out_hour,
            check_in_method=inp.check_in_method,
            area_living=inp.area_living,
            area_total=inp.area_total,
            check_in_instructions=inp.check_in_instructions,
            check_out_instructions=inp.check_out_instructions,
            parking=inp.parking,
            sales_start_date=inp.sales_start_date,
            nearby=list(inp.nearby),
            late_check_out_hour=inp.late_check_out_hour,
            late_check_out_price=inp.late_check_out_price,
            house_rules=inp.house_rules,
            wifi_name=inp.wifi_name,
            wifi_password=inp.wifi_password,
        )

        saved = await self._property_repo.save(prop)

        await self._audit_repo.save(
            PropertyAuditLog(
                property_id=saved.id,
                changed_by=inp.changed_by,
                field_name="*",
                old_value=None,
                new_value=None,
                action=AuditAction.CREATE,
            )
        )

        return saved
