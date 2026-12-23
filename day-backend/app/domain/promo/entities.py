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

# A friend's discount (the plan's section 7): 10 % of the nights of a first booking in Day, at most 10 000.
FRIEND_PERCENT = Decimal("10")
FRIEND_MAX_DISCOUNT = Decimal("10000")

# Letters of any alphabet and digits; "-" and "_" only inside.
_CODE = re.compile(r"[^\W_](?:[\w-]*[^\W_])?")


def normalise_code(raw: str) -> str:
    """The form a code is stored and looked up in: one Unicode form, no edge spaces, upper case."""
    return unicodedata.normalize("NFC", raw).strip().upper()


_REFUSALS = {
    "unknown": "No such promo code",
    "expired": "The promo code can no longer be used for a booking",
    "used_up": "The promo code has been used up",
    "guest_used": "The guest has already used this promo code",
    "hourly": "A promo code takes nothing off a stay by the hour",
    "min_nights": "The promo code needs a stay of at least {min_nights} nights",
    "dates": "The promo code covers none of the stay's nights",
    # What a guest on a public page reads for used_up and guest_used alike: an anonymous
    # form must not learn that a phone number has booked with the code before.
    "unavailable": "The promo code can no longer be used",
}


class PromoRefusedError(ValueError):
    """A code that cannot go on this booking. A ValueError, as the booking's other refusals are."""

    def __init__(self, reason: str, min_nights: int | None = None) -> None:
        self.reason = reason
        self.min_nights = min_nights
        super().__init__(_REFUSALS[reason].format(min_nights=min_nights))


@dataclass(frozen=True)
class PromoTerms:
    """What a booking keeps of its code: a later change to the code does not reprice the booking."""

    code: str
    discount_percent: Decimal | None = None
    discount_fixed: Decimal | None = None
    stay_from: date | None = None
    stay_until: date | None = None
    min_nights: int = 1
    # Whose discount: "promo" (a host's code), "day" (a Day code), "friend" (a guest's personal code),
    # "reward" (a guest's rewards).
    kind: str = "promo"
    # The most the discount takes off, in money; None: only MAX_DISCOUNT_PERCENT caps it.
    max_discount: Decimal | None = None
    # Whether it also cuts the nights the host priced on the calendar (New Year, say).
    calendar_nights: bool = False

    def to_dict(self) -> dict:
        data = {
            "code": self.code,
            "discount_percent": None if self.discount_percent is None else str(self.discount_percent),
            "discount_fixed": None if self.discount_fixed is None else str(self.discount_fixed),
            "stay_from": None if self.stay_from is None else self.stay_from.isoformat(),
            "stay_until": None if self.stay_until is None else self.stay_until.isoformat(),
            "min_nights": self.min_nights,
        }
        # A host's code is stored as before these keys existed.
        if self.kind != "promo":
            data["kind"] = self.kind
        if self.max_discount is not None:
            data["max_discount"] = str(self.max_discount)
        if self.calendar_nights:
            data["calendar_nights"] = True
        return data

    @classmethod
    def from_dict(cls, data: dict) -> PromoTerms:
        def money(key: str) -> Decimal | None:
            return None if data.get(key) is None else Decimal(data[key])

        def day(key: str) -> date | None:
            return None if data.get(key) is None else date.fromisoformat(data[key])

        return cls(
            code=data["code"],
            discount_percent=money("discount_percent"),
            discount_fixed=money("discount_fixed"),
            stay_from=day("stay_from"),
            stay_until=day("stay_until"),
            min_nights=data["min_nights"],
            # Read with get: older terms have none of these, and a booking keeps the terms it was made with.
            kind=data.get("kind", "promo"),
            max_discount=money("max_discount"),
            calendar_nights=data.get("calendar_nights", False),
        )


def friend_terms(code: str) -> PromoTerms:
    """What a guest's personal code gives a friend: no dates, no minimum nights."""
    return PromoTerms(code=code, discount_percent=FRIEND_PERCENT, kind="friend", max_discount=FRIEND_MAX_DISCOUNT)


@dataclass(frozen=True)
class FriendCode:
    """A guest's personal code that a booking may take. Not a PromoCode: the booking keeps no
    promo_code_id (a key to the host's own codes), only the terms and who invited."""

    inviter_id: uuid.UUID
    terms: PromoTerms

    @property
    def code(self) -> str:
        return self.terms.code

    @property
    def min_nights(self) -> int:
        return self.terms.min_nights


@dataclass
class PromoCode:
    # None: a Day code, at every host that takes part; the host taking it pays the discount.
    company_id: uuid.UUID | None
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
    # Off: a price the host set on the calendar for a night stays whole.
    calendar_nights: bool = False
    # A code that is off stays for the bookings it brought.
    is_active: bool = True
    created_at: datetime | None = None

    @property
    def is_day(self) -> bool:
        return self.company_id is None

    @property
    def terms(self) -> PromoTerms:
        return PromoTerms(
            code=self.code,
            discount_percent=self.discount_percent,
            discount_fixed=self.discount_fixed,
            stay_from=self.stay_from,
            stay_until=self.stay_until,
            min_nights=self.min_nights,
            # A booking with a Day code is one Day brought.
            kind="day" if self.is_day else "promo",
            calendar_nights=self.calendar_nights,
        )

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


@dataclass(frozen=True)
class DayCodeHost:
    """A host's agreement to pay a Day code's discount: who agreed and when, and when it left."""

    company_id: uuid.UUID
    joined_at: datetime
    joined_by: uuid.UUID
    left_at: datetime | None = None


@dataclass(frozen=True)
class HostDayCode:
    """A Day code as one host sees it: whether it takes part now, and its own bookings with the code."""

    promo: PromoCode
    joined: bool
    uses: int


@dataclass(frozen=True)
class DayParticipant:
    """A host that takes part in a Day code now, as Day's staff sees it: the name and the address of its site."""

    company_id: uuid.UUID
    company_name: str
    site_slug: str | None
