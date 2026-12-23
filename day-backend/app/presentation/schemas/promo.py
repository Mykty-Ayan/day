from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Only the limits of the columns; the rules of a code live in PromoCode.check().
_Money = Field(default=None, max_digits=12, decimal_places=2)
_Uses = Field(default=None, le=2_147_483_647)


class PromoCodeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str
    discount_percent: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    discount_fixed: Decimal | None = _Money
    book_until: date | None = None
    stay_from: date | None = None
    stay_until: date | None = None
    min_nights: int = Field(default=1, le=2_147_483_647)
    max_uses: int | None = _Uses
    once_per_guest: bool = False
    calendar_nights: bool = False


class PromoCodeUpdate(BaseModel):
    """A code cannot be renamed. An empty date or limit is cleared with null; the rest cannot be empty."""

    model_config = ConfigDict(extra="forbid")

    discount_percent: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    discount_fixed: Decimal | None = _Money
    book_until: date | None = None
    stay_from: date | None = None
    stay_until: date | None = None
    min_nights: int | None = Field(default=None, le=2_147_483_647)
    max_uses: int | None = _Uses
    once_per_guest: bool | None = None
    calendar_nights: bool | None = None
    is_active: bool | None = None

    @field_validator("min_nights", "once_per_guest", "calendar_nights", "is_active")
    @classmethod
    def _not_empty(cls, value):
        if value is None:
            raise ValueError("This cannot be empty")
        return value


class PromoCodeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    discount_percent: Decimal | None = None
    discount_fixed: Decimal | None = None
    book_until: date | None = None
    stay_from: date | None = None
    stay_until: date | None = None
    min_nights: int
    max_uses: int | None = None
    once_per_guest: bool
    # The code also cuts the nights priced on the calendar.
    calendar_nights: bool
    is_active: bool
    created_at: datetime | None = None
    # Bookings with the code that are not cancelled.
    uses: int = 0


class HostDayPromoResponse(PromoCodeResponse):
    """A Day code as a host sees it: its terms, and nothing of the other hosts. `uses` is this
    company's own bookings with the code (not cancelled, no hold that ran out)."""

    # Past book_until by the company's own date: a booking can no longer take it.
    expired: bool
    # Takes part now: joined and not left.
    joined: bool


class ParticipationUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    joined: bool
