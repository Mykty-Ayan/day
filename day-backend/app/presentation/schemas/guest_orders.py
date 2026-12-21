from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.application.inventory.guest_services import ServiceOffer
from app.domain.inventory.entities import OrderBilling, OrderPayment, OrderPaymentStatus, OrderStatus, ProductKind


class GuestOrderLine(BaseModel):
    product_id: uuid.UUID
    # A service: 1, the server counts its nights.
    quantity: int = Field(..., ge=1, le=20)


class GuestOrderCreate(BaseModel):
    """From the guest's page: what and how many; the prices are the server's."""

    items: list[GuestOrderLine] = Field(..., min_length=1, max_length=30)
    note: str | None = Field(default=None, max_length=500)
    # The language of the WhatsApp text the page opens.
    language: Literal["ru", "kz", "en"] = "ru"
    # How the guest pays, one of the company's ways; none: the company's first.
    billing: OrderBilling | None = None


class GuestOrderPlaced(BaseModel):
    number: int
    total: float
    whatsapp_url: str | None = None


class GuestOrderItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, json_encoders={Decimal: float})

    product_id: uuid.UUID
    name: str
    price: Decimal
    quantity: int
    # The line as the guest reads it: «Кола × 2», «Проектор, 17.12–20.12».
    label: str
    # A service's days, until exclusive (the departure day); null for goods.
    service_from: date | None = None
    service_until: date | None = None


class GuestOrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, json_encoders={Decimal: float})

    id: uuid.UUID
    number: int
    # goods (the minibar's, brought to the door) or service (done for the stay).
    kind: ProductKind = ProductKind.GOODS
    status: OrderStatus
    # How the guest chose to pay: invoice (Kaspi, before delivery) or booking (with the stay).
    billing: OrderBilling = OrderBilling.INVOICE
    total: Decimal
    guest_note: str | None = None
    # null until delivered; paid, or on_booking (on the guest's tab, to be paid later).
    payment_status: OrderPaymentStatus | None = None
    payment_method: OrderPayment | None = None
    paid_at: datetime | None = None
    booking_id: uuid.UUID
    property_id: uuid.UUID
    property_name: str | None = None
    guest_name: str | None = None
    # Where the host sends the Kaspi invoice.
    guest_phone: str | None = None
    created_at: datetime | None = None
    accepted_at: datetime | None = None
    invoiced_at: datetime | None = None
    delivered_at: datetime | None = None
    cancelled_at: datetime | None = None
    items: list[GuestOrderItemResponse]


class GuestOrderDeliver(BaseModel):
    """Paid at the door (with how), or on the guest's tab. Nothing for an order
    already paid by its invoice."""

    payment_status: OrderPaymentStatus | None = None
    payment_method: OrderPayment | None = None

    @model_validator(mode="after")
    def _how(self) -> GuestOrderDeliver:
        if self.payment_status is None:
            self.payment_status = OrderPaymentStatus.PAID if self.payment_method else None
        elif (self.payment_status == OrderPaymentStatus.PAID) != (self.payment_method is not None):
            raise ValueError("Paid needs how (payment_method); on the tab takes none")
        return self


class GuestOrderPaid(BaseModel):
    payment_method: OrderPayment


class StaffOrderCreate(BaseModel):
    """A host's staff adds services to a booking: which ones; the prices and nights are the server's."""

    booking_id: uuid.UUID
    product_ids: list[uuid.UUID] = Field(..., min_length=1, max_length=30)
    billing: OrderBilling | None = None


class StaffServiceOffer(BaseModel):
    """A service as the booking may take it: the days it covers, the whole, and why not."""

    product_id: uuid.UUID
    name: str
    description: str | None = None
    price: float
    per_night: bool
    service_from: date
    # Until exclusive: the departure day.
    service_until: date
    nights: int
    total: float
    available: bool
    # Why not: too_late, taken, ordered (this booking has it); null when available.
    reason: str | None = None

    @classmethod
    def from_offer(cls, offer: ServiceOffer) -> StaffServiceOffer:
        p = offer.product
        return cls(
            product_id=p.id, name=p.name, description=p.description, price=float(p.price), per_night=p.per_night,
            service_from=offer.service_from, service_until=offer.service_until, nights=offer.nights,
            total=float(offer.total), available=offer.available, reason=offer.reason.value if offer.reason else None,
        )
