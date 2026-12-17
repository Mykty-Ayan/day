"""A company's public site."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, false
from sqlalchemy.orm import Mapped, mapped_column

from app.infrastructure.database import Base


class CompanySiteModel(Base):
    __tablename__ = "company_sites"

    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True)
    slug: Mapped[str] = mapped_column(String(40), unique=True)
    title: Mapped[str] = mapped_column(String(120))
    tagline: Mapped[str | None] = mapped_column(String(120), nullable=True)
    about: Mapped[str | None] = mapped_column(Text, nullable=True)
    logo_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    cover_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    accent_color: Mapped[str | None] = mapped_column(String(7), nullable=True)
    whatsapp: Mapped[str | None] = mapped_column(String(20), nullable=True)
    instagram: Mapped[str | None] = mapped_column(String(60), nullable=True)
    in_catalog: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    # Day's answer to the wish to be in the catalogue: none, pending, approved, refused.
    # Written by its own repository methods only, never with the owner's fields.
    catalog_review: Mapped[str] = mapped_column(String(10), nullable=False, default="none", server_default="none")
    catalog_review_note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    catalog_review_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
