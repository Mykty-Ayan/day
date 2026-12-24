"""A flat's page for guests: what it is, what a night costs and which nights are free.

Opened by a link with no sign-in, so only what a listing shows: no internal name
(it often holds the flat's number), address, entrance, codes, Wi-Fi, check-in
instructions or check-in photos. Only an active flat has a page.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from app.application.booking.ical_export import blocked_nights
from app.application.booking.price_calculator import NightRate, nightly_rates
from app.config import settings
from app.domain.booking.repositories import BookingRepository
from app.domain.booking.value_objects import BookingStatus, RentalMode
from app.domain.property.entities import Amenity, PricingConfig, Property
from app.domain.property.repositories import (
    AmenityRepository,
    DayPriceRepository,
    PricingConfigRepository,
    PropertyPhotoRepository,
    PropertyRepository,
    SeasonalPriceRepository,
)
from app.domain.property.value_objects import FactAudience, PropertyStatus
from app.domain.settings.entities import DEFAULT_WEEKEND_NIGHTS
from app.domain.settings.repositories import CompanySettingsRepository

# A cancelled booking and one that left early (completed) hold no night, as a new
# booking finds them.
_FREES_NIGHTS = {BookingStatus.CANCELLED, BookingStatus.COMPLETED}


@dataclass
class PublicNight:
    date: date
    price: Decimal
    free: bool


@dataclass
class PublicStay:
    property: Property
    photos: list[str]
    amenities: list[Amenity]
    pricing: PricingConfig | None
    nights: list[PublicNight]
    # The ways the flat is let and priced: by the night, by the hour.
    by_night: bool = False
    # The company's weekend nights (Monday 0): the weekend prices are for them.
    weekend_nights: tuple[int, ...] = DEFAULT_WEEKEND_NIGHTS


class GetPublicStayService:
    def __init__(
        self,
        property_repo: PropertyRepository,
        photo_repo: PropertyPhotoRepository,
        amenity_repo: AmenityRepository,
        pricing_repo: PricingConfigRepository,
        seasonal_repo: SeasonalPriceRepository,
        day_price_repo: DayPriceRepository,
        booking_repo: BookingRepository,
        settings_repo: CompanySettingsRepository | None = None,
    ) -> None:
        self._properties = property_repo
        self._photos = photo_repo
        self._amenities = amenity_repo
        self._pricing = pricing_repo
        self._seasonal = seasonal_repo
        self._day_prices = day_price_repo
        self._bookings = booking_repo
        # The company's weekend nights for the prices shown; without it, Friday and Saturday.
        self._settings = settings_repo

    async def execute(self, code: str, date_from: date, date_to: date) -> PublicStay:
        """The flat behind the code, with its nights in [date_from, date_to)."""
        prop = await self._properties.get_by_public_code(code)
        if prop is None or prop.status != PropertyStatus.ACTIVE:
            raise ValueError("Not found")

        photos = sorted(
            (p for p in await self._photos.list_by_property(prop.id) if p.audience == FactAudience.PUBLIC),
            key=lambda p: (not p.is_cover, p.sort_order),
        )
        pricing = await self._pricing.get_by_property(prop.id)
        # The guest pages sell nights only (the owner's decision of 27 Nov 2026): hours go
        # through the host and the CRM's personal links, never a price on the flat's page.
        by_night = bool(pricing) and prop.rental_mode != RentalMode.HOURLY and pricing.base_price > 0
        company = await self._settings.get_by_company(prop.company_id) if self._settings else None
        weekend = company.weekend_nights if company else DEFAULT_WEEKEND_NIGHTS
        return PublicStay(
            property=prop,
            photos=[p.url for p in photos],
            amenities=await self._amenities.get_property_amenities(prop.id),
            pricing=pricing,
            nights=await self._nights(prop, pricing, date_from, date_to, weekend) if by_night else [],
            by_night=by_night,
            weekend_nights=weekend,
        )

    async def _nights(
        self, prop: Property, pricing: PricingConfig, date_from: date, date_to: date, weekend: tuple[int, ...]
    ) -> list[PublicNight]:
        return await public_nights(
            prop, pricing, self._seasonal, self._day_prices, self._bookings, date_from, date_to, weekend
        )


async def public_nights(
    prop: Property,
    pricing: PricingConfig,
    seasonal_repo: SeasonalPriceRepository,
    day_price_repo: DayPriceRepository,
    bookings: BookingRepository,
    date_from: date,
    date_to: date,
    weekend: tuple[int, ...],
) -> list[PublicNight]:
    """Each night in [date_from, date_to) with its price and whether it is free: the flat's
    page and the company's search by dates show the same prices and the same free nights."""
    count = (date_to - date_from).days
    seasonals = await seasonal_repo.list_by_pricing_config(pricing.id)
    calendar = {p.date: p.price for p in await day_price_repo.list_for_property(prop.id, date_from, date_to)}
    rates: list[NightRate] = nightly_rates(pricing, seasonals, calendar, date_from, count, weekend)
    taken = await taken_nights(bookings, prop, date_from, date_to)
    return [PublicNight(rate.date, rate.price, rate.date not in taken) for rate in rates]


async def taken_nights(bookings: BookingRepository, prop: Property, date_from: date, date_to: date) -> set[date]:
    """The flat's taken nights in [date_from, date_to), by its own hours, as a booking
    finds them and as the iCal feed tells the platforms: night D runs from D at check-in
    time to D+1 at check-out time, and an hourly booking holds the night it falls in."""
    start = datetime.combine(date_from - timedelta(days=1), time.min)
    end = datetime.combine(date_to + timedelta(days=1), time.min)
    stays = [
        booking
        for booking in await bookings.list_by_property_date_range(prop.id, start, end, company_id=prop.company_id)
        if booking.status not in _FREES_NIGHTS
    ]
    blocks = await bookings.list_blocks(prop.id, date_from - timedelta(days=1), date_to + timedelta(days=1))
    taken: set[date] = set()
    for first, last in blocked_nights(
        stays,
        settings.DEFAULT_CHECK_IN_HOUR if prop.check_in_hour is None else prop.check_in_hour,
        settings.DEFAULT_CHECK_OUT_HOUR if prop.check_out_hour is None else prop.check_out_hour,
        blocks=blocks,
    ):
        # Only the days asked for: closed nights may run for years past them.
        taken.update(_days(max(first, date_from), min(last, date_to)))
    return taken


def _days(first: date, end: date) -> list[date]:
    return [date.fromordinal(n) for n in range(first.toordinal(), end.toordinal())]
