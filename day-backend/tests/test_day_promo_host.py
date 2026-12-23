"""A host's side of Day's promo codes: the codes it sees, and its owner joining or leaving one (and so agreeing
to pay the discount). Through the HTTP routes with a real sign-in, two companies. The plan of 0.15.0,
sections 7 and 8 (PR 4); the staff's side is in test_day_promo_staff, the check at a booking in
test_day_promo_check."""

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from tests import test_catalog_review as review
from tests.test_catalog_review import _register, _sql
from tests.test_day_promo_store import _add, _booking, _code, _phone, _seed
from tests.test_referral_friend import _stay

# The client of test_catalog_review: the same sign-in and shared database.
api = review.api

URL = "/api/v1/promo-codes/day"
KEYS = {
    "id", "code", "discount_percent", "discount_fixed", "book_until", "stay_from", "stay_until", "min_nights",
    "max_uses", "once_per_guest", "calendar_nights", "is_active", "created_at", "uses", "expired", "joined",
}


async def _day_code(**fields) -> str:
    return str((await _add(_code(None, **fields))).id)


async def _flat(company_id: str) -> str:
    """A flat of this company at 20 000 a night."""
    from app.infrastructure.models.property import PricingConfigModel
    from tests.test_property_tag_filter import _flat as flat

    room = flat(uuid.UUID(company_id), "Т")
    await _seed(room, PricingConfigModel(property_id=room.id, base_price=Decimal("20000")))
    return str(room.id)


async def _book(api, person, flat: str, code: str, first: int):
    return await api.post("/api/v1/bookings", headers=person.headers, json={
        "property_id": flat, "guest_name": "Бек", "guest_phone": _phone(), "promo_code": code, "source": "direct",
        **_stay(first, 1),
    })


async def _seen(api, person, promo_id: str) -> dict | None:
    answer = await api.get(URL, headers=person.headers)
    assert answer.status_code == 200, answer.text
    return next((c for c in answer.json() if c["id"] == promo_id), None)


async def _put(api, person, promo_id: str, body):
    return await api.put(f"{URL}/{promo_id}/participation", headers=person.headers, json=body)


async def _row(api, promo_id: str, company_id: str):
    return (await _sql(
        api, "SELECT joined_by, joined_at, left_at FROM promo_code_hosts WHERE promo_code_id = :p AND company_id = :c",
        p=promo_id, c=company_id,
    )).one_or_none()


async def _member(api, owner, role: str) -> dict:
    email = f"{role}-{uuid.uuid4().hex[:8]}@example.com"
    made = await api.post("/api/v1/users", headers=owner.headers,
                          json={"email": email, "password": "long-enough-pass", "role": role})
    assert made.status_code == 201, made.text
    login = await api.post("/api/v1/auth/login", json={"email": email, "password": "long-enough-pass"})
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


async def _key(api, owner, scopes: list[str]) -> dict:
    made = await api.post("/api/v1/api-keys", headers=owner.headers, json={"name": "key", "scopes": scopes})
    assert made.status_code == 201, made.text
    return {"X-API-Key": made.json()["key"]}


# ---------- Joining, booking, leaving ----------


@pytest.mark.integration
async def test_the_owner_joins_a_code_and_a_booking_with_it_then_passes(api):
    # Example 1: a night of 20 000, the code −10 %: 18 000 at a host that takes part.
    owner = await _register(api)
    flat, promo_id = await _flat(owner.company_id), await _day_code()
    code = await _seen(api, owner, promo_id)
    assert set(code) == KEYS
    assert (code["joined"], code["uses"], code["is_active"], code["expired"]) == (False, 0, True, False)
    assert _reason(await _book(api, owner, flat, code["code"], 2)) == "unknown"

    before = datetime.utcnow()
    joined = await _put(api, owner, promo_id, {"joined": True})
    assert joined.status_code == 200, joined.text
    assert joined.json() == {**code, "joined": True}
    assert (await _seen(api, owner, promo_id))["joined"] is True
    joined_by, joined_at, left_at = await _row(api, promo_id, owner.company_id)
    assert (str(joined_by), left_at) == (owner.id, None)
    assert before - timedelta(seconds=1) <= joined_at <= datetime.utcnow()

    booked = await _book(api, owner, flat, code["code"], 2)
    assert booked.status_code == 201, booked.text
    assert (booked.json()["total_price"], booked.json()["promo_kind"]) == (18000, "day")
    assert (await _seen(api, owner, promo_id))["uses"] == 1


@pytest.mark.integration
async def test_leaving_keeps_the_booking_made_and_refuses_a_new_one_and_joining_again_works(api):
    # Example 5: the host leaves; Бек's booking stays at 18 000, a new booking with the code reads "unknown".
    owner = await _register(api)
    flat, promo_id = await _flat(owner.company_id), await _day_code()
    await _put(api, owner, promo_id, {"joined": True})
    booked = (await _book(api, owner, flat, (await _seen(api, owner, promo_id))["code"], 2)).json()

    left = await _put(api, owner, promo_id, {"joined": False})
    assert left.status_code == 200, left.text
    assert (left.json()["joined"], left.json()["uses"]) == (False, 1)
    assert (await _row(api, promo_id, owner.company_id))[2] is not None
    assert _reason(await _book(api, owner, flat, booked["promo_code"], 5)) == "unknown"
    kept = (await api.get(f"/api/v1/bookings/{booked['id']}", headers=owner.headers)).json()["booking"]
    assert (kept["total_price"], kept["promo_code"], kept["promo_kind"]) == (18000, booked["promo_code"], "day")

    # Joining again writes who and when anew and clears the leaving.
    first_at = (await _row(api, promo_id, owner.company_id))[1]
    await _sql(api, "UPDATE promo_code_hosts SET joined_by = :u WHERE promo_code_id = :p AND company_id = :c",
               u=str(uuid.uuid4()), p=promo_id, c=owner.company_id)
    again = await _put(api, owner, promo_id, {"joined": True})
    assert again.status_code == 200 and again.json()["joined"] is True
    joined_by, joined_at, left_at = await _row(api, promo_id, owner.company_id)
    assert (str(joined_by), left_at) == (owner.id, None) and joined_at > first_at
    assert (await _book(api, owner, flat, booked["promo_code"], 5)).status_code == 201


def _reason(answer) -> str:
    assert answer.status_code == 422, answer.text
    return answer.json()["detail"]["reason"]


# ---------- Who may ----------


@pytest.mark.integration
async def test_only_the_owner_joins_or_leaves_and_a_key_with_every_permission_does_not(api):
    # Example 10: an API key with every permission joining gets 403.
    from app.infrastructure.security import create_guest_token

    owner = await _register(api)
    promo_id = await _day_code()
    scopes = (await api.get("/api/v1/api-keys/scopes", headers=owner.headers)).json()
    callers = {
        # who: (headers, the list, the change)
        "manager": (await _member(api, owner, "manager"), 200, 403),
        "cleaner": (await _member(api, owner, "cleaner"), 403, 403),
        "crm key": (await _key(api, owner, ["bookings:read", "bookings:write", "properties:read"]), 403, 403),
        "key with every permission": (await _key(api, owner, scopes), 200, 403),
        "guest token": ({"Authorization": f"Bearer {create_guest_token(uuid.uuid4(), 0)}"}, 401, 401),
        "nobody": ({}, 401, 401),
    }
    for who, (headers, read, change) in callers.items():
        assert (await api.get(URL, headers=headers)).status_code == read, who
        for joined in (True, False):
            answer = await api.put(f"{URL}/{promo_id}/participation", headers=headers, json={"joined": joined})
            assert answer.status_code == change, (who, joined, answer.text)
    assert await _row(api, promo_id, owner.company_id) is None

    # The manager sees the code the owner joined, and cannot leave it.
    await _put(api, owner, promo_id, {"joined": True})
    manager = callers["manager"][0]
    seen = [c for c in (await api.get(URL, headers=manager)).json() if c["id"] == promo_id][0]
    assert seen["joined"] is True
    answer = await api.put(f"{URL}/{promo_id}/participation", headers=manager, json={"joined": False})
    assert answer.status_code == 403
    assert (await _row(api, promo_id, owner.company_id))[2] is None


# ---------- Two companies ----------


@pytest.mark.integration
async def test_a_host_sees_only_its_own_participation_and_bookings(api):
    a, b = await _register(api), await _register(api)
    promo_id = await _day_code(max_uses=50)
    seen_before = await _seen(api, a, promo_id)

    assert (await _put(api, b, promo_id, {"joined": True})).status_code == 200
    for days in range(3):
        await _booking(uuid.UUID(b.company_id), uuid.UUID(promo_id), _phone(), days=days)
    assert await _seen(api, a, promo_id) == seen_before
    assert set(seen_before) == KEYS and (seen_before["joined"], seen_before["uses"]) == (False, 0)
    assert (await _seen(api, b, promo_id))["uses"] == 3

    await _put(api, a, promo_id, {"joined": True})
    await _booking(uuid.UUID(a.company_id), uuid.UUID(promo_id), _phone(), days=5)
    mine = await _seen(api, a, promo_id)
    assert (mine["joined"], mine["uses"], mine["max_uses"]) == (True, 1, 50)
    assert (await _seen(api, b, promo_id))["uses"] == 3

    # Whatever A sends, B's row stays: the company is the session's, never the body's or the address's.
    b_row = await _row(api, promo_id, b.company_id)
    assert (await _put(api, a, promo_id, {"joined": False})).status_code == 200
    assert (await _put(api, a, promo_id, {"joined": False, "company_id": b.company_id})).status_code == 422
    assert (await _put(api, a, b.company_id, {"joined": False})).status_code == 404
    assert await _row(api, promo_id, b.company_id) == b_row
    assert (await _seen(api, b, promo_id))["joined"] is True


@pytest.mark.integration
async def test_a_hosts_code_or_an_unknown_id_is_not_found_and_nothing_is_written(api):
    # Example 10: the host sends participation with its own code's id: 404.
    a, b = await _register(api), await _register(api)
    own = await api.post("/api/v1/promo-codes", headers=a.headers, json={"code": f"H{uuid.uuid4().hex[:8]}",
                                                                         "discount_percent": "10"})
    other = await api.post("/api/v1/promo-codes", headers=b.headers, json={"code": f"H{uuid.uuid4().hex[:8]}",
                                                                           "discount_percent": "10"})
    ids = [own.json()["id"], other.json()["id"], str(uuid.uuid4())]
    for promo_id in ids:
        for joined in (True, False):
            assert (await _put(api, a, promo_id, {"joined": joined})).status_code == 404, (promo_id, joined)
    count = await _sql(api, "SELECT count(*) FROM promo_code_hosts WHERE promo_code_id = ANY(:ids)",
                       ids=[uuid.UUID(i) for i in ids])
    assert count.scalar() == 0
    listed = {c["id"] for c in (await api.get(URL, headers=a.headers)).json()}
    assert not listed & set(ids)


# ---------- Switched off and past its last day ----------


@pytest.mark.integration
async def test_a_code_off_or_past_its_last_day_is_not_joined_but_is_left_and_stays_listed_once_joined(api):
    owner = await _register(api)
    off, expired = await _day_code(is_active=False), await _day_code(book_until=date.today() - timedelta(days=2))
    for promo_id in (off, expired):
        assert (await _put(api, owner, promo_id, {"joined": True})).status_code == 409, promo_id
        assert await _row(api, promo_id, owner.company_id) is None
        assert await _seen(api, owner, promo_id) is None
        # Leaving one never joined passes and writes nothing.
        left = await _put(api, owner, promo_id, {"joined": False})
        assert left.status_code == 200 and left.json()["joined"] is False
        assert await _row(api, promo_id, owner.company_id) is None
    assert ((await _put(api, owner, off, {"joined": False})).json()["is_active"]) is False
    assert ((await _put(api, owner, expired, {"joined": False})).json()["expired"]) is True

    # Joined while it worked: after Day switches it off or its last day passes, it is still listed and can be left.
    later, last_day = await _day_code(), await _day_code(book_until=date.today() + timedelta(days=2))
    for promo_id in (later, last_day):
        assert (await _put(api, owner, promo_id, {"joined": True})).status_code == 200
    await _sql(api, "UPDATE promo_codes SET is_active = false WHERE id = :p", p=later)
    await _sql(api, "UPDATE promo_codes SET book_until = :d WHERE id = :p", p=last_day,
               d=date.today() - timedelta(days=2))
    for promo_id, field, value in ((later, "is_active", False), (last_day, "expired", True)):
        seen = await _seen(api, owner, promo_id)
        assert (seen[field], seen["joined"]) == (value, True)
        left = await _put(api, owner, promo_id, {"joined": False})
        assert left.status_code == 200 and left.json()["joined"] is False
        # Left: still listed, as one the company took part in.
        assert (await _seen(api, owner, promo_id))["joined"] is False


@pytest.mark.integration
async def test_twice_is_fine_and_another_field_is_refused(api):
    owner = await _register(api)
    promo_id = await _day_code()
    for joined in (True, True, False, False):
        answer = await _put(api, owner, promo_id, {"joined": joined})
        assert (answer.status_code, answer.json()["joined"]) == (200, joined)
    left_at = (await _row(api, promo_id, owner.company_id))[2]
    assert (await _put(api, owner, promo_id, {"joined": False})).status_code == 200
    # The first leaving's time stays.
    assert (await _row(api, promo_id, owner.company_id))[2] == left_at
    for body in ({"joined": True, "x": 1}, {}, {"joined": None}, {"joined": "maybe"}):
        assert (await _put(api, owner, promo_id, body)).status_code == 422, body
