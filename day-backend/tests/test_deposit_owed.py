"""The deposit a booking still waits for: the Mini App's home marks it "deposit not received".

The flat's deposit for the stay's mode counts until a deposit of the booking is received
(marked paid, held or returned); a pending one was only written down. A stay that is over or
cancelled waits for nothing, and neither does a flat with no deposit set.
"""

from datetime import datetime
from decimal import Decimal

import pytest

from app.domain.auth.permissions import Permission
from app.domain.booking.deposit_owed import deposit_owed
from app.domain.booking.entities import Booking
from app.domain.booking.value_objects import BookingStatus, DepositStatus, RentalMode
from app.domain.property.entities import PricingConfig
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

_PRICES = PricingConfig(default_deposit=Decimal("10000"), hourly_deposit=Decimal("5000"))


def _stay(**kw) -> Booking:
    return Booking(check_in=datetime(2030, 12, 1, 14), check_out=datetime(2030, 12, 2, 12),
                   status=BookingStatus.CONFIRMED, **kw)


def test_the_deposit_of_the_stays_mode_is_owed_until_one_is_received():
    assert deposit_owed(_stay(), _PRICES, []) == Decimal("10000")
    assert deposit_owed(_stay(rental_mode=RentalMode.HOURLY), _PRICES, []) == Decimal("5000")
    # Written down, not in hand.
    assert deposit_owed(_stay(), _PRICES, [DepositStatus.PENDING]) == Decimal("10000")
    for received in (DepositStatus.PAID, DepositStatus.HELD, DepositStatus.PARTIALLY_HELD, DepositStatus.RETURNED):
        assert deposit_owed(_stay(), _PRICES, [DepositStatus.PENDING, received]) == 0


def test_a_stay_that_is_over_or_a_flat_without_a_deposit_owes_none():
    for done in (BookingStatus.CHECKED_OUT, BookingStatus.COMPLETED, BookingStatus.CANCELLED):
        stay = _stay()
        stay.status = done
        assert deposit_owed(stay, _PRICES, []) == 0
    assert deposit_owed(_stay(), None, []) == 0
    assert deposit_owed(_stay(), PricingConfig(), []) == 0


@pytest.mark.integration
async def test_the_list_and_the_card_show_the_deposit_until_it_is_taken(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    saved = await client.put(f"/api/v1/properties/{prop}/pricing", json={"base_price": 20000, "default_deposit": 10000})
    assert saved.status_code == 200, saved.text
    booking = (await client.post("/api/v1/bookings", json={
        "property_id": str(prop), "guest_name": "Айгерим", "guest_phone": "+77015551234",
        "check_in": "2030-12-01T14:00:00", "check_out": "2030-12-02T12:00:00", "rental_mode": "daily",
        "adults_count": 2,
    })).json()

    async def owed() -> tuple[float, float]:
        listed = (await client.get("/api/v1/bookings", params={"property_id": str(prop)})).json()["items"]
        card = (await client.get(f"/api/v1/bookings/{booking['id']}")).json()["booking"]
        return listed[0]["deposit_owed"], card["deposit_owed"]

    assert await owed() == (10000, 10000)
    deposit = (await client.post(f"/api/v1/bookings/{booking['id']}/deposits", json={"amount": 10000})).json()
    # Written down only.
    assert await owed() == (10000, 10000)
    action = f"/api/v1/bookings/{booking['id']}/deposits/{deposit['id']}/action"
    taken = await client.post(action, json={"action": "pay"})
    assert taken.status_code == 200, taken.text
    assert await owed() == (0, 0)
