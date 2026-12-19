from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.presentation.schemas.promo import PromoCodeResponse


class DayHost(BaseModel):
    """A company that asked for the catalogue, as Day's staff sees it. These fields and no more:
    nothing of bookings, money, guests or phones."""

    company_id: uuid.UUID
    company_name: str
    site_title: str
    site_slug: str
    # Active flats: what the company would put in the catalogue.
    flats: int
    state: Literal["pending", "approved", "refused"]
    note: str | None = None
    # When the state last changed.
    at: datetime | None = None


class RefuseBody(BaseModel):
    # Why, in the host's own words on the screen «Сайт»: a refusal with no reason is not a refusal.
    note: str = Field(min_length=1, max_length=500)

    @field_validator("note")
    @classmethod
    def _trimmed(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A reason is required")
        return value


ButtonKindName = Literal["none", "catalog", "host"]


class AnnouncementCreate(BaseModel):
    """The first line of the text is its title. Whether it fits Telegram is the service's answer
    (it counts the footer and the photo); the cap here only turns away a huge body."""

    model_config = {"extra": "forbid"}

    text: str = Field(min_length=1, max_length=20000)
    button_kind: ButtonKindName = "none"
    button_label: str | None = Field(default=None, max_length=40)
    host_company_id: uuid.UUID | None = None
    promo_code_id: uuid.UUID | None = None


class AnnouncementPatch(BaseModel):
    """Only the fields sent change."""

    model_config = {"extra": "forbid"}

    text: str | None = Field(default=None, min_length=1, max_length=20000)
    button_kind: ButtonKindName | None = None
    button_label: str | None = Field(default=None, max_length=40)
    host_company_id: uuid.UUID | None = None
    promo_code_id: uuid.UUID | None = None


class SendBody(BaseModel):
    # The number of guests the screen showed: the send refuses when it is not the number now.
    expected: int = Field(ge=0)


class AnnouncementItem(BaseModel):
    id: uuid.UUID
    # The first line of the text.
    title: str
    status: Literal["draft", "sending", "sent"]
    tested_at: datetime | None
    created_at: datetime
    sent_at: datetime | None
    # sent + waiting + failed = recipients; `failed` counts the guests who left meanwhile too.
    recipients: int
    sent: int
    waiting: int
    failed: int


class AnnouncementDetail(AnnouncementItem):
    text: str
    # A link that expires in an hour.
    photo_url: str | None
    button_kind: ButtonKindName
    button_label: str | None
    host_company_id: uuid.UUID | None
    promo_code_id: uuid.UUID | None
    # Only a draft: how many guests would get it now. Null once it is sending or sent.
    audience: int | None
    # What the text takes of Telegram's limit (the footer included) and the limit itself (with or without a photo).
    length: int
    limit: int


class PromoTarget(BaseModel):
    id: uuid.UUID
    code: str
    discount_percent: Decimal | None
    discount_fixed: Decimal | None


class HostTargetOut(BaseModel):
    company_id: uuid.UUID
    title: str
    slug: str
    # Only the codes that are on.
    promo_codes: list[PromoTarget]


class DayPromoPatch(BaseModel):
    """A Day code's terms never change once it is made: the hosts agreed to pay exactly these."""

    model_config = {"extra": "forbid"}

    is_active: bool


class DayPromoItem(PromoCodeResponse):
    # `uses` is the bookings with the code at every host (not cancelled, no hold that ran out).
    # The hosts that take part now: joined and not left.
    hosts: int


class DayPromoHost(BaseModel):
    """A participant as Day's staff sees it: no sums, guests, phones or bookings."""

    company_id: uuid.UUID
    company_name: str
    site_slug: str | None
    # Its bookings with the code, counted as in the code's total.
    uses: int


class DayPromoDetail(DayPromoItem):
    participants: list[DayPromoHost]
