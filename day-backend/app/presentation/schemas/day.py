from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator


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
