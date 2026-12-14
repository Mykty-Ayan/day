"""The night audit rule (owner, 14 Dec 2026): nights are the 04:00 moments inside a stay.

The stays below are real Munar bookings the owner checked by hand.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal

import pytest

from app.domain.analytics.ledger import (
    BookingRecord,
    business_day,
    ledger_lines,
    night_conflicts,
    night_dates,
    tally,
)

AUDIT = 4
FLAT = uuid.uuid4()


def _record(check_in, check_out, price="0", *, cancelled=False, paid="0", deposit="0", flat=FLAT, source="direct"):
    return BookingRecord(
        booking_id=uuid.uuid4(),
        property_id=flat,
        check_in=check_in,
        check_out=check_out,
        price=Decimal(price),
        source=source,
        cancelled=cancelled,
        paid=Decimal(paid),
        deposit_kept=Decimal(deposit),
    )


@pytest.mark.parametrize(
    ("check_in", "check_out", "nights"),
    [
        # 28auc: out at 05:00, past the audit: the night of 19.10.
        (datetime(2026, 10, 19, 22), datetime(2026, 10, 20, 5), [date(2026, 10, 19)]),
        # 4auc
        (datetime(2026, 10, 6, 22), datetime(2026, 10, 7, 6), [date(2026, 10, 6)]),
        # 28auc, Константин: typed in as hourly, sold as a night.
        (datetime(2026, 10, 11, 15), datetime(2026, 10, 12, 12), [date(2026, 10, 11)]),
        # 28auc, Елнұр: typed in as hourly, sold as a night.
        (datetime(2026, 11, 15, 21, 38), datetime(2026, 11, 16, 12), [date(2026, 11, 15)]),
        # 4auc, Серим: in at 01:00, the night of 31.10 is his too.
        (datetime(2026, 11, 1, 1), datetime(2026, 11, 2, 12), [date(2026, 10, 31), date(2026, 11, 1)]),
        # 4auc, Мирас: out at 01:00, before the audit: hours.
        (datetime(2026, 10, 31, 19), datetime(2026, 11, 1, 1), []),
        # 28auc, Мади
        (datetime(2026, 12, 11, 22), datetime(2026, 12, 12, 2), []),
        # 28auc, Мирас: out at midnight.
        (datetime(2026, 10, 18, 14), datetime(2026, 10, 19, 0), []),
        # 89auc, Олжас
        (
            datetime(2026, 10, 19, 14),
            datetime(2026, 10, 22, 18),
            [date(2026, 10, 19), date(2026, 10, 20), date(2026, 10, 21)],
        ),
        # 66auc, Мирас
        (datetime(2026, 12, 12, 14), datetime(2026, 12, 14, 12), [date(2026, 12, 12), date(2026, 12, 13)]),
        # Three hours across the audit: a night, as the owner decided.
        (datetime(2026, 11, 5, 3), datetime(2026, 11, 5, 6), [date(2026, 11, 4)]),
        # In at the audit moment itself: that moment is the stay's. Out at it: not.
        (datetime(2026, 11, 5, 4), datetime(2026, 11, 6, 4), [date(2026, 11, 4)]),
    ],
)
def test_the_nights_are_the_audit_moments_inside_the_stay(check_in, check_out, nights):
    assert night_dates(check_in, check_out, AUDIT) == nights


def test_before_the_audit_hour_the_books_are_still_on_yesterday():
    assert business_day(datetime(2026, 11, 1, 3, 59), AUDIT) == date(2026, 10, 31)
    assert business_day(datetime(2026, 11, 1, 4), AUDIT) == date(2026, 11, 1)


def test_a_stay_by_the_night_earns_its_price_evenly_over_its_nights():
    serim = _record(datetime(2026, 11, 1, 1), datetime(2026, 11, 2, 12), "46000")

    lines = ledger_lines(serim, AUDIT)

    assert [(line.day, line.room, line.night) for line in lines] == [
        (date(2026, 10, 31), Decimal("23000"), True),
        (date(2026, 11, 1), Decimal("23000"), True),
    ]


def test_a_stay_by_the_hour_earns_it_all_on_the_day_it_came_in():
    miras = _record(datetime(2026, 10, 31, 19), datetime(2026, 11, 1, 1), "20000")
    madi = _record(datetime(2026, 12, 11, 22), datetime(2026, 12, 12, 2), "18000")
    small_hours = _record(datetime(2026, 12, 12, 2), datetime(2026, 12, 12, 3, 30), "9000")

    assert [(line.day, line.room, line.night) for line in ledger_lines(miras, AUDIT)] == [
        (date(2026, 10, 31), Decimal("20000"), False)
    ]
    assert [line.day for line in ledger_lines(madi, AUDIT)] == [date(2026, 12, 11)]
    # In before the audit hour: the day before.
    assert [line.day for line in ledger_lines(small_hours, AUDIT)] == [date(2026, 12, 11)]


def test_hours_and_a_night_on_one_day_are_one_night_and_both_incomes():
    """4auc, 31.10: Мирас's hours for 20 000 and Серим's first night for 23 000."""
    lines = ledger_lines(_record(datetime(2026, 10, 31, 19), datetime(2026, 11, 1, 1), "20000"), AUDIT)
    lines += ledger_lines(_record(datetime(2026, 11, 1, 1), datetime(2026, 11, 2, 12), "46000"), AUDIT)

    [day] = tally(lines, date(2026, 10, 31), date(2026, 11, 1)).values()

    assert day.room_revenue == Decimal("43000")
    assert day.hourly_revenue == Decimal("20000")
    assert day.by_night_revenue == Decimal("23000")
    assert day.nights == {date(2026, 10, 31)}
    assert len(day.by_night_bookings) == 1
    assert len(day.hourly_bookings) == 1


def test_a_day_of_hours_alone_sells_no_night():
    lines = ledger_lines(_record(datetime(2026, 12, 11, 22), datetime(2026, 12, 12, 2), "18000"), AUDIT)

    [day] = tally(lines, date(2026, 12, 11), date(2026, 12, 12)).values()

    assert day.nights == set()
    assert day.room_revenue == Decimal("18000")


def test_kept_money_is_other_income_on_the_day_of_the_booking_and_no_stay():
    cancelled = _record(datetime(2026, 10, 26, 14), datetime(2026, 10, 27, 12), "20000", cancelled=True, paid="5000")
    unpaid = _record(datetime(2026, 10, 26, 14), datetime(2026, 10, 27, 12), "20000", cancelled=True)
    damaged = _record(datetime(2026, 12, 11, 14), datetime(2026, 12, 13, 12), "40000", deposit="10000")

    lines = [line for r in (cancelled, unpaid, damaged) for line in ledger_lines(r, AUDIT)]
    [flat] = tally(lines, date(2026, 10, 1), date(2027, 1, 1)).values()

    assert flat.kept_prepayments == Decimal("5000")
    assert flat.kept_deposits == Decimal("10000")
    assert flat.other_income == Decimal("15000")
    assert flat.room_revenue == Decimal("40000")
    assert flat.by_night_bookings == {damaged.booking_id}
    assert not flat.hourly_bookings
    assert [line.day for line in ledger_lines(damaged, AUDIT) if line.kept_deposit] == [date(2026, 12, 11)]


def test_a_period_takes_the_nights_inside_it_and_counts_the_booking_once():
    olzhas = _record(datetime(2026, 10, 19, 14), datetime(2026, 10, 22, 18), "60000")

    [part] = tally(ledger_lines(olzhas, AUDIT), date(2026, 10, 20), date(2026, 11, 1)).values()

    assert part.nights == {date(2026, 10, 20), date(2026, 10, 21)}
    assert part.room_revenue == Decimal("40000")
    assert part.by_night_bookings == {olzhas.booking_id}
    assert part.arrivals == set()  # it came in on the 19th


def test_two_live_bookings_over_one_audit_moment_are_one_night_and_an_error():
    first = _record(datetime(2026, 11, 3, 14), datetime(2026, 11, 4, 12), "20000")
    second = _record(datetime(2026, 11, 3, 22), datetime(2026, 11, 4, 5), "15000")
    elsewhere = _record(datetime(2026, 11, 3, 14), datetime(2026, 11, 4, 12), "20000", flat=uuid.uuid4())
    lines = [line for r in (first, second, elsewhere) for line in ledger_lines(r, AUDIT)]

    flats = tally(lines, date(2026, 11, 1), date(2026, 12, 1))
    [conflict] = night_conflicts(lines, date(2026, 11, 1), date(2026, 12, 1))

    assert flats[FLAT].nights == {date(2026, 11, 3)}
    assert conflict.property_id == FLAT
    assert conflict.night == date(2026, 11, 3)
    assert set(conflict.booking_ids) == {first.booking_id, second.booking_id}


def test_the_money_is_kept_by_source():
    booking_com = _record(datetime(2026, 11, 3, 14), datetime(2026, 11, 5, 12), "30000", source="booking")
    direct = _record(datetime(2026, 11, 6, 14), datetime(2026, 11, 7, 12), "20000")
    lines = [line for r in (booking_com, direct) for line in ledger_lines(r, AUDIT)]

    [flat] = tally(lines, date(2026, 11, 1), date(2026, 12, 1)).values()

    assert flat.by_source["booking"].room == Decimal("30000")
    assert flat.by_source["booking"].bookings == {booking_com.booking_id}
    assert flat.by_source["direct"].room == Decimal("20000")
