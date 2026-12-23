"""Promo codes a host or Day creates, and the hosts that take part in Day's."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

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
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class PromoCodeModel(Base):
    __tablename__ = "promo_codes"
    __table_args__ = (
        UniqueConstraint("company_id", "code", name="uq_promo_codes_company_code"),
        CheckConstraint("num_nonnulls(discount_percent, discount_fixed) = 1", name="ck_promo_codes_one_discount"),
        # NULLs never clash in the key above, so Day's codes get a unique name of their own.
        Index("uq_promo_codes_day_code", "code", unique=True, postgresql_where=text("company_id IS NULL")),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    # Empty: a Day code, at every host that takes part.
    company_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("companies.id", ondelete="CASCADE"), index=True, nullable=True
    )
    code: Mapped[str] = mapped_column(String(32))
    discount_percent: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    discount_fixed: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    book_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    stay_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    stay_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    min_nights: Mapped[int] = mapped_column(Integer, default=1)
    max_uses: Mapped[int | None] = mapped_column(Integer, nullable=True)
    once_per_guest: Mapped[bool] = mapped_column(Boolean, default=False)
    calendar_nights: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PromoCodeHostModel(Base):
    """A host that agreed to pay a Day code's discount. Leaving keeps the row with left_at."""

    __tablename__ = "promo_code_hosts"

    promo_code_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("promo_codes.id", ondelete="CASCADE"), primary_key=True)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True)
    joined_at: Mapped[datetime] = mapped_column(DateTime)
    # Like the audit log's changed_by, a plain id: who agreed stays known.
    joined_by: Mapped[uuid.UUID] = mapped_column()
    left_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
