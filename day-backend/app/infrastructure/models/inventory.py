"""The minibar's catalogue and the log of its stock."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class ProductModel(Base):
    __tablename__ = "products"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(40), default="")
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    photo_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    price: Mapped[float] = mapped_column(Numeric(12, 2))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    par_level: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # goods (the minibar's) or service; a service's three fields below stay unset for goods.
    kind: Mapped[str] = mapped_column(String(16), default="goods", server_default="goods")
    per_night: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    daily_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lead_hours: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

    __table_args__ = (
        CheckConstraint("price >= 0", name="ck_products_price"),
        CheckConstraint("par_level >= 0", name="ck_products_par_level"),
        CheckConstraint("kind IN ('goods', 'service')", name="ck_products_kind"),
        CheckConstraint(
            "kind = 'service' OR (NOT per_night AND daily_limit IS NULL AND lead_hours = 0)",
            name="ck_products_goods_no_service_fields",
        ),
        CheckConstraint("daily_limit >= 1", name="ck_products_daily_limit"),
        CheckConstraint("lead_hours BETWEEN 0 AND 720", name="ck_products_lead_hours"),
    )


class StockMovementModel(Base):
    __tablename__ = "stock_movements"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(16))
    quantity: Mapped[int] = mapped_column(Integer)
    unit_cost: Mapped[float | None] = mapped_column(Numeric(12, 2), nullable=True)
    order_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("guest_orders.id", ondelete="SET NULL"), nullable=True
    )
    expense_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("expenses.id", ondelete="SET NULL"), nullable=True
    )
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        CheckConstraint("quantity <> 0", name="ck_stock_movements_quantity"),
        Index("ix_stock_movements_company_product", "company_id", "product_id"),
    )


class GuestOrderModel(Base):
    __tablename__ = "guest_orders"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"))
    booking_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("bookings.id", ondelete="CASCADE"))
    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"))
    number: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16), default="new")
    billing: Mapped[str] = mapped_column(String(16), default="invoice", server_default="invoice")
    total: Mapped[float] = mapped_column(Numeric(12, 2))
    guest_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    payment_status: Mapped[str | None] = mapped_column(String(16), nullable=True)
    payment_method: Mapped[str | None] = mapped_column(String(16), nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    invoiced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    handled_by: Mapped[uuid.UUID | None] = mapped_column(nullable=True)

    __table_args__ = (
        UniqueConstraint("company_id", "number", name="uq_guest_orders_company_number"),
        CheckConstraint("total >= 0", name="ck_guest_orders_total"),
        CheckConstraint("payment_status IN ('paid', 'on_booking')", name="ck_guest_orders_payment_status"),
        CheckConstraint("billing IN ('invoice', 'booking')", name="ck_guest_orders_billing"),
        Index("ix_guest_orders_company_created", "company_id", "created_at"),
        Index("ix_guest_orders_booking_created", "booking_id", "created_at"),
    )


class GuestOrderItemModel(Base):
    __tablename__ = "guest_order_items"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("guest_orders.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(120))
    price: Mapped[float] = mapped_column(Numeric(12, 2))
    quantity: Mapped[int] = mapped_column(Integer)
    # A service's days, until exclusive; both null for goods.
    service_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    service_until: Mapped[date | None] = mapped_column(Date, nullable=True)

    __table_args__ = (
        # Goods take up to 20 (the application's limit); a service by the night takes its nights.
        CheckConstraint("quantity BETWEEN 1 AND 366", name="ck_guest_order_items_quantity"),
        CheckConstraint(
            "(service_from IS NULL AND service_until IS NULL) OR "
            "(service_from IS NOT NULL AND service_until IS NOT NULL AND service_until > service_from)",
            name="ck_guest_order_items_service_dates",
        ),
        Index(
            "ix_guest_order_items_service_dates",
            "product_id",
            "service_from",
            postgresql_where=text("service_from IS NOT NULL"),
        ),
    )
