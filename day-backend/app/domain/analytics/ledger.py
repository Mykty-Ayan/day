"""What the bookings sold and earned, date by date, by the night audit.

The owner's rules (14 Dec 2026, after the hotel standard USALI): the books turn the day at
the night audit hour (04:00), not at midnight. A flat taken at that moment is sold for the
night before it: 04:00 on D+1 is the night of D. A booking's nights are the audit moments
inside [check-in, check-out); one with a night or more is a stay by the night, one with none
is a stay by the hour. The type typed in the booking (rental_mode) is not read: 03:00 to
06:00 is a night, as the owner decided, with no exceptions.

A stay by the night earns its price evenly over its nights. A stay by the hour earns it all
on the day it came in; before the audit hour that day is the day before. A prepayment kept
after a cancellation and a deposit kept are other income on the day of the booking, apart
from the rooms: they sell no night and are left out of ADR, RevPAR and occupancy.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from decimal import Decimal

ZERO = Decimal("0")
_DAY = timedelta(days=1)


@dataclass(frozen=True)
class BookingRecord:
    """A booking as the reports read it."""

    booking_id: uuid.UUID
    property_id: uuid.UUID
    check_in: datetime
    check_out: datetime
    price: Decimal
    source: str
    cancelled: bool
    #: Payments less refunds. Of a cancelled booking: the prepayment the host kept.
    paid: Decimal = ZERO
    #: Deposit money kept for damage or a fine (held in full or in part).
    deposit_kept: Decimal = ZERO


@dataclass(frozen=True)
class LedgerLine:
    """One day of one booking: a night sold, an hourly stay, or other income."""

    day: date
    property_id: uuid.UUID
    booking_id: uuid.UUID
    source: str
    #: A line of the stay itself: a night, or the hours. Else other income.
    stay: bool = False
    #: A night sold on this day.
    night: bool = False
    #: The booking has a night or more: a stay by the night. Else by the hour.
    by_night: bool = False
    #: Income from the room.
    room: Decimal = ZERO
    #: A cancelled booking's prepayment kept: other income the platforms take their cut of.
    kept_prepayment: Decimal = ZERO
    #: A deposit kept: other income, the host's alone.
    kept_deposit: Decimal = ZERO
    #: The booking's first line: where a chart counts it as an arrival.
    first: bool = False


def business_day(moment: datetime, audit_hour: int) -> date:
    """The day the books put a moment in: before the audit hour it is still yesterday."""
    return (moment - timedelta(hours=audit_hour)).date()


def night_dates(check_in: datetime, check_out: datetime, audit_hour: int) -> list[date]:
    """The nights sold: one for each audit moment in [check_in, check_out), dated the day before it.

    A loop over the days of the stay: a stay is days or weeks long, not years.
    """
    moment = datetime.combine(check_in.date(), time(audit_hour))
    if moment < check_in:
        moment += _DAY
    nights: list[date] = []
    while moment < check_out:
        nights.append(moment.date() - _DAY)
        moment += _DAY
    return nights


def ledger_lines(record: BookingRecord, audit_hour: int) -> list[LedgerLine]:
    """What one booking sold and earned, day by day."""
    common = {"property_id": record.property_id, "booking_id": record.booking_id, "source": record.source}
    day_of_booking = business_day(record.check_in, audit_hour)
    lines: list[LedgerLine] = []
    if record.cancelled:
        if record.paid > 0:
            lines.append(LedgerLine(day=day_of_booking, kept_prepayment=record.paid, **common))
    else:
        nights = night_dates(record.check_in, record.check_out, audit_hour)
        if nights:
            share = record.price / len(nights)
            lines.extend(
                LedgerLine(day=night, stay=True, night=True, by_night=True, room=share, first=i == 0, **common)
                for i, night in enumerate(nights)
            )
        else:
            lines.append(LedgerLine(day=day_of_booking, stay=True, room=record.price, first=True, **common))
    if record.deposit_kept > 0:
        lines.append(LedgerLine(day=day_of_booking, kept_deposit=record.deposit_kept, **common))
    return lines


@dataclass
class SourceTally:
    room: Decimal = ZERO
    kept_prepayments: Decimal = ZERO
    kept_deposits: Decimal = ZERO
    bookings: set[uuid.UUID] = field(default_factory=set)


@dataclass
class Tally:
    """One flat's lines over a period."""

    #: The nights sold, each once: two bookings over one audit moment are one night (and an error).
    nights: set[date] = field(default_factory=set)
    by_night_bookings: set[uuid.UUID] = field(default_factory=set)
    hourly_bookings: set[uuid.UUID] = field(default_factory=set)
    #: Bookings whose first line falls in the period: the chart's arrivals.
    arrivals: set[uuid.UUID] = field(default_factory=set)
    by_night_revenue: Decimal = ZERO
    hourly_revenue: Decimal = ZERO
    kept_prepayments: Decimal = ZERO
    kept_deposits: Decimal = ZERO
    by_source: dict[str, SourceTally] = field(default_factory=dict)

    @property
    def room_revenue(self) -> Decimal:
        return self.by_night_revenue + self.hourly_revenue

    @property
    def other_income(self) -> Decimal:
        return self.kept_prepayments + self.kept_deposits


def tally(lines: list[LedgerLine], date_from: date, date_to: date) -> dict[uuid.UUID, Tally]:
    """The lines of [date_from, date_to), summed by flat."""
    result: dict[uuid.UUID, Tally] = {}
    for line in lines:
        if not date_from <= line.day < date_to:
            continue
        t = result.setdefault(line.property_id, Tally())
        by = t.by_source.setdefault(line.source, SourceTally())
        if line.stay:
            (t.by_night_bookings if line.by_night else t.hourly_bookings).add(line.booking_id)
            by.bookings.add(line.booking_id)
            if line.night:
                t.nights.add(line.day)
                t.by_night_revenue += line.room
            else:
                t.hourly_revenue += line.room
            by.room += line.room
            if line.first:
                t.arrivals.add(line.booking_id)
        t.kept_prepayments += line.kept_prepayment
        t.kept_deposits += line.kept_deposit
        by.kept_prepayments += line.kept_prepayment
        by.kept_deposits += line.kept_deposit
    return result


@dataclass(frozen=True)
class NightConflict:
    """Two live bookings of one flat over one audit moment: an error in the data."""

    property_id: uuid.UUID
    night: date
    booking_ids: tuple[uuid.UUID, ...]


def night_conflicts(lines: list[LedgerLine], date_from: date, date_to: date) -> list[NightConflict]:
    """Every night of the period that more than one live booking of a flat claims."""
    claims: dict[tuple[uuid.UUID, date], list[uuid.UUID]] = {}
    for line in lines:
        if line.night and date_from <= line.day < date_to:
            claims.setdefault((line.property_id, line.day), []).append(line.booking_id)
    return [
        NightConflict(property_id=pid, night=night, booking_ids=tuple(ids))
        for (pid, night), ids in sorted(claims.items(), key=lambda item: (str(item[0][0]), item[0][1]))
        if len(ids) > 1
    ]
