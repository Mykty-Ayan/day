"""A guest found by phone says how many bookings they have.

The Mini App's new booking greets a number it knows: "A known guest: Madina T.,
3 bookings. The booking goes under her name." Cancelled bookings do not count,
and only the lookup by phone counts them.
"""

import pytest

from app.domain.auth.permissions import Permission
from tests.test_property_facts import flat  # noqa: F401  (a fixture)


@pytest.mark.integration
async def test_a_phone_lookup_counts_the_guests_bookings_not_cancelled(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)

    async def book(day: int) -> str:
        made = await client.post("/api/v1/bookings", json={
            "property_id": str(prop), "guest_name": "Мадина", "guest_phone": "+77771234567",
            "check_in": f"2030-12-{day:02d}T14:00:00", "check_out": f"2030-12-{day + 1:02d}T12:00:00",
            "rental_mode": "daily", "adults_count": 2,
        })
        assert made.status_code == 201, made.text
        return made.json()["id"]

    await book(1)
    await book(3)
    cancelled = await book(5)
    status = await client.post(f"/api/v1/bookings/{cancelled}/status", json={"target_status": "cancelled"})
    assert status.status_code == 200, status.text

    found = (await client.get("/api/v1/guests", params={"phone": "87771234567"})).json()["items"]
    assert [(g["name"], g["bookings_count"]) for g in found] == [("Мадина", 2)]
    listed = (await client.get("/api/v1/guests", params={"search": "Мадина"})).json()["items"]
    assert [g["bookings_count"] for g in listed] == [None]
