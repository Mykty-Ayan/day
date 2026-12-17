"""A door code on a booking: the way in for one stay.

The host who may see secrets sets and reads it; the guest reads it on the booking page once the
stay is paid (test_guest_panel.py). It stays out of lists, the CRM feed and the history.
"""

import hashlib
import json
import uuid
from datetime import datetime, timedelta
from decimal import Decimal

import pytest

from app.application.booking.create_booking import CreateBookingInput, CreateBookingService
from app.application.booking.update_booking import UpdateBookingInput, UpdateBookingService
from app.domain.auth.permissions import Permission
from app.domain.property.entities import PricingConfig
from tests.test_booking_services import (
    COMPANY_ID,
    FakeBookingAuditLogRepository,
    FakeBookingRepository,
    FakeDayPriceRepository,
    FakeDiscountRuleRepository,
    FakeGuestRepository,
    FakePricingConfigRepository,
    FakePropertyRepository,
    _build_price_calculator,
    _make_property,
)
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

DAY = datetime(2030, 7, 1, 14)


class Desk:
    """A company with one flat at 10 000 a night and a booking on it."""

    def __init__(self):
        self.bookings = FakeBookingRepository()
        self.audit = FakeBookingAuditLogRepository()
        props = FakePropertyRepository()
        pricing = FakePricingConfigRepository()
        calc = _build_price_calculator(
            pricing, discount_repo=FakeDiscountRuleRepository(), day_price_repo=FakeDayPriceRepository()
        )
        self.create = CreateBookingService(self.bookings, FakeGuestRepository(), props, self.audit, calc)
        self.update = UpdateBookingService(self.bookings, props, self.audit, calc)
        self.prop = _make_property()
        self._props, self._pricing = props, pricing

    async def book(self, **fields):
        await self._props.save(self.prop)
        await self._pricing.save(PricingConfig(property_id=self.prop.id, base_price=Decimal("10000")))
        return await self.create.execute(
            CreateBookingInput(
                company_id=COMPANY_ID, property_id=self.prop.id, guest_name="Ерлан", guest_phone="+77070000001",
                check_in=DAY, check_out=DAY + timedelta(days=2, hours=-2), **fields,
            )
        )

    async def set_code(self, booking, code):
        return await self.update.execute(
            UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, door_code=code)
        )

    async def history(self, booking):
        return [(log.field_name, log.old_value, log.new_value) for log in await self.audit.list_by_booking(booking.id)]


async def test_a_booking_is_made_with_a_code_and_its_history_does_not_name_it():
    desk = Desk()
    booking = await desk.book(door_code="4512#")
    assert booking.door_code == "4512#"
    assert await desk.history(booking) == [("*", None, None)]


async def test_a_code_is_set_changed_and_cleared_with_one_history_row_each_and_no_values():
    desk = Desk()
    booking = await desk.book()
    assert booking.door_code is None
    assert (await desk.set_code(booking, "1111")).door_code == "1111"
    assert (await desk.set_code(booking, "2222")).door_code == "2222"
    assert (await desk.set_code(booking, None)).door_code is None
    changed = [row for row in await desk.history(booking) if row[0] == "door_code"]
    assert changed == [("door_code", None, None)] * 3
    assert "1111" not in str(await desk.history(booking)) and "2222" not in str(await desk.history(booking))


async def test_the_same_code_again_is_no_change_and_leaves_no_row():
    desk = Desk()
    booking = await desk.book(door_code="1111")
    await desk.set_code(booking, "1111")
    await desk.set_code(booking, "  1111 ")
    assert [row for row in await desk.history(booking) if row[0] == "door_code"] == []


async def test_a_code_is_trimmed_and_an_empty_one_clears():
    desk = Desk()
    booking = await desk.book()
    assert (await desk.set_code(booking, "  4512 ")).door_code == "4512"
    assert (await desk.set_code(booking, "   ")).door_code is None


async def test_a_code_leaves_the_price_and_its_kind_as_they_were():
    desk = Desk()
    booking = await desk.book()
    by_hand = await desk.update.execute(
        UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, total_price=Decimal("15000"))
    )
    assert by_hand.total_price != by_hand.calculated_price
    after = await desk.set_code(booking, "4512")
    assert (after.total_price, after.calculated_price) == (by_hand.total_price, by_hand.calculated_price)


async def test_a_booking_at_days_price_stays_so_after_a_code():
    # price_was_system_set reads total == calculated: a code must not tip it.
    desk = Desk()
    booking = await desk.book()
    kept = await desk.set_code(booking, "4512")
    assert kept.total_price == kept.calculated_price == booking.calculated_price


def test_a_request_without_a_door_code_hashes_as_before_and_one_with_it_differs():
    # A CRM retry of a key saved before this release must find its booking.
    from app.presentation.api.v1.bookings import _request_hash
    from app.presentation.schemas.booking import BookingCreate

    body = BookingCreate(property_id=uuid.uuid4(), guest_name="Ерлан", check_in=DAY, check_out=DAY + timedelta(days=1))
    before = body.model_dump(
        mode="json", exclude={"override_rules", "agent_id", "total_price", "promo_code", "door_code"}
    )
    assert _request_hash(body) == hashlib.sha256(json.dumps(before, sort_keys=True).encode()).hexdigest()
    assert _request_hash(body.model_copy(update={"door_code": "4512"})) != _request_hash(body)


def test_the_schemas_trim_a_code_and_refuse_a_long_one():
    from pydantic import ValidationError

    from app.presentation.schemas.booking import BookingUpdate

    assert BookingUpdate(door_code="  4512 ").door_code == "4512"
    assert BookingUpdate(door_code="  ").door_code is None
    assert BookingUpdate(door_code="  ").model_fields_set == {"door_code"}
    with pytest.raises(ValidationError):
        BookingUpdate(door_code="1" * 33)


# ---------- HTTP against PostgreSQL ----------

STAY = {
    "guest_name": "Жалгас", "guest_phone": "+77079011161", "check_in": "2030-12-01T14:00:00",
    "check_out": "2030-12-03T12:00:00", "rental_mode": "daily", "adults_count": 1,
}
READER = (Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ)


async def _door_codes(client, path: str, key: str = "door_code") -> list:
    body = (await client.get(path)).json()
    items = body["items"] if isinstance(body, dict) and "items" in body else body
    return [item.get(key) for item in items]


@pytest.mark.integration
async def test_who_may_see_secrets_sets_and_reads_the_code(flat, monkeypatch):  # noqa: F811
    import app.application.booking.booking_feed as feed

    # The feed shows a change once it settled (30 s); here, at once.
    monkeypatch.setattr(feed, "FEED_SETTLE", timedelta(0))
    client, prop, use = flat
    use(*READER, Permission.PROPERTY_SECRETS_READ)
    made = await client.post("/api/v1/bookings", json={**STAY, "property_id": str(prop), "door_code": " 4512# "})
    assert made.status_code == 201, made.text
    assert made.json()["door_code"] == "4512#"
    booking = made.json()["id"]

    assert (await client.get(f"/api/v1/bookings/{booking}")).json()["booking"]["door_code"] == "4512#"
    patched = await client.patch(f"/api/v1/bookings/{booking}", json={"door_code": "7788"})
    assert patched.status_code == 200 and patched.json()["door_code"] == "7788"
    moved = await client.post(f"/api/v1/bookings/{booking}/status", json={"target_status": "confirmed"})
    assert moved.status_code == 200 and moved.json()["door_code"] == "7788"

    # Not in the lists, the feed, today, the export or the history's values.
    for path in ("/api/v1/bookings", "/api/v1/bookings/feed", "/api/v1/bookings/today"):
        assert "7788" not in (await client.get(path)).text, path
    detail = (await client.get(f"/api/v1/bookings/{booking}")).json()
    rows = [a for a in detail["audit_logs"] if a["field_name"] == "door_code"]
    assert len(rows) == 1 and (rows[0]["old_value"], rows[0]["new_value"]) == (None, None)
    assert "7788" not in json.dumps(detail["audit_logs"]) and "4512" not in json.dumps(detail["audit_logs"])

    cleared = await client.patch(f"/api/v1/bookings/{booking}", json={"door_code": ""})
    assert cleared.status_code == 200 and cleared.json()["door_code"] is None


@pytest.mark.integration
async def test_a_caller_without_the_right_sees_no_code_and_cannot_set_one(flat, monkeypatch):  # noqa: F811
    import app.application.booking.booking_feed as feed

    monkeypatch.setattr(feed, "FEED_SETTLE", timedelta(0))
    client, prop, use = flat
    use(*READER, Permission.PROPERTY_SECRETS_READ)
    made = await client.post("/api/v1/bookings", json={**STAY, "property_id": str(prop), "door_code": "4512"})
    booking = made.json()["id"]

    use(*READER)
    assert (await client.get(f"/api/v1/bookings/{booking}")).json()["booking"]["door_code"] is None
    for path in ("/api/v1/bookings", "/api/v1/bookings/feed"):
        assert "4512" not in (await client.get(path)).text, path
    # Nothing is changed by a caller who may not see it.
    refused = await client.patch(f"/api/v1/bookings/{booking}", json={"door_code": "9999"})
    assert refused.status_code == 403
    assert (await client.patch(f"/api/v1/bookings/{booking}", json={"door_code": None})).status_code == 403
    again = await client.post("/api/v1/bookings", json={**STAY, "property_id": str(prop), "door_code": "1234"})
    assert again.status_code == 403
    # Other edits of the booking still work and answer without the code.
    ok = await client.patch(f"/api/v1/bookings/{booking}", json={"notes": "late"})
    assert ok.status_code == 200 and ok.json()["door_code"] is None
    assert (await client.post(f"/api/v1/bookings/{booking}/status", json={"target_status": "confirmed"})).json()[
        "door_code"
    ] is None
    use(*READER, Permission.PROPERTY_SECRETS_READ)
    assert (await client.get(f"/api/v1/bookings/{booking}")).json()["booking"]["door_code"] == "4512"


@pytest.mark.integration
async def test_the_feed_and_the_list_never_carry_the_code_even_for_who_may_see_it(flat, monkeypatch):  # noqa: F811
    import app.application.booking.booking_feed as feed

    monkeypatch.setattr(feed, "FEED_SETTLE", timedelta(0))
    client, prop, use = flat
    use(*READER, Permission.PROPERTY_SECRETS_READ)
    made = await client.post("/api/v1/bookings", json={**STAY, "property_id": str(prop), "door_code": "4512"})
    assert made.status_code == 201, made.text
    assert await _door_codes(client, "/api/v1/bookings") == [None]
    assert await _door_codes(client, "/api/v1/bookings/feed") == [None]
    assert "4512" not in (await client.get("/api/v1/bookings/feed")).text
    assert "4512" not in (await client.get("/api/v1/bookings")).text


@pytest.mark.integration
async def test_a_crm_retry_with_a_key_saved_before_the_door_code_is_still_recognised(flat):  # noqa: F811
    client, prop, use = flat
    use(*READER, Permission.PROPERTY_SECRETS_READ)
    headers = {"Idempotency-Key": f"deal-{uuid.uuid4()}"}
    body = {**STAY, "property_id": str(prop)}
    first = await client.post("/api/v1/bookings", json=body, headers=headers)
    again = await client.post("/api/v1/bookings", json=body, headers=headers)
    assert (first.status_code, again.status_code) == (201, 200)
    assert again.headers["Idempotent-Replayed"] == "true" and again.json()["id"] == first.json()["id"]
