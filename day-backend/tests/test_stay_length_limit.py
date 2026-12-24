"""One request for a stay of a million nights must not stop Day for every company: the price
and the closed nights are counted in the one process that answers everyone."""

import time
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.application.booking.check_availability import CheckAvailabilityService
from app.application.booking.ical_export import blocked_nights
from app.application.booking.update_booking import UpdateBookingInput
from app.application.messaging.date_parsing import DateRange, parse_range
from app.application.property.public_stay import taken_nights
from app.domain.auth.permissions import Permission
from app.domain.booking.entities import PropertyBlock
from app.domain.booking.stay_rules import MAX_STAY_NIGHTS
from app.domain.booking.value_objects import RentalMode
from app.presentation.schemas.booking import PropertyBlockCreate
from tests.test_booking_services import COMPANY_ID, _build_price_calculator
from tests.test_property_facts import flat  # noqa: F401  (a fixture)
from tests.test_stay_rules_bookings import Flats

FIRST = datetime(2030, 3, 10, 14)
LONGEST = datetime(2030, 3, 10, 12) + timedelta(days=MAX_STAY_NIGHTS)
TOO_LONG = LONGEST + timedelta(days=1)
REFUSED = f"at most {MAX_STAY_NIGHTS} nights"


@pytest.mark.parametrize("mode", [RentalMode.DAILY, RentalMode.HOURLY])
async def test_the_price_stops_at_the_longest_stay(mode):
    f = Flats()
    prop = await f.flat()
    prices = _build_price_calculator(pricing_repo=f.pricing)
    assert (await prices.calculate(prop.id, FIRST, LONGEST, 1, 0, mode)).total > 0
    with pytest.raises(ValueError, match=REFUSED):
        await prices.calculate(prop.id, FIRST, TOO_LONG, 1, 0, mode)


async def test_no_booking_is_longer_even_confirmed_and_with_its_own_price():
    f = Flats()
    prop = await f.flat(max_nights=30)
    with pytest.raises(ValueError, match=REFUSED):
        await f.book(prop, FIRST, TOO_LONG, override_rules=True, total_price=Decimal("1"))


async def test_no_booking_grows_past_it():
    f = Flats()
    prop = await f.flat()
    booking = await f.book(prop, FIRST, FIRST + timedelta(days=2))
    with pytest.raises(ValueError, match=REFUSED):
        await f.update.execute(
            UpdateBookingInput(
                booking_id=booking.id, company_id=COMPANY_ID, check_out=TOO_LONG, override_rules=True
            )
        )


async def test_the_search_refuses_it_for_every_flat():
    f = Flats()
    await f.flat()
    svc = CheckAvailabilityService(f.props, f.bookings, _build_price_calculator(pricing_repo=f.pricing))
    with pytest.raises(ValueError, match=REFUSED):
        await svc.search(COMPANY_ID, FIRST, TOO_LONG)


def test_the_guest_bot_takes_a_far_off_year_for_a_typo():
    today = date(2026, 12, 24)
    assert parse_range("с 10.01.2027 по 12.01.9999", today) is None
    assert parse_range("10.01.2027 - 12.01.2031", today) is None
    # The day after the last day there is: not an error, but no date either.
    assert parse_range("31.12.9999", today) is None
    assert parse_range("10.01.2027 - 12.01.2027", today) == DateRange(date(2027, 1, 10), date(2027, 1, 12))


def _closed(first: date, end: date) -> PropertyBlock:
    return PropertyBlock(
        id=uuid.uuid4(),
        company_id=COMPANY_ID,
        property_id=uuid.uuid4(),
        start_date=first,
        end_date=end,
        starts_at=datetime(first.year, first.month, first.day, 12),
        ends_at=datetime(end.year, end.month, end.day, 12),
    )


def test_nights_closed_for_ages_are_counted_at_once():
    ages = [_closed(date(2026, 1, 1 + n), date(9000 + n, 1, 1)) for n in range(20)]
    started = time.process_time()
    assert blocked_nights([], 14, 12, blocks=ages) == [(date(2026, 1, 1), date(9019, 1, 1))]
    # Night by night it is 50 million steps, a minute or more.
    assert time.process_time() - started < 1


async def test_only_the_days_asked_for_are_listed():
    f = Flats()
    prop = await f.flat()
    block = _closed(date(2026, 1, 1), date(2100, 1, 1))
    block.property_id = prop.id
    await f.bookings.add_block(block)
    taken = await taken_nights(f.bookings, prop, date(2030, 3, 1), date(2030, 3, 4))
    assert taken == {date(2030, 3, 1), date(2030, 3, 2), date(2030, 3, 3)}


@pytest.mark.parametrize(
    ("first", "end"), [(date(1, 1, 1), date(2030, 1, 1)), (date(2030, 1, 1), date(9999, 12, 31))]
)
def test_a_block_keeps_to_dates_a_calendar_can_count(first, end):
    with pytest.raises(ValidationError, match="between 2000 and 2100"):
        PropertyBlockCreate(start_date=first, end_date=end)


@pytest.mark.integration
async def test_the_api_answers_400_to_a_stay_of_ages(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)
    ages = {"check_in": "2030-07-01T14:00:00", "check_out": "9999-07-01T12:00:00"}
    answers = [
        await client.get("/api/v1/bookings/availability", params=ages),
        await client.post("/api/v1/bookings/calculate-price", json={"property_id": str(prop), **ages}),
        await client.post(
            "/api/v1/bookings",
            json={"property_id": str(prop), "guest_name": "Ерлан", "override_rules": True, **ages},
        ),
    ]
    assert [a.status_code for a in answers] == [400, 400, 400], [a.text for a in answers]
    assert all(REFUSED in a.json()["detail"] for a in answers)
