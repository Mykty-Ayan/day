"""A guest's minibar order: placed from the guest's page, handled by the host.

The order lives in Day; the page also opens the host's WhatsApp with its text.
The guest pays one of the ways the company takes (its settings): by a Kaspi
invoice the host sends by hand before delivery (new → awaiting_payment → paid,
accepted → delivered), or added to the booking's bill (new → accepted →
delivered on the tab). At delivery the host may still settle it otherwise. The
stock goes down when the order is delivered, not when it is placed: a cancelled
order never touched it. An order of services (guest_services.py) lives the same
life and never touches the stock.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from urllib.parse import quote
from zoneinfo import ZoneInfo

from app.application.inventory.guest_services import (
    ServiceOffer,
    ServiceUnavailableError,
    service_offers,
    service_reason,
    service_span,
    services_open,
)
from app.domain.booking.entities import Booking, BookingAuditLog
from app.domain.booking.repositories import BookingAuditLogRepository, BookingRepository
from app.domain.booking.value_objects import BookingAuditAction, BookingSource, BookingStatus
from app.domain.inventory.entities import (
    MAX_MONEY,
    GuestOrder,
    GuestOrderItem,
    MovementKind,
    OrderBilling,
    OrderPayment,
    OrderPaymentStatus,
    OrderStatus,
    Product,
    ProductKind,
    StockMovement,
)
from app.domain.inventory.repositories import GuestOrderRepository, ProductRepository, StockMovementRepository
from app.domain.property.repositories import PropertyRepository
from app.domain.settings.entities import DEFAULT_TIME_ZONE, CompanySettings
from app.domain.settings.repositories import CompanySettingsRepository
from app.domain.site.repositories import CompanySiteRepository

MAX_LINES = 30
MAX_PER_LINE = 20
# Orders a booking may place in an hour: more is a stuck button or someone playing.
MAX_PER_HOUR = 5
# A repeat of the same cart within this many seconds is the same order sent twice.
REPEAT_SECONDS = 60

_TEXT = {
    "ru": ("Заказ №{number}, кв. {flat}:", "Итого: {total}", "Комментарий: {note}"),
    "kz": ("Тапсырыс №{number}, пәтер {flat}:", "Барлығы: {total}", "Түсініктеме: {note}"),
    "en": ("Order #{number}, flat {flat}:", "Total: {total}", "Note: {note}"),
}


# Not yet delivered nor cancelled: the host may still deliver or cancel it.
_OPEN = {OrderStatus.NEW, OrderStatus.AWAITING_PAYMENT, OrderStatus.ACCEPTED}


class MinibarClosedError(Exception):
    """The booking is outside the minibar's days, or not live."""


class MinibarAfterHoursError(MinibarClosedError):
    """Outside the company's minibar hours."""


class ServicesClosedError(MinibarClosedError):
    """The booking may not order services (guest_services.services_open)."""


class OutOfStockError(Exception):
    pass


class TooManyOrdersError(Exception):
    pass


def minibar_open(booking: Booking, today: date) -> bool:
    """From the arrival day to the departure day, for a confirmed or checked-in stay.
    Never for an Airbnb guest: Airbnb forbids taking money past the platform."""
    if booking.status not in (BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN):
        return False
    if booking.source == BookingSource.AIRBNB:
        return False
    return booking.check_in.date() <= today <= booking.check_out.date()


def billings(company: CompanySettings | None) -> list[OrderBilling]:
    """The ways the company takes, the invoice first; a company without settings
    takes the invoice, as a new one does."""
    company = company or CompanySettings()
    ways = [OrderBilling.INVOICE] if company.minibar_invoice else []
    return ways + ([OrderBilling.BOOKING] if company.minibar_on_booking else [])


def _money(amount: Decimal) -> str:
    return f"{amount:,.0f}".replace(",", " ") + " ₸"


@dataclass
class PlacedOrder:
    order: GuestOrder
    flat_name: str
    # wa.me with the order's text; None when the company gave no WhatsApp number.
    whatsapp_url: str | None
    # The same order sent again (a double tap, a retry): the one already made, told once.
    repeated: bool = False


class GuestOrderService:
    def __init__(
        self,
        orders: GuestOrderRepository,
        products: ProductRepository,
        movements: StockMovementRepository,
        bookings: BookingRepository,
        properties: PropertyRepository,
        sites: CompanySiteRepository,
        company_settings: CompanySettingsRepository,
        audit: BookingAuditLogRepository | None = None,
    ) -> None:
        self._audit = audit
        self._orders = orders
        self._products = products
        self._movements = movements
        self._bookings = bookings
        self._properties = properties
        self._sites = sites
        self._settings = company_settings

    async def menu(self, company_id: uuid.UUID) -> list[Product]:
        """What a guest may order: active goods with something left."""
        return [
            p for p in await self._products.list(company_id)
            if p.kind == ProductKind.GOODS and p.is_active and p.stock > 0
        ]

    async def place(
        self,
        code: str,
        lines: Sequence[tuple[uuid.UUID, int]],
        note: str | None,
        language: str = "ru",
        now: datetime | None = None,
        billing: OrderBilling | None = None,
    ) -> PlacedOrder:
        """`billing` None: the company's first way (one way on: that one)."""
        booking = await self._bookings.get_by_guest_code(code) if len(code) == 16 else None
        if booking is None:
            raise LookupError("Not found")
        company = await self._settings.get_by_company(booking.company_id)
        zone = ZoneInfo(company.time_zone if company and company.time_zone else DEFAULT_TIME_ZONE)
        local = (now or datetime.now(tz=ZoneInfo("UTC"))).astimezone(zone)
        utc_now = (now or datetime.now(tz=ZoneInfo("UTC"))).astimezone(ZoneInfo("UTC")).replace(tzinfo=None)
        catalogue = {p.id: p for p in await self._products.list(booking.company_id)}
        kinds = {catalogue[pid].kind for pid, _ in lines if pid in catalogue}
        if len(kinds) > 1:
            raise ValueError("An order holds goods or services, not both")
        services = kinds == {ProductKind.SERVICE}
        if services:
            if not services_open(booking, local.date(), utc_now):
                raise ServicesClosedError("Services are not ordered for this booking")
        elif not minibar_open(booking, local.date()):
            raise MinibarClosedError("The minibar takes orders during the stay")
        elif not (company or CompanySettings()).minibar_takes_orders(local.time().replace(tzinfo=None)):
            raise MinibarAfterHoursError("The minibar takes no orders at this hour")
        ways = billings(company)
        if billing is None:
            billing = ways[0]
        elif billing not in ways:
            raise ValueError("The company does not take this way of paying")
        if not 0 < len(lines) <= MAX_LINES:
            raise ValueError(f"An order has 1 to {MAX_LINES} lines")
        wanted: dict[uuid.UUID, int] = {}
        for product_id, quantity in lines:
            if not 0 < quantity <= MAX_PER_LINE:
                raise ValueError(f"A line has 1 to {MAX_PER_LINE} pieces")
            wanted[product_id] = wanted.get(product_id, 0) + quantity
        note = (note or "").strip() or None
        # One booking's orders one at a time, to the transaction's end: a double tap
        # waits for the first and then finds it.
        await self._orders.hold(booking.id)
        cart = sorted(wanted.items())
        for prior in await self._orders.recent_new(booking.id, utc_now - timedelta(seconds=REPEAT_SECONDS)):
            # A service was asked for once; the order holds its nights.
            if prior.guest_note == note and sorted(
                (i.product_id, 1 if i.is_service else i.quantity) for i in prior.items
            ) == cart:
                return await self._placed(booking, prior, language, repeated=True)
        if await self._orders.count_since(booking.id, utc_now - timedelta(hours=1)) >= MAX_PER_HOUR:
            raise TooManyOrdersError("Too many orders in an hour")

        if services:
            items = await self._service_items(booking, wanted, catalogue, local.replace(tzinfo=None))
        else:
            items = []
            for product_id, quantity in wanted.items():
                # The booking's own company only; the price is the server's, never the page's.
                product = await self._products.get(booking.company_id, product_id)
                if product is None or not product.is_active or product.archived_at is not None:
                    raise ValueError("No such product")
                if not 0 < quantity <= MAX_PER_LINE:
                    raise ValueError(f"A line has 1 to {MAX_PER_LINE} pieces")
                if product.stock < quantity:
                    raise OutOfStockError(f"Not enough {product.name}: {max(product.stock, 0)} left")
                items.append(
                    GuestOrderItem(product_id=product.id, name=product.name, price=product.price, quantity=quantity)
                )
        total = sum((i.price * i.quantity for i in items), Decimal(0))
        # The column is Numeric(12, 2): a larger total would come back as a 500.
        if total > MAX_MONEY:
            raise ValueError("The order's total is too large")
        order = await self._orders.add(
            GuestOrder(
                company_id=booking.company_id,
                booking_id=booking.id,
                property_id=booking.property_id,
                total=total,
                items=items,
                billing=billing,
                guest_note=note,
            )
        )
        return await self._placed(booking, order, language)

    async def _staff_booking(
        self, company_id: uuid.UUID, booking_id: uuid.UUID, now: datetime | None
    ) -> tuple[Booking, datetime, datetime]:
        """The company's booking, with the company's wall clock (naive) and UTC now.
        `get_by_id` does not scope by company: another company's booking is not found."""
        booking = await self._bookings.get_by_id(booking_id)
        if booking is None or booking.company_id != company_id:
            raise LookupError("Booking not found")
        company = await self._settings.get_by_company(company_id)
        zone = ZoneInfo(company.time_zone if company and company.time_zone else DEFAULT_TIME_ZONE)
        moment = now or datetime.now(tz=ZoneInfo("UTC"))
        utc = moment.astimezone(ZoneInfo("UTC")).replace(tzinfo=None)
        return booking, moment.astimezone(zone).replace(tzinfo=None), utc

    async def offers_for_booking(
        self, company_id: uuid.UUID, booking_id: uuid.UUID, now: datetime | None = None
    ) -> list[ServiceOffer]:
        """The services the host may add to this booking, each with why not; none when the
        booking may order none."""
        booking, local, utc_now = await self._staff_booking(company_id, booking_id, now)
        if not services_open(booking, local.date(), utc_now):
            return []
        return await service_offers(
            self._products, self._orders, company_id, booking.check_in, booking.check_out, local, booking.id
        )

    async def place_by_staff(
        self,
        company_id: uuid.UUID,
        booking_id: uuid.UUID,
        product_ids: Sequence[uuid.UUID],
        by: uuid.UUID | None,
        billing: OrderBilling | None = None,
        now: datetime | None = None,
    ) -> GuestOrder:
        """A host's staff adds services to a booking, as the host's own order: confirmed
        at once, as `accept` leaves a guest's. Services only; the refusals are the guest's.
        No hourly limit nor repeat lookup: a second identical call is refused as `ordered`."""
        booking, local, utc_now = await self._staff_booking(company_id, booking_id, now)
        wanted = {pid: 1 for pid in dict.fromkeys(product_ids)}
        if not 0 < len(wanted) <= MAX_LINES:
            raise ValueError(f"An order has 1 to {MAX_LINES} lines")
        catalogue = {p.id: p for p in await self._products.list(company_id)}
        if any(pid not in catalogue or catalogue[pid].kind != ProductKind.SERVICE for pid in wanted):
            raise ValueError("No such service")
        if not services_open(booking, local.date(), utc_now):
            raise ServicesClosedError("Services are not ordered for this booking")
        ways = billings(await self._settings.get_by_company(company_id))
        if billing is None:
            billing = ways[0]
        elif billing not in ways:
            raise ValueError("The company does not take this way of paying")
        await self._orders.hold(booking.id)
        items = await self._service_items(booking, wanted, catalogue, local)
        total = sum((i.price * i.quantity for i in items), Decimal(0))
        if total > MAX_MONEY:
            raise ValueError("The order's total is too large")
        order = await self._orders.add(
            GuestOrder(
                company_id=company_id, booking_id=booking.id, property_id=booking.property_id, total=total,
                items=items, billing=billing,
            )
        )
        # Written new and moved in the same transaction, as `accept` moves a guest's.
        order.accepted_at = utc_now
        order.status = OrderStatus.AWAITING_PAYMENT if billing == OrderBilling.INVOICE else OrderStatus.ACCEPTED
        order = await self._move(company_id, order.id, {OrderStatus.NEW}, order, None)
        if self._audit is not None:
            await self._audit.create(
                BookingAuditLog(
                    booking_id=booking.id,
                    changed_by=by,
                    field_name="service_order",
                    new_value=", ".join(i.label for i in order.items),
                    action=BookingAuditAction.UPDATE,
                )
            )
        return order

    async def _service_items(
        self, booking: Booking, wanted: dict[uuid.UUID, int], catalogue: dict[uuid.UUID, Product], now: datetime
    ) -> list[GuestOrderItem]:
        """A line per service, covering its days; ServiceUnavailableError when one cannot
        be had. `now` is the company's wall clock."""
        for product_id, quantity in wanted.items():
            product = catalogue.get(product_id)
            if product is None or not product.is_active:
                raise ValueError("No such product")
            if quantity != 1:
                raise ValueError("A service is ordered once: its nights are counted by the stay")
        ids = sorted(wanted)
        # Two guests racing for the last unit: the second counts once the first is written.
        await self._products.lock(booking.company_id, ids)
        start = max(booking.check_in.date(), now.date())
        end = max(booking.check_out.date(), start + timedelta(days=1))
        booked = await self._orders.service_dates(booking.company_id, ids, start, end)
        items = []
        for product_id in ids:
            product = catalogue[product_id]
            reason = service_reason(product, booking.check_in, booking.check_out, now, booked, booking.id)
            if reason is not None:
                raise ServiceUnavailableError(product, reason)
            first, until, nights = service_span(product, booking.check_in, booking.check_out, now.date())
            items.append(
                GuestOrderItem(
                    product_id=product.id, name=product.name, price=product.price, quantity=nights,
                    service_from=first, service_until=until,
                )
            )
        return items

    async def _placed(self, booking, order: GuestOrder, language: str, repeated: bool = False) -> PlacedOrder:
        prop = await self._properties.get_by_id(booking.property_id)
        flat = prop.name if prop and prop.company_id == booking.company_id else ""
        site = await self._sites.get(booking.company_id)
        url = None
        if site is not None and site.whatsapp:
            head, total, comment = _TEXT.get(language, _TEXT["ru"])
            text = "\n".join(
                [head.format(number=order.number, flat=flat)]
                + [f"• {i.label} — {_money(i.price * i.quantity)}" for i in order.items]
                + [total.format(total=_money(order.total))]
                + ([comment.format(note=order.guest_note)] if order.guest_note else [])
            )
            url = f"https://wa.me/{''.join(c for c in site.whatsapp if c.isdigit())}?text={quote(text)}"
        return PlacedOrder(order=order, flat_name=flat, whatsapp_url=url, repeated=repeated)

    async def list(self, company_id: uuid.UUID, *, status: OrderStatus | None = None) -> Sequence[GuestOrder]:
        return await self._orders.list(company_id, status=status)

    async def cancel_by_guest(self, code: str, number: int) -> PlacedOrder:
        """The guest calls off their own order, while it waits for the host or for
        the invoice's payment and nothing is paid. LookupError for another booking's
        order or a wrong code; ValueError when it is past that."""
        booking = await self._bookings.get_by_guest_code(code) if len(code) == 16 else None
        if booking is None:
            raise LookupError("Not found")
        found = [o for o in await self._orders.list_for_booking(booking.company_id, booking.id) if o.number == number]
        if not found:
            raise LookupError("Order not found")
        order = found[0]
        if order.payment_status is not None:
            raise ValueError("The order is paid or on the tab")
        order.status, order.cancelled_at = OrderStatus.CANCELLED, datetime.utcnow()
        moved = await self._orders.move(
            booking.company_id, order.id, {OrderStatus.NEW, OrderStatus.AWAITING_PAYMENT}, order, None
        )
        if moved is None:
            raise ValueError("The host has the order on its way")
        prop = await self._properties.get_by_id(booking.property_id)
        flat = prop.name if prop and prop.company_id == booking.company_id else ""
        return PlacedOrder(order=moved, flat_name=flat, whatsapp_url=None)

    async def list_for_booking(self, company_id: uuid.UUID, booking_id: uuid.UUID) -> Sequence[GuestOrder]:
        return await self._orders.list_for_booking(company_id, booking_id)

    async def accept(self, company_id: uuid.UUID, order_id: uuid.UUID, by: uuid.UUID | None) -> GuestOrder:
        """Confirmed: by invoice it now waits for the guest's payment; on the
        booking's bill it goes straight on its way."""
        order = await self._get(company_id, order_id)
        was = order.payment_status
        order.accepted_at = datetime.utcnow()
        order.status = OrderStatus.AWAITING_PAYMENT if order.billing == OrderBilling.INVOICE else OrderStatus.ACCEPTED
        return await self._move(company_id, order_id, {OrderStatus.NEW}, order, was)

    async def invoiced(self, company_id: uuid.UUID, order_id: uuid.UUID, by: uuid.UUID | None) -> GuestOrder:
        """The host sent the Kaspi invoice (by hand: Kaspi Pay has no API); the
        guest's page says it is in their Kaspi app."""
        order = await self._get(company_id, order_id)
        was = order.payment_status
        order.invoiced_at, order.handled_by = datetime.utcnow(), by
        return await self._move(company_id, order_id, {OrderStatus.AWAITING_PAYMENT}, order, was)

    async def cancel(self, company_id: uuid.UUID, order_id: uuid.UUID, by: uuid.UUID | None) -> GuestOrder:
        order = await self._get(company_id, order_id)
        was = order.payment_status
        order.status, order.cancelled_at, order.handled_by = OrderStatus.CANCELLED, datetime.utcnow(), by
        return await self._move(company_id, order_id, _OPEN, order, was)

    async def deliver(
        self,
        company_id: uuid.UUID,
        order_id: uuid.UUID,
        payment: OrderPayment | None,
        by: uuid.UUID | None,
        on_tab: bool = True,
    ) -> GuestOrder:
        """Delivered: paid at the door (`payment`, how) or on the guest's tab (None),
        whatever way was chosen when ordering — the host settles it as it went;
        with neither (`on_tab` False) the order must be paid already. An order
        already paid by its invoice stays paid as it was. A sale per line, in the
        same transaction. The stock may go below zero — the goods are with the
        guest; the purchase was not recorded."""
        order = await self._get(company_id, order_id)
        was = order.payment_status
        if was != OrderPaymentStatus.PAID and payment is None and not on_tab:
            raise ValueError("The order is not paid: say how it was settled")
        now = datetime.utcnow()
        order.status, order.delivered_at, order.handled_by = OrderStatus.DELIVERED, now, by
        if order.payment_status != OrderPaymentStatus.PAID:
            order.payment_method = payment
            order.payment_status = OrderPaymentStatus.PAID if payment else OrderPaymentStatus.ON_BOOKING
            order.paid_at = now if payment else None
        delivered = await self._move(company_id, order_id, _OPEN, order, was)
        # A service was never in stock.
        for item in (i for i in delivered.items if not i.is_service):
            await self._movements.add(
                StockMovement(
                    company_id=company_id,
                    product_id=item.product_id,
                    kind=MovementKind.SALE,
                    quantity=-item.quantity,
                    order_id=delivered.id,
                    note=f"№{delivered.number}",
                    created_by=by,
                )
            )
        return delivered

    async def mark_paid(
        self, company_id: uuid.UUID, order_id: uuid.UUID, payment: OrderPayment, by: uuid.UUID | None
    ) -> GuestOrder:
        """The guest paid: the invoice of an order awaiting payment (it goes on its
        way), or an order delivered on the tab."""
        order = await self._get(company_id, order_id)
        was = order.payment_status
        if order.status == OrderStatus.AWAITING_PAYMENT:
            order.status, allowed = OrderStatus.ACCEPTED, {OrderStatus.AWAITING_PAYMENT}
        elif order.payment_status == OrderPaymentStatus.ON_BOOKING:
            allowed = {OrderStatus.DELIVERED}
        else:
            raise ValueError("The order is not awaiting payment nor on the tab")
        order.payment_status, order.payment_method, order.paid_at = OrderPaymentStatus.PAID, payment, datetime.utcnow()
        order.handled_by = by
        return await self._move(company_id, order_id, allowed, order, was)

    async def _get(self, company_id: uuid.UUID, order_id: uuid.UUID) -> GuestOrder:
        order = await self._orders.get(company_id, order_id)
        if order is None:
            raise LookupError("Order not found")
        return order

    async def _move(
        self,
        company_id: uuid.UUID,
        order_id: uuid.UUID,
        allowed: set[OrderStatus],
        order: GuestOrder,
        was: OrderPaymentStatus | None,
    ) -> GuestOrder:
        """Write the step if the order is still in `allowed` and its payment is still
        `was`, as read: a payment another hand recorded meanwhile is never lost."""
        moved = await self._orders.move(company_id, order_id, allowed, order, was)
        if moved is None:
            raise ValueError("The order is not in a state for this")
        return moved
