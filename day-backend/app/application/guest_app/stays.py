"""A guest's own stays at every host, for their cabinet: going on now, ahead, and over.

Which list a stay is in follows its host's clock: check-in and check-out are the
company's local times, and each company has its own time zone.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from app.domain.booking.repositories import BookingPaymentRepository
from app.domain.booking.value_objects import BookingStatus, RentalMode
from app.domain.guest_app.entities import GuestStay
from app.domain.guest_app.repositories import GuestStayRepository

PAST_LIMIT = 50

WAITING_DEPOSIT = "waiting_deposit"
CONFIRMED = "confirmed"
PAID = "paid"
PAST = "past"

_LEFT = {BookingStatus.CHECKED_OUT.value, BookingStatus.COMPLETED.value}


@dataclass(frozen=True)
class StayItem:
    stay: GuestStay
    state: str
    paid: Decimal
    photo_url: str | None
    # The host's local time an unpaid hold lets the dates go; None for any other stay.
    pay_until: datetime | None

    @property
    def left_to_pay(self) -> Decimal:
        return max(self.stay.total_price - self.paid, Decimal("0"))

    @property
    def nights(self) -> int | None:
        if self.stay.rental_mode == RentalMode.HOURLY.value:
            return None
        return (self.stay.check_out.date() - self.stay.check_in.date()).days

    @property
    def hours(self) -> int | None:
        if self.stay.rental_mode != RentalMode.HOURLY.value:
            return None
        return round((self.stay.check_out - self.stay.check_in).total_seconds() / 3600)


@dataclass
class GuestStays:
    current: list[StayItem] = field(default_factory=list)
    upcoming: list[StayItem] = field(default_factory=list)
    # Newest first, at most PAST_LIMIT.
    past: list[StayItem] = field(default_factory=list)


class ListGuestStaysService:
    def __init__(self, stays: GuestStayRepository, payments: BookingPaymentRepository) -> None:
        self._stays = stays
        self._payments = payments

    async def execute(self, phone: str, now: datetime | None = None) -> GuestStays:
        """`now`: an aware moment; the stays of every host are sorted by that host's clock."""
        now = now or datetime.now(timezone.utc)
        rows = await self._stays.list_for_phone(phone, now.astimezone(timezone.utc).replace(tzinfo=None))

        current: list[GuestStay] = []
        upcoming: list[GuestStay] = []
        past: list[GuestStay] = []
        for stay in rows:
            local_now = now.astimezone(ZoneInfo(stay.time_zone)).replace(tzinfo=None)
            if stay.status in _LEFT or stay.check_out <= local_now:
                past.append(stay)
            elif stay.check_in <= local_now or stay.status == BookingStatus.CHECKED_IN.value:
                current.append(stay)
            else:
                upcoming.append(stay)
        current.sort(key=lambda s: s.check_in)
        upcoming.sort(key=lambda s: s.check_in)
        past = past[:PAST_LIMIT]  # the rows come newest check-out first

        kept = current + upcoming + past
        paid = await self._payments.sum_paid_by_bookings([s.booking_id for s in kept])
        covers = await self._stays.covers(list({s.property_id for s in kept}))

        def item(stay: GuestStay, over: bool) -> StayItem:
            money = paid.get(stay.booking_id, Decimal("0"))
            return StayItem(
                stay=stay,
                state=PAST if over else _state(stay, money),
                paid=money,
                photo_url=covers.get(stay.property_id),
                pay_until=_pay_until(stay) if not over else None,
            )

        return GuestStays(
            current=[item(s, False) for s in current],
            upcoming=[item(s, False) for s in upcoming],
            past=[item(s, True) for s in past],
        )


def _state(stay: GuestStay, paid: Decimal) -> str:
    if stay.status == BookingStatus.PENDING.value:
        return WAITING_DEPOSIT
    # "Paid in full" by the /g/ page's own rule: what was received, refunds taken off.
    return PAID if paid >= stay.total_price else CONFIRMED


def _pay_until(stay: GuestStay) -> datetime | None:
    if stay.status != BookingStatus.PENDING.value or stay.expires_at is None:
        return None
    return stay.expires_at.replace(tzinfo=timezone.utc).astimezone(ZoneInfo(stay.time_zone)).replace(tzinfo=None)
