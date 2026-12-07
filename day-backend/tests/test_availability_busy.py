"""The search names the flats taken then, not only the free ones, and each free one's deposit.

The Mini App's new booking lists every flat sold that way: the free ones with a
price, the taken ones greyed with "busy until the 7th", and "3 of 5 free" above.
A flat busy then ends when the last stay or closed nights over the asked time end;
a flat not sold that way (by the night only, asked by the hour) is neither.
A free flat carries its deposit for the asked mode: the new booking's check shows it.
"""

from datetime import date, datetime

import pytest

from app.application.booking.check_availability import CheckAvailabilityService
from app.domain.auth.permissions import Permission
from app.domain.booking.entities import Booking, PropertyBlock
from app.domain.booking.value_objects import BookingStatus, RentalMode
from tests.test_booking_services import (
    COMPANY_ID,
    FakeBookingRepository,
    FakePropertyRepository,
    _build_price_calculator,
    _make_property,
)
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

NOW = datetime(2030, 12, 1, 12)


async def _search(units, check_in, check_out, *, bookings=(), blocks=(), mode=RentalMode.DAILY):
    properties = FakePropertyRepository()
    for unit in units:
        properties._properties[unit.id] = unit
    repo = FakeBookingRepository()
    for booking in bookings:
        await repo.create(booking)
    for block in blocks:
        await repo.add_block(block)
    svc = CheckAvailabilityService(properties, repo, _build_price_calculator(), now=lambda: NOW)
    free, busy = await svc.search(COMPANY_ID, check_in, check_out, rental_mode=mode, with_prices=False)
    return [item.property.id for item in free], {item.property.id: item.until for item in busy}


def _stay(unit, check_in, check_out):
    return Booking(company_id=COMPANY_ID, property_id=unit.id, status=BookingStatus.CONFIRMED,
                   check_in=check_in, check_out=check_out)


@pytest.mark.asyncio
async def test_a_taken_flat_is_busy_until_the_last_stay_over_the_asked_nights_ends():
    free, taken, closed = _make_property(), _make_property(), _make_property()
    bookings = [_stay(taken, datetime(2030, 12, 5, 14), datetime(2030, 12, 7, 12)),
                _stay(taken, datetime(2030, 12, 7, 14), datetime(2030, 12, 9, 12))]
    repair = PropertyBlock(company_id=COMPANY_ID, property_id=closed.id, start_date=date(2030, 12, 6),
                           end_date=date(2030, 12, 10), starts_at=datetime(2030, 12, 6, 12),
                           ends_at=datetime(2030, 12, 10, 12))

    found, busy = await _search([free, taken, closed], date(2030, 12, 6), date(2030, 12, 8),
                                bookings=bookings, blocks=[repair])

    assert found == [free.id]
    assert busy == {taken.id: datetime(2030, 12, 9, 12), closed.id: datetime(2030, 12, 10, 12)}


@pytest.mark.asyncio
async def test_a_flat_not_sold_that_way_is_neither_free_nor_busy():
    nightly = _make_property(rental_mode=RentalMode.DAILY)
    taken = _stay(nightly, datetime(2030, 12, 6, 14), datetime(2030, 12, 7, 12))

    found, busy = await _search([nightly], datetime(2030, 12, 6, 16), datetime(2030, 12, 6, 19),
                                bookings=[taken], mode=RentalMode.HOURLY)

    assert (found, busy) == ([], {})


@pytest.mark.integration
async def test_the_endpoint_lists_the_busy_flats_only_when_asked_and_a_free_flats_deposit(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    saved = await client.put(f"/api/v1/properties/{prop}/pricing", json={"base_price": 20000, "default_deposit": 10000})
    assert saved.status_code == 200, saved.text
    made = await client.post("/api/v1/bookings", json={
        "property_id": str(prop), "guest_name": "Айгерим", "guest_phone": "+77015551234",
        "check_in": "2030-12-05T14:00:00", "check_out": "2030-12-07T12:00:00", "rental_mode": "daily",
        "adults_count": 2,
    })
    assert made.status_code == 201, made.text
    asked = {"check_in": "2030-12-06T14:00:00", "check_out": "2030-12-08T12:00:00", "rental_mode": "daily"}

    plain = (await client.get("/api/v1/bookings/availability", params=asked)).json()
    with_busy = (await client.get("/api/v1/bookings/availability", params={**asked, "include_busy": True})).json()

    assert plain["busy"] == []
    assert [(b["property_id"], b["busy_until"]) for b in with_busy["busy"]] == [(str(prop), "2030-12-07T12:00:00")]
    assert str(prop) not in [item["property_id"] for item in with_busy["items"]]
    after = (await client.get("/api/v1/bookings/availability", params={**asked, "check_in": "2030-12-08T14:00:00",
                                                                     "check_out": "2030-12-09T12:00:00"})).json()
    assert [(item["property_id"], item["deposit"]) for item in after["items"]] == [(str(prop), 10000)]
