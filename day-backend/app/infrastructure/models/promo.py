"""Promo codes a host creates."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, ForeignKey, Integer, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class PromoCodeModel(Base):
    __tablename__ = "promo_codes"
    __table_args__ = (
        UniqueConstraint("company_id", "code", name="uq_promo_codes_company_code"),
        CheckConstraint("num_nonnulls(discount_percent, discount_fixed) = 1", name="ck_promo_codes_one_discount"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(32))
    discount_percent: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    discount_fixed: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    book_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    stay_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    stay_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    min_nights: Mapped[int] = mapped_column(Integer, default=1)
    max_uses: Mapped[int | None] = mapped_column(Integer, nullable=True)
    once_per_guest: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
