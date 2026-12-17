"""Paid services a host offers guests: decorating the flat for a date, a projector,
a game console. A service is a product of another kind; a guest's request for one is
an ordinary guest order, handled by the host as the minibar's are.

A service covers days, not pieces: once (the arrival day, or today during the stay),
or every night of the stay from today on. The company may have only so many of it for
one night across its flats, and may want it ordered some hours before check-in.
"""

from __future__ import annotations

import enum
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from app.config import settings
from app.domain.booking.entities import Booking
from app.domain.booking.value_objects import BookingSource, BookingStatus, RentalMode
from app.domain.inventory.entities import Product, ProductKind, ServiceDates
from app.domain.inventory.repositories import GuestOrderRepository, ProductRepository
from app.domain.property.repositories import PropertyRepository
from app.domain.property.value_objects import PropertyStatus
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.domain.settings.repositories import CompanySettingsRepository
from app.domain.site.repositories import CompanySiteRepository

_DAY = timedelta(days=1)


class ServiceReason(str, enum.Enum):
    # Past the service's lead time before check-in, or the stay is over.
    TOO_LATE = "too_late"
    # The company's units are all taken on one of its nights.
    TAKEN = "taken"
    # This booking has it already over the same nights.
    ORDERED = "ordered"


_MESSAGES = {
    ServiceReason.TOO_LATE: "It is too late to order {name} for this stay",
    ServiceReason.TAKEN: "{name} is taken for these dates",
    ServiceReason.ORDERED: "{name} is ordered for this stay already",
}


class ServiceUnavailableError(Exception):
    def __init__(self, product: Product, reason: ServiceReason) -> None:
        super().__init__(_MESSAGES[reason].format(name=product.name))
        self.product_id = product.id
        self.reason = reason


def _nights_over(check_in: datetime, check_out: datetime, today: date) -> bool:
    """Nothing left to cover: the departure day has come, as a guest leaving at noon has
    no night for a projector. A stay within one day lasts that day."""
    return today >= check_out.date() and today > check_in.date()


def services_open(booking: Booking, today: date, utc_now: datetime) -> bool:
    """Whether the booking may order services: a hold still live (or a pending booking
    with no expiry), a confirmed or checked-in stay, while it has a night left. Before
    arrival too: the minibar's days and hours do not apply. Never an Airbnb guest:
    Airbnb forbids taking money past the platform."""
    if booking.source == BookingSource.AIRBNB:
        return False
    if booking.status == BookingStatus.PENDING:
        live = booking.expires_at is None or booking.expires_at > utc_now
    else:
        live = booking.status in (BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN)
    return live and not _nights_over(booking.check_in, booking.check_out, today)


def service_span(product: Product, check_in: datetime, check_out: datetime, today: date) -> tuple[date, date, int]:
    """The days a service covers for a stay ordered on `today`, until exclusive, and
    its quantity. Once: the arrival day, or today during the stay. By the night: every
    night from the later of arrival and today until departure; a stay within one day
    counts that day."""
    start = max(check_in.date(), today)
    if not product.per_night:
        return start, start + _DAY, 1
    until = max(check_out.date(), start + _DAY)
    return start, until, (until - start).days


def service_reason(
    product: Product,
    check_in: datetime,
    check_out: datetime,
    now: datetime,
    booked: Sequence[ServiceDates],
    booking_id: uuid.UUID | None = None,
) -> ServiceReason | None:
    """Why the service cannot be ordered now for this stay, or None. `now` is the
    company's wall clock, naive like check-in; `booked`: its dates already counted."""
    if _nights_over(check_in, check_out, now.date()):
        return ServiceReason.TOO_LATE
    if product.lead_hours > 0 and now > check_in - timedelta(hours=product.lead_hours):
        return ServiceReason.TOO_LATE
    start, until, _ = service_span(product, check_in, check_out, now.date())
    near = [d for d in booked if d.product_id == product.id and d.service_from < until and d.service_until > start]
    if booking_id is not None and any(d.booking_id == booking_id for d in near):
        return ServiceReason.ORDERED
    if product.daily_limit is not None:
        day = start
        while day < until:
            if sum(1 for d in near if d.service_from <= day < d.service_until) >= product.daily_limit:
                return ServiceReason.TAKEN
            day += _DAY
    return None


@dataclass
class ServiceOffer:
    """A service as a guest may order it for one stay."""

    product: Product
    service_from: date
    service_until: date
    # Its quantity: the nights it covers, 1 once.
    nights: int
    total: Decimal
    reason: ServiceReason | None

    @property
    def available(self) -> bool:
        return self.reason is None


async def service_offers(
    products: ProductRepository,
    orders: GuestOrderRepository,
    company_id: uuid.UUID,
    check_in: datetime,
    check_out: datetime,
    now: datetime,
    booking_id: uuid.UUID | None = None,
) -> list[ServiceOffer]:
    """The company's active services for a stay, each with why it cannot be ordered;
    one read of what is booked for all of them."""
    found = [p for p in await products.list(company_id) if p.kind == ProductKind.SERVICE and p.is_active]
    if not found:
        return []
    start = max(check_in.date(), now.date())
    booked = await orders.service_dates(company_id, [p.id for p in found], start, max(check_out.date(), start + _DAY))
    offers = []
    for product in found:
        first, until, nights = service_span(product, check_in, check_out, now.date())
        offers.append(
            ServiceOffer(
                product=product,
                service_from=first,
                service_until=until,
                nights=nights,
                total=product.price * nights,
                reason=service_reason(product, check_in, check_out, now, booked, booking_id),
            )
        )
    return offers


class StayServicesService:
    """What a flat's page offers before booking: the company's services for the dates."""

    def __init__(
        self,
        properties: PropertyRepository,
        sites: CompanySiteRepository,
        company_settings: CompanySettingsRepository,
        products: ProductRepository,
        orders: GuestOrderRepository,
    ) -> None:
        self._properties = properties
        self._sites = sites
        self._settings = company_settings
        self._products = products
        self._orders = orders

    async def execute(
        self, flat_code: str, check_in: date, check_out: date, now: datetime | None = None
    ) -> list[ServiceOffer]:
        """LookupError for a flat that does not book from its page: the same answer as
        a wrong code."""
        prop = await self._properties.get_by_public_code(flat_code)
        if prop is None or prop.status != PropertyStatus.ACTIVE or prop.rental_mode == RentalMode.HOURLY:
            raise LookupError("Not found")
        if await self._sites.get(prop.company_id) is None:
            raise LookupError("Not found")
        company = await self._settings.get_by_company(prop.company_id)
        zone = ZoneInfo(company.time_zone if company and company.time_zone else DEFAULT_TIME_ZONE)
        local = (now or datetime.now(tz=ZoneInfo("UTC"))).astimezone(zone).replace(tzinfo=None)
        # As the booking will be made: the flat's hours, or the defaults.
        arrive = datetime.combine(
            check_in, time(settings.DEFAULT_CHECK_IN_HOUR if prop.check_in_hour is None else prop.check_in_hour)
        )
        leave = datetime.combine(
            check_out, time(settings.DEFAULT_CHECK_OUT_HOUR if prop.check_out_hour is None else prop.check_out_hour)
        )
        return await service_offers(self._products, self._orders, prop.company_id, arrive, leave, local)
