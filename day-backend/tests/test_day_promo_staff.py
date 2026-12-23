"""Day's staff make and switch Day's promo codes, through the HTTP routes with a real sign-in.
The plan of 0.15.0, sections 7 and 8 (PR 3). Storage is in test_day_promo_store."""

import secrets
import uuid
from datetime import datetime

import pytest

from tests import test_catalog_review as review
from tests.test_catalog_review import _host, _register, _sql, _staff
from tests.test_day_promo_store import _add, _booking, _code, _company, _name, _phone, _seed, _session

# The client of test_catalog_review: the same sign-in, hosts and shared database.
api = review.api

URL = "/api/v1/day/promo-codes"
HOST_URL = "/api/v1/promo-codes"
ITEM_KEYS = {
    "id", "code", "discount_percent", "discount_fixed", "book_until", "stay_from", "stay_until", "min_nights",
    "max_uses", "once_per_guest", "calendar_nights", "is_active", "created_at", "uses", "hosts",
}


async def _make(api, staff, **fields):
    return await api.post(URL, headers=staff.headers, json={"code": _name(), "discount_percent": "10", **fields})


async def _join(promo_id: str, company_id: str) -> None:
    from app.infrastructure.repositories.promo import SqlPromoCodeRepository

    async with _session() as session:
        await SqlPromoCodeRepository(session).join_day(
            uuid.UUID(promo_id), uuid.UUID(company_id), uuid.uuid4(), datetime.utcnow()
        )


async def _leave(promo_id: str, company_id: str) -> None:
    from app.infrastructure.repositories.promo import SqlPromoCodeRepository

    async with _session() as session:
        await SqlPromoCodeRepository(session).leave_day(uuid.UUID(promo_id), uuid.UUID(company_id), datetime.utcnow())


@pytest.mark.integration
async def test_a_staff_member_makes_a_code_sees_it_in_the_list_and_opens_it(api):
    staff = await _staff(api)
    made = await _make(api, staff, max_uses=5, once_per_guest=True, min_nights=2)
    assert made.status_code == 201, made.text
    code = made.json()
    assert set(code) == ITEM_KEYS
    assert (code["uses"], code["hosts"], code["is_active"], code["max_uses"]) == (0, 0, True, 5)

    listed = (await api.get(URL, headers=staff.headers)).json()
    assert [c for c in listed if c["id"] == code["id"]] == [code]

    opened = (await api.get(f"{URL}/{code['id']}", headers=staff.headers)).json()
    assert set(opened) == ITEM_KEYS | {"participants"}
    assert opened["participants"] == [] and opened["code"] == code["code"]


@pytest.mark.integration
async def test_a_name_is_taken_by_a_hosts_code_a_guests_code_or_another_day_code(api):
    from app.infrastructure.models.guest_app import GuestAccountModel

    staff = await _staff(api)
    host_code = await _add(_code(await _company(), is_active=False))
    personal = "".join(secrets.choice("23456789ABCDEFGHJKMNPQRSTUVWXYZ") for _ in range(7))
    await _seed(GuestAccountModel(id=uuid.uuid4(), phone=_phone(), language="ru", referral_code=personal))
    first = await _make(api, staff)
    assert first.status_code == 201

    for name in (host_code.code, personal, first.json()["code"], f" {first.json()['code'].lower()} "):
        answer = await api.post(URL, headers=staff.headers, json={"code": name, "discount_percent": "10"})
        assert answer.status_code == 409, (name, answer.text)

    # Nothing is left behind: no Day code of any of these names but the one made first.
    for name in (host_code.code, personal):
        assert (await _sql(api, "SELECT count(*) FROM promo_codes WHERE code = :c AND company_id IS NULL",
                           c=name)).scalar() == 0
    assert (await _sql(api, "SELECT count(*) FROM promo_codes WHERE code = :c AND company_id IS NULL",
                       c=first.json()["code"])).scalar() == 1
    assert (await _sql(api, "SELECT count(*) FROM promo_codes WHERE code = :c", c=host_code.code)).scalar() == 1


@pytest.mark.integration
async def test_the_rules_of_a_hosts_code_hold_for_a_day_code(api):
    staff = await _staff(api)
    bad = [
        {"discount_percent": "51"},
        {"discount_percent": "10", "discount_fixed": "1000"},
        {"discount_percent": None},
        {"code": "bad name!"},
        {"code": ""},
        {"min_nights": 0},
        {"max_uses": 0},
        {"stay_from": "2030-02-01", "stay_until": "2030-01-01"},
    ]
    for fields in bad:
        body = {"code": _name(), "discount_percent": "10", **fields}
        assert (await api.post(URL, headers=staff.headers, json=body)).status_code == 422, fields
    # An unknown field is turned away too, a company_id among them.
    for extra in ({"company_id": str(uuid.uuid4())}, {"is_active": False}, {"x": 1}):
        assert (await _make(api, staff, **extra)).status_code == 422, extra
    assert (await _make(api, staff, discount_percent=None, discount_fixed="5000")).status_code == 201


@pytest.mark.integration
async def test_only_is_active_changes_and_it_goes_off_and_on(api):
    staff = await _staff(api)
    code = (await _make(api, staff, max_uses=3)).json()
    path = f"{URL}/{code['id']}"
    for body in (
        {"discount_percent": "20"}, {"max_uses": 9}, {"code": "OTHER"}, {"is_active": False, "min_nights": 3},
        {}, {"is_active": None},
    ):
        assert (await api.patch(path, headers=staff.headers, json=body)).status_code == 422, body
    assert (await api.get(path, headers=staff.headers)).json() == {**code, "participants": []}

    off = await api.patch(path, headers=staff.headers, json={"is_active": False})
    assert off.status_code == 200 and off.json() == {**code, "is_active": False}
    on = await api.patch(path, headers=staff.headers, json={"is_active": True})
    assert on.json() == code


@pytest.mark.integration
async def test_a_hosts_code_is_not_found_by_the_staff_and_stays_as_it_was(api):
    staff, host = await _staff(api), await _register(api)
    made = await api.post(HOST_URL, headers=host.headers, json={"code": _name(), "discount_percent": "10"})
    assert made.status_code == 201, made.text
    path = f"{URL}/{made.json()['id']}"
    assert (await api.get(path, headers=staff.headers)).status_code == 404
    assert (await api.patch(path, headers=staff.headers, json={"is_active": False})).status_code == 404
    assert made.json()["id"] not in [c["id"] for c in (await api.get(URL, headers=staff.headers)).json()]
    mine = [c for c in (await api.get(HOST_URL, headers=host.headers)).json() if c["id"] == made.json()["id"]]
    assert mine[0]["is_active"] is True


@pytest.mark.integration
async def test_the_participants_are_those_who_take_part_now_and_nothing_more_is_said(api):
    staff = await _staff(api)
    munar, munar_slug = await _host(api)
    altyn, altyn_slug = await _host(api)
    gone, _ = await _host(api)
    quiet = await _register(api)
    code = (await _make(api, staff)).json()
    for person in (munar, altyn, gone, quiet):
        await _join(code["id"], person.company_id)
    await _leave(code["id"], gone.company_id)
    # Two bookings at Munar, one at Altyn, one at a host that left: the total keeps it.
    for person, n in ((munar, 2), (altyn, 1), (gone, 1)):
        for day in range(n):
            await _booking(uuid.UUID(person.company_id), uuid.UUID(code["id"]), _phone(), days=day)

    listed = [c for c in (await api.get(URL, headers=staff.headers)).json() if c["id"] == code["id"]][0]
    assert (listed["uses"], listed["hosts"]) == (4, 3)

    opened = (await api.get(f"{URL}/{code['id']}", headers=staff.headers)).json()
    assert (opened["uses"], opened["hosts"]) == (4, 3)
    assert {p["company_name"] for p in opened["participants"]} == {"Host"}
    by_id = {p["company_id"]: p for p in opened["participants"]}
    assert set(by_id) == {munar.company_id, altyn.company_id, quiet.company_id}
    assert all(set(p) == {"company_id", "company_name", "site_slug", "uses"} for p in by_id.values())
    assert (by_id[munar.company_id]["site_slug"], by_id[munar.company_id]["uses"]) == (munar_slug, 2)
    assert (by_id[altyn.company_id]["site_slug"], by_id[altyn.company_id]["uses"]) == (altyn_slug, 1)
    assert (by_id[quiet.company_id]["site_slug"], by_id[quiet.company_id]["uses"]) == (None, 0)
