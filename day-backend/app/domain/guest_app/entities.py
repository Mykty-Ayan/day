"""A guest's own account: one per phone number, shared by every host.

No `company_id`: the guest is the same person at every host. Telegram is one way in.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal

# No 0, 1, I, L, O, U: a code read aloud or typed from a screenshot stays unambiguous.
REFERRAL_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
REFERRAL_CODE_LENGTH = 7


@dataclass
class GuestAccount:
    phone: str  # E.164
    referral_code: str
    telegram_id: int | None = None
    name: str = ""
    language: str = "ru"
    # None: the guest has not answered the question yet.
    wants_news: bool | None = None
    blocked_at: datetime | None = None
    # Raised when the account moves to another Telegram or number: the old sessions die.
    token_version: int = 0
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    created_at: datetime = field(default_factory=datetime.utcnow)
    last_seen_at: datetime | None = None


@dataclass(frozen=True)
class GuestStay:
    """One of a guest's own stays at some host, as their cabinet lists it: nothing of the
    address, the codes, the notes or anyone's phone is read."""

    booking_id: uuid.UUID
    property_id: uuid.UUID
    # The /g/ page's code.
    guest_code: str | None
    # The host's local times, as everywhere in Day.
    check_in: datetime
    check_out: datetime
    rental_mode: str
    status: str
    # Naive UTC: when an unpaid hold lets the dates go.
    expires_at: datetime | None
    total_price: Decimal
    flat_name: str
    complex_name: str | None
    # The company site's title, else the company's name; the site's address, if it has one.
    host: str
    host_slug: str | None
    time_zone: str
