"""A promo code: a host's discount that a guest types when booking."""

from __future__ import annotations

import re
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal

# The most a code takes off. A fixed sum is capped with it too, against the price it is taken from.
MAX_DISCOUNT_PERCENT = Decimal("50")

# Letters of any alphabet and digits; "-" and "_" only inside.
_CODE = re.compile(r"[^\W_](?:[\w-]*[^\W_])?")


def normalise_code(raw: str) -> str:
    """The form a code is stored and looked up in: one Unicode form, no edge spaces, upper case."""
    return unicodedata.normalize("NFC", raw).strip().upper()


@dataclass
class PromoCode:
    company_id: uuid.UUID
    code: str  # normalised
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    discount_percent: Decimal | None = None
    # Taken off once, for the whole booking.
    discount_fixed: Decimal | None = None
    # The last day a booking can be made with the code, inclusive.
    book_until: date | None = None
    # The nights the code covers, both ends inclusive; either may be empty.
    stay_from: date | None = None
    stay_until: date | None = None
    min_nights: int = 1
    max_uses: int | None = None  # none: no limit
    once_per_guest: bool = False
    # A code that is off stays for the bookings it brought.
    is_active: bool = True
    created_at: datetime | None = None

    def check(self) -> None:
        """Raise ValueError when the code breaks a rule. Run on create and on the result of a change."""
        if not 3 <= len(self.code) <= 32 or not _CODE.fullmatch(self.code) or self.code != normalise_code(self.code):
            raise ValueError("A code is 3 to 32 letters, digits, '-' or '_' (not at an end), with no spaces")
        if (self.discount_percent is None) == (self.discount_fixed is None):
            raise ValueError("Set exactly one discount: a percent or a sum")
        if self.discount_percent is not None and not 0 < self.discount_percent <= MAX_DISCOUNT_PERCENT:
            raise ValueError(f"A percent is more than 0 and at most {MAX_DISCOUNT_PERCENT}")
        if self.discount_fixed is not None and self.discount_fixed <= 0:
            raise ValueError("A sum is more than 0")
        if self.stay_from and self.stay_until and self.stay_from > self.stay_until:
            raise ValueError("The stay starts after it ends")
        if not 1 <= self.min_nights <= 365:
            raise ValueError("Minimum nights is from 1 to 365")
        if self.max_uses is not None and self.max_uses < 1:
            raise ValueError("Uses is at least 1, or empty for no limit")
