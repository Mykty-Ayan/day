"""A Day code at a booking: found at a host that takes part, refused as no such code elsewhere, its
uses and "one booking a number" counted across every host. The plan of 0.15.0, section 7 and its
examples (a night of 20 000, ZIMA −10 %); how the code is stored is in test_day_promo_store.py."""

import asyncio
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from app.domain.auth.permissions import Permission
from app.domain.promo.entities import PromoCode, PromoRefusedError
from tests.test_day_promo_store import _booking, _name, _repo, _session
from tests.test_property_facts import flat  # noqa: F401  (a fixture)
from tests.test_referral_friend import _as_user, _db, _long_stay_rule, _phone, _saved, _stay

_HOST = (
    Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE,
    Permission.SETTINGS_READ, Permission.SETTINGS_WRITE,
)
# The flat's page books from today on; the cabinet any day.
PAGE_DAY = date.today() + timedelta(days=30)


def _as(company_id: uuid.UUID) -> None:
    """The host's API key, as the CRM holds it."""
    from app.main import app
    from app.presentation.api.deps import Principal, get_principal

    principal = Principal(
        company_id=company_id, permissions=frozenset(_HOST), kind="api_key", api_key_id=uuid.uuid4(),
        actor_id=uuid.uuid4(),
    )
    app.dependency_overrides[get_principal] = lambda: principal


async def _host(mode: str = "daily", **pricing) -> tuple[uuid.UUID, uuid.UUID]:
    """A company with one flat at 20 000 a night: its id and the flat's."""
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.property import PricingConfigModel
    from tests.test_property_tag_filter import _flat

    company = uuid.uuid4()
    room = _flat(company, "Т9")
    room.rental_mode = mode
    await _db(
        CompanyModel(id=company, name=f"Day code check {company.hex[:6]}"),
        room,
        PricingConfigModel(property_id=room.id, base_price=Decimal("20000"), **pricing),
    )
    return company, room.id


async def _day_code(*hosts: uuid.UUID, **fields) -> PromoCode:
    """A Day code of 10 % that these companies take part in."""
    async with _session() as session:
        repo = _repo(session)
        promo = await repo.add_day(PromoCode(company_id=None, code=_name(), discount_percent=Decimal("10"), **fields))
        for company in hosts:
            await repo.join_day(promo.id, company, uuid.uuid4(), datetime.utcnow())
        return promo


async def _leave(promo_id: uuid.UUID, company: uuid.UUID) -> None:
    async with _session() as session:
        await _repo(session).leave_day(promo_id, company, datetime.utcnow())


async def _uses(promo_id: uuid.UUID) -> int:
    async with _session() as session:
        return await _repo(session).count_day_uses(promo_id, now=datetime.utcnow())


async def _book(client, company, prop, promo: str | None, phone: str | None, first: int = 2, nights: int = 1, **body):
    """A booking with the host's API key, as the CRM makes one."""
    _as(company)
    return await client.post(
        "/api/v1/bookings", headers={"Idempotency-Key": uuid.uuid4().hex},
        json={"property_id": str(prop), "guest_name": "Бек", "guest_phone": phone, "promo_code": promo,
              **_stay(first, nights), **body},
    )


async def _by_hand(client, company, prop, promo: str, phone: str, first: int = 2):
    """A booking the owner types in the cabinet, the number spaced as typed."""
    _as_user(company)
    return await client.post("/api/v1/bookings", json={
        "property_id": str(prop), "guest_name": "Айгерим", "promo_code": promo, "source": "direct",
        "guest_phone": f"{phone[:2]} {phone[2:5]} {phone[5:8]} {phone[8:]}", **_stay(first, 1),
    })


async def _price(client, company, prop, promo: str, phone: str | None = None, nights: int = 1):
    _as(company)
    return await client.post("/api/v1/bookings/calculate-price", json={
        "property_id": str(prop), "promo_code": promo, "guest_phone": phone, **_stay(2, nights),
    })


async def _page(client, company, prop) -> str:
    """The flat's public code, with the company's site set up."""
    _as(company)
    site = await client.put("/api/v1/site", json={"slug": f"t-{uuid.uuid4().hex[:8]}", "title": "Хост"})
    assert site.status_code == 200, site.text
    return (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]


def _night(days_later: int = 0) -> dict:
    day = PAGE_DAY + timedelta(days=days_later)
    return {"check_in": day.isoformat(), "check_out": (day + timedelta(days=1)).isoformat(), "guests": 1}


async def _quote(client, page: str, promo: str) -> dict:
    answer = await client.get(f"/api/v1/public/stays/{page}/quote", params={**_night(), "promo": promo})
    assert answer.status_code == 200, answer.text
    return answer.json()


async def _from_page(client, page: str, promo: str, phone: str, days_later: int = 0):
    return await client.post(f"/api/v1/public/stays/{page}/book",
                             json={**_night(days_later), "name": "Бек", "phone": phone, "promo": promo})


def _reason(answer) -> tuple[int, str]:
    return answer.status_code, answer.json()["detail"]["reason"]


# ---------- Examples of section 7 ----------


@pytest.mark.integration
async def test_a_day_code_takes_ten_percent_where_the_host_takes_part_and_is_unknown_elsewhere(flat):  # noqa: F811
    # Example 1: Бек at Munar, 18 000; at «Алтын Хоум», which does not take part, 20 000.
    client = flat[0]
    (munar, m_flat), (altyn, a_flat) = await _host(), await _host()
    zima = await _day_code(munar)

    booked = await _book(client, munar, m_flat, f" {zima.code.lower()} ", _phone())
    assert booked.status_code == 201, booked.text
    answer = booked.json()
    assert (answer["total_price"], answer["promo_discount"]) == (18000, 2000)
    assert (answer["promo_code"], answer["promo_kind"]) == (zima.code, "day")
    _, terms, promo_code_id = await _saved(answer["id"])
    assert (promo_code_id, terms["kind"]) == (zima.id, "day")
    one = await client.get(f"/api/v1/bookings/{answer['id']}")
    assert one.json()["booking"]["promo_kind"] == "day"
    price = (await _price(client, munar, m_flat, zima.code)).json()
    assert (price["total"], price["promo_kind"], price["promo_refusal"]) == (18000, "day", None)
    quote = await _quote(client, await _page(client, munar, m_flat), zima.code)
    assert (quote["total"], quote["promo_code"], quote["promo_kind"]) == (18000, zima.code, "day")

    # Not taking part reads as no such code, byte for byte: the host does not learn the code exists.
    refused = await _book(client, altyn, a_flat, zima.code, _phone())
    no_such = await _book(client, altyn, a_flat, _name(), _phone())
    assert _reason(refused) == (422, "unknown")
    assert refused.content == no_such.content
    price = (await _price(client, altyn, a_flat, zima.code)).json()
    assert (price["total"], price["promo_kind"], price["promo_refusal"]) == (20000, None, "unknown")
    quote = await _quote(client, await _page(client, altyn, a_flat), zima.code)
    assert (quote["total"], quote["promo_code"], quote["promo_refusal"]) == (20000, None, "unknown")
    assert await _uses(zima.id) == 1


@pytest.mark.integration
async def test_one_booking_a_number_counts_every_host_and_only_when_booking(flat):  # noqa: F811
    # Example 2: Айгерим took ZIMA at Munar; at «Алтын Хоум» the price shows the discount, the booking is refused.
    client = flat[0]
    (munar, m_flat), (altyn, a_flat) = await _host(), await _host()
    zima = await _day_code(munar, altyn, once_per_guest=True)
    aigerim = _phone()
    assert (await _book(client, munar, m_flat, zima.code, aigerim)).status_code == 201

    # The price never checks the number: hers and a stranger's read the same.
    hers = await _price(client, altyn, a_flat, zima.code, aigerim)
    new = await _price(client, altyn, a_flat, zima.code, _phone())
    assert hers.status_code == 200, hers.text
    assert hers.content == new.content
    assert (hers.json()["total"], hers.json()["promo_kind"]) == (18000, "day")
    page = await _page(client, altyn, a_flat)
    assert (await _quote(client, page, zima.code))["total"] == 18000

    crm = await _book(client, altyn, a_flat, zima.code, aigerim)
    cabinet = await _by_hand(client, altyn, a_flat, zima.code, aigerim)
    site = await _from_page(client, page, zima.code, aigerim)
    assert [_reason(a) for a in (crm, cabinet, site)] == [(422, "unavailable")] * 3
    assert crm.content == cabinet.content
    assert await _uses(zima.id) == 1

    assert (await _book(client, altyn, a_flat, zima.code, _phone())).status_code == 201


@pytest.mark.integration
@pytest.mark.parametrize("limit", ["max_uses", "once_per_guest"])
async def test_two_bookings_at_two_hosts_at_once_take_the_last_use_once(flat, limit):  # noqa: F811
    # Example 3: «всего 1 бронь», and one number at two hosts at the same moment.
    client = flat[0]
    (munar, m_flat), (altyn, a_flat) = await _host(), await _host()
    zima = await _day_code(munar, altyn, **({"max_uses": 1} if limit == "max_uses" else {"once_per_guest": True}))
    pages = [await _page(client, munar, m_flat), await _page(client, altyn, a_flat)]
    same = _phone()

    answers = await asyncio.gather(
        *(_from_page(client, p, zima.code, same if limit == "once_per_guest" else _phone()) for p in pages)
    )
    assert sorted(a.status_code for a in answers) == [201, 422], [a.text for a in answers]
    [refused] = [a for a in answers if a.status_code == 422]
    assert _reason(refused) == (422, "unavailable")
    assert await _uses(zima.id) == 1


@pytest.mark.integration
async def test_a_cancelled_booking_and_a_hold_that_ran_out_give_the_use_back(flat):  # noqa: F811
    # Example 4.
    client = flat[0]
    (munar, m_flat), (altyn, a_flat) = await _host(), await _host()
    zima = await _day_code(munar, altyn, once_per_guest=True)
    aigerim = _phone()
    first = (await _book(client, munar, m_flat, zima.code, aigerim)).json()
    assert _reason(await _book(client, altyn, a_flat, zima.code, aigerim)) == (422, "unavailable")

    _as(munar)
    cancelled = await client.post(f"/api/v1/bookings/{first['id']}/status", json={"status": "cancelled"})
    assert cancelled.status_code == 200, cancelled.text
    assert (await _book(client, altyn, a_flat, zima.code, aigerim)).status_code == 201

    # A hold that ran out and is not swept yet: back to the number and to the total.
    last = await _day_code(munar, altyn, once_per_guest=True, max_uses=1)
    aliya = _phone()
    await _booking(munar, last.id, aliya, days=0, status="pending", expires_at=datetime.utcnow() - timedelta(minutes=1))
    assert (await _book(client, altyn, a_flat, last.code, aliya, first=5)).status_code == 201


@pytest.mark.integration
async def test_leaving_or_switching_off_refuses_new_bookings_and_keeps_the_made_ones(flat):  # noqa: F811
    # Example 5, and new dates of a booking with a Day code.
    client = flat[0]
    (munar, m_flat), (altyn, a_flat) = await _host(), await _host()
    zima = await _day_code(munar, altyn)
    bek = (await _book(client, munar, m_flat, zima.code, _phone())).json()

    await _leave(zima.id, munar)
    assert _reason(await _book(client, munar, m_flat, zima.code, _phone(), first=10)) == (422, "unknown")
    _as(munar)
    kept = (await client.get(f"/api/v1/bookings/{bek['id']}")).json()["booking"]
    assert (kept["total_price"], kept["promo_code"], kept["promo_kind"]) == (18000, zima.code, "day")

    async with _session() as session:
        await _repo(session).set_day_active(zima.id, False)
    assert _reason(await _book(client, altyn, a_flat, zima.code, _phone())) == (422, "unknown")

    # New dates price by the saved terms: the host has left, the code is off, and now the long-stay discount wins.
    await _long_stay_rule(m_flat, 7, "15")
    _as(munar)
    week = await client.patch(f"/api/v1/bookings/{bek['id']}", json=_stay(2, 7))
    assert week.status_code == 200, week.text
    assert (week.json()["total_price"], week.json()["promo_discount"]) == (119000, 0)
    two = (await client.patch(f"/api/v1/bookings/{bek['id']}", json=_stay(2, 2))).json()
    assert (two["total_price"], two["promo_discount"], two["promo_code"], two["promo_kind"]) == (
        36000, 4000, zima.code, "day",
    )
    _, terms, promo_code_id = await _saved(bek["id"])
    assert (promo_code_id, terms["kind"]) == (zima.id, "day")
    assert await _uses(zima.id) == 1


@pytest.mark.integration
async def test_a_bigger_long_stay_discount_wins_and_the_code_is_not_spent(flat):  # noqa: F811
    # Example 6: 7 nights, 140 000; 15 % for the stay against ZIMA's 10 %.
    client = flat[0]
    munar, m_flat = await _host()
    zima = await _day_code(munar, max_uses=1)
    await _long_stay_rule(m_flat, 7, "15")

    booked = await _book(client, munar, m_flat, zima.code, _phone(), nights=7)
    assert booked.status_code == 201, booked.text
    answer = booked.json()
    assert (answer["total_price"], answer["promo_code"], answer["promo_kind"], answer["promo_discount"]) == (
        119000, None, None, 0,
    )
    _, terms, promo_code_id = await _saved(answer["id"])
    assert (terms, promo_code_id) == (None, None)
    assert await _uses(zima.id) == 0
    assert (await _book(client, munar, m_flat, zima.code, _phone(), first=12)).status_code == 201


@pytest.mark.integration
async def test_a_host_leaving_while_a_guest_books_goes_one_after_the_other(flat):  # noqa: F811
    # Example 9: the booking was made before the leaving, or it is refused; none after.
    from app.application.promo.check_code import CheckPromoCodeService
    from app.infrastructure.repositories.booking import SqlGuestRepository
    from app.infrastructure.repositories.promo import SqlFriendCodeRepository, SqlPromoCodeRepository
    from app.infrastructure.repositories.settings import SqlCompanySettingsRepository

    client = flat[0]
    munar, m_flat = await _host()

    # The leaving first: the booking waits for it, then the code is unknown.
    zima = await _day_code(munar)
    async with _session() as leaving:
        await _repo(leaving).leave_day(zima.id, munar, datetime.utcnow())
        booking = asyncio.create_task(_book(client, munar, m_flat, zima.code, _phone()))
        await asyncio.sleep(0.5)
        assert not booking.done()
    assert _reason(await booking) == (422, "unknown")
    assert await _uses(zima.id) == 0

    # The booking first: the leaving waits until the booking's transaction ends.
    vesna = await _day_code(munar)
    async with _session() as booking_tx:
        checker = CheckPromoCodeService(
            SqlPromoCodeRepository(booking_tx), SqlGuestRepository(booking_tx),
            SqlCompanySettingsRepository(booking_tx), SqlFriendCodeRepository(booking_tx),
        )
        assert (await checker.execute(munar, vesna.code, _phone(), lock=True)).id == vesna.id
        leave = asyncio.create_task(_leave(vesna.id, munar))
        await asyncio.sleep(0.5)
        assert not leave.done()
    await leave
    assert _reason(await _book(client, munar, m_flat, vesna.code, _phone(), first=5)) == (422, "unknown")


# ---------- Around the examples ----------


@pytest.mark.integration
async def test_a_day_code_takes_nothing_off_a_stay_by_the_hour(flat):  # noqa: F811
    client = flat[0]
    munar, room = await _host(mode="both", price_3h=Decimal("6000"))
    zima = await _day_code(munar)
    hours = {"check_in": "2030-08-02T15:00:00", "check_out": "2030-08-02T18:00:00", "rental_mode": "hourly"}

    _as(munar)
    refused = await client.post("/api/v1/bookings", json={
        "property_id": str(room), "guest_name": "Бек", "guest_phone": _phone(), "promo_code": zima.code, **hours,
    })
    assert _reason(refused) == (422, "hourly")


@pytest.mark.integration
@pytest.mark.parametrize("phone", [None, "12345"])
async def test_a_booking_without_an_e164_number_is_not_checked_for_one_a_number(flat, phone):  # noqa: F811
    client = flat[0]
    munar, m_flat = await _host()
    zima = await _day_code(munar, once_per_guest=True)
    for first in (2, 5):
        booked = await _book(client, munar, m_flat, zima.code, phone, first=first)
        assert (booked.status_code, booked.json()["promo_kind"]) == (201, "day"), booked.text


@pytest.mark.integration
async def test_a_hosts_own_code_still_tells_the_cabinet_why(flat):  # noqa: F811
    client = flat[0]
    munar, m_flat = await _host()
    _as(munar)
    once, last = _name(), _name()
    for body in ({"code": once, "once_per_guest": True}, {"code": last, "max_uses": 1}):
        made = await client.post("/api/v1/promo-codes", json={"discount_percent": 10, **body})
        assert made.status_code == 201, made.text
    aigerim = _phone()
    assert (await _book(client, munar, m_flat, once, aigerim)).json()["promo_kind"] == "promo"
    assert (await _book(client, munar, m_flat, last, _phone(), first=5)).status_code == 201

    assert _reason(await _by_hand(client, munar, m_flat, once, aigerim, first=8)) == (422, "guest_used")
    assert _reason(await _book(client, munar, m_flat, last, _phone(), first=8)) == (422, "used_up")


async def test_a_day_code_refuses_as_unavailable_and_not_used_up_over_the_fakes():
    """Without the database: the fake repository answers as SqlPromoCodeRepository does."""
    from tests.test_promo_bookings import COMPANY_ID, Desk

    desk = Desk()
    await desk.code(code="OTHER")  # the flat and its price
    zima = await desk.codes.add_day(PromoCode(company_id=None, code="ZIMA", discount_percent=Decimal("10"), max_uses=1))
    await desk.codes.join_day(zima.id, COMPANY_ID, uuid.uuid4(), datetime.utcnow())

    booking = await desk.book("zima")
    assert (booking.promo_code_id, booking.promo_terms.kind, booking.total_price) == (zima.id, "day", Decimal("27000"))
    with pytest.raises(PromoRefusedError) as refused:
        await desk.book("zima", check_in=10, check_out=12)
    assert refused.value.reason == "unavailable"
