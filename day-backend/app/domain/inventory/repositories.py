from __future__ import annotations

import abc
import uuid
from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal

from app.domain.inventory.entities import (
    GuestOrder,
    OrderPaymentStatus,
    OrderStatus,
    Product,
    ServiceDates,
    StockMovement,
)


class ProductRepository(abc.ABC):
    @abc.abstractmethod
    async def add(self, product: Product) -> Product: ...

    @abc.abstractmethod
    async def get(self, company_id: uuid.UUID, product_id: uuid.UUID) -> Product | None:
        """The company's product with its stock; None for another company's."""

    @abc.abstractmethod
    async def list(self, company_id: uuid.UUID, *, include_archived: bool = False) -> Sequence[Product]:
        """With their stock, in the menu's order."""

    @abc.abstractmethod
    async def save(self, product: Product) -> Product: ...

    @abc.abstractmethod
    async def lock(self, company_id: uuid.UUID, product_ids: Sequence[uuid.UUID]) -> None:
        """Lock the company's products, in id order, until the transaction ends: two
        orders for the last unit of a service count one after the other."""


class StockMovementRepository(abc.ABC):
    @abc.abstractmethod
    async def add(self, movement: StockMovement) -> StockMovement: ...

    @abc.abstractmethod
    async def list_for_product(
        self, company_id: uuid.UUID, product_id: uuid.UUID, *, limit: int = 200
    ) -> Sequence[StockMovement]:
        """Newest first."""


class GuestOrderRepository(abc.ABC):
    @abc.abstractmethod
    async def add(self, order: GuestOrder) -> GuestOrder:
        """Save it with its items under the company's next number."""

    @abc.abstractmethod
    async def count_since(self, booking_id: uuid.UUID, since: datetime) -> int:
        """How many orders the booking placed from `since` on."""

    @abc.abstractmethod
    async def hold(self, booking_id: uuid.UUID) -> None:
        """Take the booking's order lock until the transaction ends."""

    @abc.abstractmethod
    async def recent_new(self, booking_id: uuid.UUID, since: datetime) -> list[GuestOrder]:
        """The booking's orders still new, placed from `since` on, with their items."""

    @abc.abstractmethod
    async def service_dates(
        self, company_id: uuid.UUID, product_ids: Sequence[uuid.UUID], start: date, end: date
    ) -> list[ServiceDates]:
        """The company's services in orders not cancelled of bookings not cancelled,
        over any day of [start, end)."""

    @abc.abstractmethod
    async def get(self, company_id: uuid.UUID, order_id: uuid.UUID) -> GuestOrder | None: ...

    @abc.abstractmethod
    async def list(self, company_id: uuid.UUID, *, status: OrderStatus | None = None) -> Sequence[GuestOrder]:
        """Newest first."""

    @abc.abstractmethod
    async def list_for_booking(self, company_id: uuid.UUID, booking_id: uuid.UUID) -> Sequence[GuestOrder]:
        """The booking's orders, newest first, with their items: for the guest's page."""

    @abc.abstractmethod
    async def booking_ids_with_due(self, company_id: uuid.UUID) -> list[uuid.UUID]:
        """Every booking of the company with an order still owed on its tab."""

    @abc.abstractmethod
    async def due_by_bookings(
        self, company_id: uuid.UUID, booking_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, Decimal]:
        """What each booking's guest owes for minibar orders with the stay: delivered
        on the tab (on_booking), or to be added to the booking and confirmed by the
        host (accepted, delivered); never paid, never cancelled. A new order is not
        owed yet. The one rule every screen reads."""

    @abc.abstractmethod
    async def move(
        self,
        company_id: uuid.UUID,
        order_id: uuid.UUID,
        allowed: set[OrderStatus],
        order: GuestOrder,
        was: OrderPaymentStatus | None,
    ) -> GuestOrder | None:
        """Write the order's new status, payment and stamps if it is still in one of
        `allowed` and its payment is still `was`, in one step; None otherwise
        (another hand moved or paid it first). A stored paid is never written over
        with on_booking or none."""
