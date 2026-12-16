"""The minibar's goods: one stock for the whole company, kept as a log of movements."""

from __future__ import annotations

import enum
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import Decimal

# The ceiling of a Numeric(12, 2) column, as for payments.
MAX_MONEY = Decimal("9999999999.99")


class MovementKind(str, enum.Enum):
    PURCHASE = "purchase"  # + bought in; also an expense
    SALE = "sale"  # − delivered to a guest
    WRITEOFF = "writeoff"  # − broken, expired, drunk by the staff
    ADJUST = "adjust"  # ± a count that differs from the log


class ProductKind(str, enum.Enum):
    GOODS = "goods"  # the minibar's: kept in stock, delivered
    # Something the host does or lends for a stay (decorating the flat, a projector): no stock,
    # covers dates, may be limited per night across the company's flats.
    SERVICE = "service"


@dataclass
class Product:
    company_id: uuid.UUID
    name: str
    price: Decimal
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    # Set on creation, never changed: orders and the stock's log read it.
    kind: ProductKind = ProductKind.GOODS
    # A service's price is for each night of the stay, not once.
    per_night: bool = False
    # How many of a service the company has for one night, across its flats; None: no limit.
    daily_limit: int | None = None
    # A service is ordered at least this many hours before check-in; 0: any time.
    lead_hours: int = 0
    category: str = ""
    description: str | None = None
    photo_url: str | None = None
    # An inactive product stays in the stock and leaves the guest's menu.
    is_active: bool = True
    sort_order: int = 0
    # Below this stock the product goes on the list of what to buy; None: no threshold.
    par_level: int | None = None
    created_at: datetime | None = None
    # Archived, never deleted: orders and the stock's log point at it.
    archived_at: datetime | None = None
    # The sum of its movements; filled by the repository on reading.
    stock: int = 0

    @property
    def to_buy(self) -> int:
        """How many are missing up to the threshold; 0 without one or at it."""
        return max(self.par_level - self.stock, 0) if self.par_level is not None else 0


@dataclass
class StockMovement:
    company_id: uuid.UUID
    product_id: uuid.UUID
    kind: MovementKind
    # Signed: + in, − out. Never 0.
    quantity: int
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    unit_cost: Decimal | None = None
    order_id: uuid.UUID | None = None
    expense_id: uuid.UUID | None = None
    note: str | None = None
    created_by: uuid.UUID | None = None
    created_at: datetime | None = None


class OrderStatus(str, enum.Enum):
    NEW = "new"
    # Confirmed, to be paid by the invoice the host sends; delivered after payment.
    AWAITING_PAYMENT = "awaiting_payment"
    # Confirmed and on its way.
    ACCEPTED = "accepted"
    DELIVERED = "delivered"
    CANCELLED = "cancelled"


class OrderBilling(str, enum.Enum):
    """How the guest chose to pay when ordering, from the ways the company takes."""

    # The host sends a Kaspi invoice to the guest's phone; delivered once paid.
    INVOICE = "invoice"
    # Added to the booking's bill, paid with the stay before check-out.
    BOOKING = "booking"


class OrderPaymentStatus(str, enum.Enum):
    """Set at delivery: paid at the door, or on the guest's tab to be paid later."""

    PAID = "paid"
    ON_BOOKING = "on_booking"


class OrderPayment(str, enum.Enum):
    """How the guest paid the order: apart from the booking's money."""

    CASH = "cash"
    CARD = "card"
    TRANSFER = "transfer"
    # The Kaspi invoice the host sent to the guest's phone.
    KASPI = "kaspi"


@dataclass
class GuestOrderItem:
    product_id: uuid.UUID
    # The name and the price when ordered: a later change does not rewrite the order.
    name: str
    price: Decimal
    quantity: int
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    # The days a service covers, until exclusive as a check-out; both None for goods.
    # Set when ordered: moving the booking's dates later does not move them.
    service_from: date | None = None
    service_until: date | None = None

    @property
    def is_service(self) -> bool:
        return self.service_from is not None

    @property
    def label(self) -> str:
        """The line as the guest, the host and the bot read it."""
        if self.service_from is None:
            return f"{self.name} × {self.quantity}" if self.quantity > 1 else self.name
        # One day (a service once, or by the night for one night): the day alone.
        if self.service_until - self.service_from <= timedelta(days=1):
            return f"{self.name}, {self.service_from:%d.%m}"
        return f"{self.name}, {self.service_from:%d.%m}–{self.service_until:%d.%m}"


@dataclass(frozen=True)
class ServiceDates:
    """A service's dates in an order still counted: one unit for each night of them."""

    product_id: uuid.UUID
    booking_id: uuid.UUID
    service_from: date
    service_until: date


@dataclass
class GuestOrder:
    company_id: uuid.UUID
    booking_id: uuid.UUID
    property_id: uuid.UUID
    total: Decimal
    items: list[GuestOrderItem]
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    # The order's number in the company, for the WhatsApp text and the host.
    number: int = 0
    status: OrderStatus = OrderStatus.NEW
    billing: OrderBilling = OrderBilling.INVOICE
    guest_note: str | None = None
    # None until delivered.
    payment_status: OrderPaymentStatus | None = None
    payment_method: OrderPayment | None = None
    paid_at: datetime | None = None
    created_at: datetime | None = None
    accepted_at: datetime | None = None
    # When the host marked the Kaspi invoice sent.
    invoiced_at: datetime | None = None
    delivered_at: datetime | None = None
    cancelled_at: datetime | None = None
    # Who delivered or cancelled it.
    handled_by: uuid.UUID | None = None

    @property
    def kind(self) -> ProductKind:
        """Goods or services: an order never holds both."""
        return ProductKind.SERVICE if any(i.is_service for i in self.items) else ProductKind.GOODS
