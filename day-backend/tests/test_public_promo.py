"""A host's promo code on the flat's page: the quote with it, the booking with it, and what
an anonymous guest may learn from a refusal. The code's own rules are in test_promo_*.py."""

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from app.application.booking.guest_hold import OfferBooking
from app.application.messaging.notifications import render
from app.domain.auth.permissions import Permission
from app.domain.booking.entities import Booking
from app.domain.messaging.value_objects import NotificationEvent
from app.domain.promo.entities import PromoTerms
from tests.test_guest_hold import COMPANY_ID, Holds
from tests.test_promo_codes import _other_company
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

# The flat of the fixture costs 20 000 a night: two nights are 40 000.
DAY = date.today() + timedelta(days=20)
TWO_NIGHTS = {"check_in": DAY.isoformat(), "check_out": (DAY + timedelta(days=2)).isoformat(), "guests": 1}


async def _page(client, prop, use, **code) -> str:
    """The flat's public code, with the company's site set up and a code SUMMER of 10%."""
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE, Permission.SETTINGS_WRITE)
    await client.put("/api/v1/site", json={"slug": f"t-{uuid.uuid4().hex[:8]}", "title": "Munar"})
    made = await client.post("/api/v1/promo-codes", json={"code": "summer", "discount_percent": 10, **code})
    assert made.status_code == 201, made.text
    public = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    use()  # the guest: no credential at all
    return public


async def _quote(client, code: str, promo: str | None) -> dict:
    params = {**TWO_NIGHTS, **({"promo": promo} if promo is not None else {})}
    answer = await client.get(f"/api/v1/public/stays/{code}/quote", params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()


async def _host_booking(client, prop, use, phone: str, promo: str, days_later: int = 10) -> None:
    """A booking the host made, days apart from the guest's, that spends a use of the code."""
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)
    later = DAY + timedelta(days=days_later)
    made = await client.post("/api/v1/bookings", json={
        "property_id": str(prop), "guest_name": "Жалгас", "guest_phone": phone, "promo_code": promo,
        "check_in": f"{later}T14:00:00", "check_out": f"{later + timedelta(days=1)}T12:00:00",
    })
    assert made.status_code == 201, made.text
    use()


@pytest.mark.integration
async def test_the_quote_takes_the_code_in_any_case(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    code = await _page(client, prop, use)

    quote = await _quote(client, code, " Summer ")
    assert (quote["total"], quote["discount"], quote["promo_discount"]) == (36000, 4000, 4000)
    assert (quote["promo_code"], quote["promo_refusal"]) == ("SUMMER", None)


@pytest.mark.integration
@pytest.mark.parametrize("promo", [None, "", "  "])
async def test_no_code_or_an_empty_one_quotes_as_before(flat, promo):  # noqa: F811
    client, prop, use = flat
    code = await _page(client, prop, use)

    quote = await _quote(client, code, promo)
    assert (quote["total"], quote["promo_code"], quote["promo_refusal"]) == (40000, None, None)


@pytest.mark.integration
@pytest.mark.parametrize(
    ("code", "asked", "refusal", "min_nights"),
    [
        ({}, "winter", "unknown", None),
        ({"book_until": (date.today() - timedelta(days=2)).isoformat()}, "summer", "expired", None),
        ({"min_nights": 3}, "summer", "min_nights", 3),
        ({"stay_from": (DAY + timedelta(days=60)).isoformat()}, "summer", "dates", None),
    ],
)
async def test_a_refused_code_quotes_the_price_without_it_and_says_why(  # noqa: F811
    flat, code, asked, refusal, min_nights  # noqa: F811
):
    client, prop, use = flat
    page = await _page(client, prop, use, **code)

    quote = await _quote(client, page, asked)
    assert (quote["total"], quote["promo_discount"], quote["promo_code"]) == (40000, 0, None)
    assert (quote["promo_refusal"], quote["promo_min_nights"]) == (refusal, min_nights)


@pytest.mark.integration
async def test_a_used_up_code_reads_unavailable_in_the_quote(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    code = await _page(client, prop, use, max_uses=1)
    await _host_booking(client, prop, use, "+77079011160", "summer")

    quote = await _quote(client, code, "summer")
    assert (quote["total"], quote["promo_refusal"]) == (40000, "unavailable")


@pytest.mark.integration
async def test_another_companys_code_is_unknown_on_the_page(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    await _other_company("SUMMER")
    code = await _page(client, prop, use, code="other")

    quote = await _quote(client, code, "summer")
    assert (quote["total"], quote["promo_refusal"]) == (40000, "unknown")


@pytest.mark.integration
async def test_a_booking_from_the_page_keeps_the_code(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    code = await _page(client, prop, use)

    booked = await client.post(f"/api/v1/public/stays/{code}/book",
                               json={**TWO_NIGHTS, "name": "Айгерим", "phone": "+77015554431", "promo": "summer"})
    assert booked.status_code == 201, booked.text
    assert booked.json()["total"] == 36000

    use(Permission.BOOKINGS_READ)
    [made] = (await client.get("/api/v1/bookings", params={"source": "site"})).json()["items"]
    assert (made["promo_code"], made["promo_discount"], made["total_price"]) == ("SUMMER", 4000, 36000)


async def _new_year(client, prop, use, price: int = 50000) -> None:
    """Both nights of the stay priced on the calendar."""
    use(Permission.PROPERTIES_WRITE)
    priced = await client.put(f"/api/v1/properties/{prop}/day-prices", json={
        "start_date": TWO_NIGHTS["check_in"], "end_date": TWO_NIGHTS["check_out"], "price": price,
    })
    assert priced.status_code == 200, priced.text
    use()


@pytest.mark.integration
async def test_a_code_leaves_calendar_prices_whole_unless_it_covers_them(flat):  # noqa: F811
    client, prop, use = flat
    code = await _page(client, prop, use)
    await _new_year(client, prop, use)
    quote = await _quote(client, code, "summer")
    assert (quote["total"], quote["promo_discount"], quote["promo_refusal"]) == (100000, 0, "dates")

    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    [promo] = (await client.get("/api/v1/promo-codes")).json()
    on = await client.patch(f"/api/v1/promo-codes/{promo['id']}", json={"calendar_nights": True})
    assert on.status_code == 200, on.text
    use()
    quote = await _quote(client, code, "summer")
    assert (quote["total"], quote["promo_discount"], quote["promo_refusal"]) == (90000, 10000, None)

    booked = await client.post(f"/api/v1/public/stays/{code}/book",
                               json={**TWO_NIGHTS, "name": "Айгерим", "phone": "+77015554431", "promo": "summer"})
    assert (booked.status_code, booked.json()["total"]) == (201, 90000), booked.text

    # The booking keeps the switch it was made with: turned off, it does not raise the price of a moved stay.
    use(Permission.PROPERTIES_WRITE, Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)
    await client.patch(f"/api/v1/promo-codes/{promo['id']}", json={"calendar_nights": False})
    [made] = (await client.get("/api/v1/bookings", params={"source": "site"})).json()["items"]
    moved = await client.patch(f"/api/v1/bookings/{made['id']}", json={
        "check_out": f"{DAY + timedelta(days=1)}T12:00:00",
    })
    assert moved.status_code == 200, moved.text
    saved = (await client.get(f"/api/v1/bookings/{made['id']}")).json()["booking"]
    assert (saved["promo_discount"], saved["total_price"]) == (5000, 45000)


@pytest.mark.integration
async def test_a_refused_code_books_nothing_and_does_not_tell_the_number_booked(flat):  # noqa: F811
    """Used up, or used by this very number: one answer, so a stranger typing a number on
    the page cannot learn that the number has booked with the code."""
    client, prop, use = flat
    code = await _page(client, prop, use, once_per_guest=True)
    use(Permission.PROPERTIES_WRITE)
    other = await client.post("/api/v1/promo-codes", json={"code": "last", "discount_percent": 10, "max_uses": 1})
    assert other.status_code == 201, other.text
    known = "+77079011160"
    await _host_booking(client, prop, use, known, "summer")
    await _host_booking(client, prop, use, "+77079011161", "last", days_later=12)

    form = {**TWO_NIGHTS, "name": "Кто угодно", "phone": known}
    guest_used = await client.post(f"/api/v1/public/stays/{code}/book", json={**form, "promo": "summer"})
    used_up = await client.post(f"/api/v1/public/stays/{code}/book", json={**form, "promo": "last"})
    assert guest_used.status_code == used_up.status_code == 422, guest_used.text
    assert guest_used.json() == used_up.json()
    assert guest_used.json()["detail"]["code"] == "promo_refused"
    assert guest_used.json()["detail"]["reason"] == "unavailable"

    use(Permission.BOOKINGS_READ)
    assert (await client.get("/api/v1/bookings", params={"source": "site"})).json()["total"] == 0


@pytest.mark.integration
async def test_a_min_nights_refusal_on_booking_names_the_nights(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    code = await _page(client, prop, use, min_nights=3)

    refused = await client.post(f"/api/v1/public/stays/{code}/book",
                                json={**TWO_NIGHTS, "name": "Айгерим", "phone": "+77015554431", "promo": "summer"})
    assert refused.status_code == 422, refused.text
    detail = refused.json()["detail"]
    assert (detail["code"], detail["reason"], detail["min_nights"]) == ("promo_refused", "min_nights", 3)


@pytest.mark.integration
async def test_a_personal_link_takes_no_code(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    await _page(client, prop, use)
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ)
    created = await client.post("/api/v1/offers", json={
        "guest_name": "Ерлан", "guest_phone": "+77012345678", "check_in": TWO_NIGHTS["check_in"],
        "check_out": TWO_NIGHTS["check_out"], "guests": 1, "property_ids": [str(prop)],
    })
    assert created.status_code == 201, created.text
    flat_code = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]

    use()
    booked = await client.post(f"/api/v1/public/offers/{created.json()['code']}/book",
                               json={"flat": flat_code, "guests": 1, "promo": "summer"})
    assert booked.status_code == 201, booked.text
    assert booked.json()["total"] == 40000


async def test_the_hold_notice_carries_the_codes_share(monkeypatch):
    from app.infrastructure.messaging import booking_notice

    queued = []

    class _Notices:
        async def notify_company(self, company_id, event, payload):
            queued.append(payload)

    class _NoSettings:
        async def get_by_company(self, company_id):
            return None

    monkeypatch.setattr(booking_notice, "build_notification_service", lambda session: _Notices())
    h = Holds()
    studio = await h.flat()
    booking = Booking(company_id=COMPANY_ID, property_id=studio.id, check_in=datetime(2030, 10, 20, 14),
                      check_out=datetime(2030, 10, 22, 12), total_price=Decimal("54000"),
                      promo_terms=PromoTerms(code="LETO", discount_fixed=Decimal("6000")),
                      promo_discount=Decimal("6000"))
    held = OfferBooking(booking=booking, flat=studio.public_code, deposit=None, phone="+77012345678", name="Ая")
    await booking_notice.notify_guest_hold(None, held, h.props, _NoSettings())
    [payload] = queued
    assert (payload["promo_code"], payload["promo_discount"]) == ("LETO", "6000")


def test_the_host_reads_the_price_with_the_code_and_what_it_took():
    payload = {"property_name": "Студия", "guest_name": "Ая", "phone": "+77012345678", "total_price": "54000",
               "promo_code": "LETO", "promo_discount": "6000", "source": "site"}
    assert "За ночи при заселении: 54 000 ₸ (промокод LETO −6 000 ₸)" in render(NotificationEvent.GUEST_HOLD, payload)
    plain = render(NotificationEvent.GUEST_HOLD, {**payload, "promo_code": None, "promo_discount": None})
    assert "За ночи при заселении: 54 000 ₸\n" in plain and "промокод" not in plain


def test_the_host_reads_a_day_code_as_day_s():
    payload = {"property_name": "Студия", "guest_name": "Ая", "phone": "+77012345678", "total_price": "52000",
               "promo_code": "ZIMA", "promo_kind": "day", "promo_discount": "2000", "source": "site"}
    notice = render(NotificationEvent.GUEST_HOLD, payload)
    assert "За ночи при заселении: 52 000 ₸ (промокод Day ZIMA −2 000 ₸)" in notice
