"""Services picked on the flat's page with the nights: one order on the new hold, told to
the host in the hold's own message; a service that cannot be had books nothing at all."""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.application.messaging.notifications import render
from app.domain.auth.permissions import Permission
from app.domain.messaging.value_objects import NotificationEvent
from tests.test_guest_services_db import _booking, _day, _in_session, _order, _service, _stand, client  # noqa: F401

pytestmark = pytest.mark.integration


async def _page(stand) -> str:
    """The first flat's public code, at 20 000 a night."""
    from app.infrastructure.models.property import PricingConfigModel, PropertyModel
    from tests.test_property_tag_filter import _seed

    await _seed(PricingConfigModel(property_id=stand.flats[0], base_price=Decimal("20000")))

    async def code(session):
        return await session.scalar(select(PropertyModel.public_code).where(PropertyModel.id == stand.flats[0]))

    return await _in_session(code)


def _form(*services, **more) -> dict:
    """Two nights, ten days ahead, with these services."""
    return {"check_in": str(_day(10)), "check_out": str(_day(12)), "guests": 1, "name": "Айгерим",
            "phone": "+77015554431", "services": [str(s) for s in services], **more}


async def _made(stand) -> tuple[list, list]:
    """The company's bookings and orders as written."""
    from app.infrastructure.models.booking import BookingModel
    from app.infrastructure.models.inventory import GuestOrderModel

    async def work(session):
        bookings = list(await session.scalars(select(BookingModel).where(BookingModel.company_id == stand.company)))
        orders = list(await session.scalars(select(GuestOrderModel).where(GuestOrderModel.company_id == stand.company)))
        return bookings, orders

    return await _in_session(work)


async def _goods(company: uuid.UUID) -> uuid.UUID:
    from app.infrastructure.models.inventory import ProductModel
    from tests.test_property_tag_filter import _seed

    product = uuid.uuid4()
    await _seed(ProductModel(id=product, company_id=company, name="Кола", price=800))
    return product


@pytest.fixture
def told(monkeypatch):
    """Every message queued for a host: (event, payload)."""
    from app.infrastructure.messaging import booking_notice
    from app.presentation.api.v1 import public

    queued = []

    class _Notices:
        async def notify_company(self, company_id, event, payload):
            queued.append((event, payload))

    monkeypatch.setattr(booking_notice, "build_notification_service", lambda session: _Notices())
    monkeypatch.setattr(public, "build_notification_service", lambda session: _Notices())
    return queued


async def test_two_services_make_the_hold_one_order_and_one_message(client, told):  # noqa: F811
    http, use = client
    stand = await _stand()
    code = await _page(stand)
    projector = await _service(stand.company, per_night=True, daily_limit=1)
    decoration = await _service(stand.company, name="Оформление", price=10000)

    booked = await http.post(f"/api/v1/public/stays/{code}/book", json=_form(projector, decoration))
    assert booked.status_code == 201, booked.text
    # The nights alone: the services are billed apart.
    assert booked.json()["total"] == 40000

    [booking], [order] = await _made(stand)
    assert order.booking_id == booking.id and float(order.total) == 20000
    use(stand.company, Permission.BOOKINGS_READ)
    [listed] = (await http.get("/api/v1/guest-orders")).json()
    assert sorted(i["label"] for i in listed["items"]) == [
        f"Оформление, {_day(10):%d.%m}", f"Проектор, {_day(10):%d.%m}–{_day(12):%d.%m}",
    ]

    [(event, payload)] = told
    assert event == NotificationEvent.GUEST_HOLD
    text = render(event, payload)
    assert "За ночи при заселении: 40 000 ₸" in text
    services = [line for line in text.splitlines() if line.startswith("Услуги: ")]
    assert services == [f"Услуги: {'; '.join(payload['lines'])} — 20 000 ₸ (заказ №{listed['number']})"]
    assert "Проектор" in services[0] and "Оформление" in services[0]


async def test_a_taken_service_books_nothing_and_leaves_the_code_unspent(client, told):  # noqa: F811
    http, use = client
    stand = await _stand()
    code = await _page(stand)
    projector = await _service(stand.company, per_night=True, daily_limit=1)
    # The only projector is in the other flat over the same nights.
    other = await _booking(stand, stand.flats[1], _day(9), _day(13))
    await _order(stand, other, stand.flats[1], projector, _day(9), _day(13))
    use(stand.company, Permission.PROPERTIES_WRITE)
    made = await http.post("/api/v1/promo-codes", json={"code": "leto", "discount_percent": 10, "max_uses": 1})
    assert made.status_code == 201, made.text

    refused = await http.post(f"/api/v1/public/stays/{code}/book", json=_form(projector, promo="leto"))
    assert refused.status_code == 409, refused.text
    assert refused.json()["detail"] == {
        "code": "service_unavailable", "reason": "taken", "product_id": str(projector),
        "message": "Проектор is taken for these dates",
    }
    bookings, orders = await _made(stand)
    assert [b.id for b in bookings] == [other] and len(orders) == 1
    assert told == []

    # The code's one use is still there: the same form without the projector takes it.
    again = await http.post(f"/api/v1/public/stays/{code}/book", json=_form(promo="leto"))
    assert again.status_code == 201, again.text
    assert again.json()["total"] == 36000


@pytest.mark.parametrize("which", ["another_company", "goods", "archived", "unknown"])
async def test_anything_but_the_companys_own_service_books_nothing(client, told, which):  # noqa: F811
    from datetime import datetime

    http, _ = client
    stand = await _stand()
    code = await _page(stand)
    projector = await _service(stand.company)
    if which == "another_company":
        wrong = await _service((await _stand()).company)
    elif which == "goods":
        wrong = await _goods(stand.company)
    elif which == "archived":
        wrong = await _service(stand.company, name="Старое", archived_at=datetime.utcnow())
    else:
        wrong = uuid.uuid4()

    answer = await http.post(f"/api/v1/public/stays/{code}/book", json=_form(projector, wrong))
    assert answer.status_code == 422, answer.text
    assert await _made(stand) == ([], [])
    assert told == []


async def test_a_service_named_twice_is_ordered_once(client, told):  # noqa: F811
    http, _ = client
    stand = await _stand()
    code = await _page(stand)
    projector = await _service(stand.company, per_night=True)

    booked = await http.post(f"/api/v1/public/stays/{code}/book", json=_form(projector, projector))
    assert booked.status_code == 201, booked.text
    _, [order] = await _made(stand)
    assert float(order.total) == 10000
    [(_, payload)] = told
    assert payload["lines"] == [f"Проектор, {_day(10):%d.%m}–{_day(12):%d.%m}"]


async def test_a_promo_code_takes_off_the_nights_only(client, told):  # noqa: F811
    http, use = client
    stand = await _stand()
    code = await _page(stand)
    projector = await _service(stand.company, per_night=True)
    use(stand.company, Permission.PROPERTIES_WRITE)
    assert (await http.post("/api/v1/promo-codes", json={"code": "leto", "discount_percent": 10})).status_code == 201

    booked = await http.post(f"/api/v1/public/stays/{code}/book", json=_form(projector, promo="leto"))
    assert booked.status_code == 201, booked.text
    assert booked.json()["total"] == 36000
    [booking], [order] = await _made(stand)
    assert (float(booking.total_price), float(booking.promo_discount), float(order.total)) == (36000, 4000, 10000)
    [(_, payload)] = told
    text = render(NotificationEvent.GUEST_HOLD, payload)
    assert "За ночи при заселении: 36 000 ₸ (промокод LETO −4 000 ₸)" in text and "— 10 000 ₸ (заказ №" in text
