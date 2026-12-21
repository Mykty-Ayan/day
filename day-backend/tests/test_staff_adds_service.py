"""A host's staff adds a paid service to a booking from the cabinet: the host's own order,
confirmed at once, refused as a guest's would be, scoped to the token's company."""

import uuid

import pytest
from sqlalchemy import select

from app.domain.auth.permissions import Permission
from tests.test_guest_services_db import (  # noqa: F401  (client is a fixture)
    _HOST,
    _booking,
    _day,
    _in_session,
    _order,
    _service,
    _stand,
    client,
)

pytestmark = pytest.mark.integration


async def _post(http, booking, *products, **extra):
    return await http.post(
        "/api/v1/guest-orders",
        json={"booking_id": str(booking), "product_ids": [str(p) for p in products], **extra},
    )


async def _orders_of(company: uuid.UUID) -> int:
    from app.infrastructure.models.inventory import GuestOrderModel

    async def work(session):
        return len((await session.scalars(select(GuestOrderModel).where(GuestOrderModel.company_id == company))).all())

    return await _in_session(work)


async def test_a_service_by_the_night_and_a_service_once_are_added_confirmed(client):  # noqa: F811
    http, use = client
    stand = await _stand()
    projector = await _service(stand.company, per_night=True)
    decoration = await _service(stand.company, name="Оформление", price=7000)
    booking = await _booking(stand, stand.flats[0], _day(1), _day(3))
    use(stand.company, *_HOST)

    answer = await _post(http, booking, projector, decoration)
    assert answer.status_code == 201, answer.text
    order = answer.json()
    assert (order["total"], order["kind"], order["booking_id"]) == (17000, "service", str(booking))
    # By invoice (a new company's way): confirmed, it waits for the guest's payment.
    assert (order["status"], order["billing"]) == ("awaiting_payment", "invoice")
    assert order["accepted_at"] is not None
    lines = {i["name"]: i for i in order["items"]}
    assert (lines["Проектор"]["quantity"], lines["Проектор"]["service_from"], lines["Проектор"]["service_until"]) == (
        2, str(_day(1)), str(_day(3)))
    assert lines["Оформление"]["quantity"] == 1


async def test_on_the_booking_the_order_goes_straight_on_its_way(client):  # noqa: F811
    from app.infrastructure.models.settings import CompanySettingsModel
    from tests.test_property_tag_filter import _seed

    http, use = client
    stand = await _stand()
    await _seed(CompanySettingsModel(company_id=stand.company, minibar_invoice=True, minibar_on_booking=True))
    projector = await _service(stand.company, per_night=True)
    booking = await _booking(stand, stand.flats[0], _day(1), _day(3))
    use(stand.company, *_HOST)

    answer = await _post(http, booking, projector, billing="booking")
    assert answer.status_code == 201, answer.text
    assert (answer.json()["status"], answer.json()["accepted_at"] is not None) == ("accepted", True)
    # A way the company does not take is refused.
    other = await _stand()
    use(other.company, *_HOST)
    gone = await _service(other.company)
    booking = await _booking(other, other.flats[0], _day(1), _day(3))
    assert (await _post(http, booking, gone, billing="booking")).status_code == 422


async def test_another_companys_booking_is_not_found_and_nothing_is_written(client):  # noqa: F811
    http, use = client
    stand, other = await _stand(), await _stand()
    projector = await _service(stand.company)
    booking = await _booking(stand, stand.flats[0], _day(1), _day(3))
    use(other.company, *_HOST)
    assert (await _post(http, booking, projector)).status_code == 404
    assert (await http.get("/api/v1/guest-orders/services", params={"booking_id": str(booking)})).status_code == 404
    assert await _orders_of(stand.company) == 0


async def test_only_this_companys_active_services_are_taken(client):  # noqa: F811
    http, use = client
    stand, other = await _stand(), await _stand()
    booking = await _booking(stand, stand.flats[0], _day(1), _day(3))
    use(stand.company, *_HOST)
    theirs = await _service(other.company)
    hidden = await _service(stand.company, is_active=False)
    from app.infrastructure.models.inventory import ProductModel
    from tests.test_property_tag_filter import _seed

    cola = uuid.uuid4()
    await _seed(ProductModel(id=cola, company_id=stand.company, name="Кола", price=800))
    for product in (theirs, hidden, cola, uuid.uuid4()):
        assert (await _post(http, booking, product)).status_code == 422
    assert await _orders_of(stand.company) == 0


async def test_the_guests_refusals_apply(client):  # noqa: F811
    http, use = client
    stand = await _stand()
    use(stand.company, *_HOST)

    # The last unit is another booking's.
    scarce = await _service(stand.company, per_night=True, daily_limit=1)
    first = await _booking(stand, stand.flats[0], _day(1), _day(3))
    second = await _booking(stand, stand.flats[1], _day(1), _day(3))
    await _order(stand, first, stand.flats[0], scarce, _day(1), _day(3))
    taken = await _post(http, second, scarce)
    assert taken.status_code == 409 and taken.json()["detail"]["reason"] == "taken"

    # The same service twice for one booking.
    projector = await _service(stand.company, name="Проектор 2", per_night=True)
    assert (await _post(http, second, projector)).status_code == 201
    again = await _post(http, second, projector)
    assert again.status_code == 409 and again.json()["detail"]["reason"] == "ordered"

    # Past its lead time.
    early = await _service(stand.company, name="Оформление", lead_hours=720)
    late = await _post(http, second, early)
    assert late.status_code == 409 and late.json()["detail"]["reason"] == "too_late"

    # A cancelled or a finished stay takes none.
    for start, status in ((5, "cancelled"), (8, "checked_out")):
        closed = await _booking(stand, stand.flats[0], _day(start), _day(start + 2), status=status)
        assert (await _post(http, closed, projector)).status_code == 409
    # Every refusal rolled back: the two orders above only.
    assert await _orders_of(stand.company) == 2


async def test_the_offers_list_what_can_be_had_and_why_not(client):  # noqa: F811
    http, use = client
    stand = await _stand()
    use(stand.company, *_HOST)
    projector = await _service(stand.company, per_night=True)
    early = await _service(stand.company, name="Оформление", lead_hours=720)
    booking = await _booking(stand, stand.flats[0], _day(1), _day(3))
    path, params = "/api/v1/guest-orders/services", {"booking_id": str(booking)}

    offers = {o["product_id"]: o for o in (await http.get(path, params=params)).json()}
    assert [offers[str(projector)][k] for k in ("nights", "total", "available", "reason", "service_from")] == [
        2, 10000, True, None, str(_day(1))]
    assert [offers[str(early)][k] for k in ("available", "reason")] == [False, "too_late"]
    await _post(http, booking, projector)
    again = {o["product_id"]: o for o in (await http.get(path, params=params)).json()}
    assert again[str(projector)]["reason"] == "ordered"

    closed = await _booking(stand, stand.flats[0], _day(1), _day(3), status="cancelled")
    assert (await http.get(path, params={"booking_id": str(closed)})).json() == []


async def test_a_principal_without_write_cannot_add_and_the_audit_names_who_did(client):  # noqa: F811
    from app.infrastructure.models.booking import BookingAuditLogModel

    http, use = client
    stand = await _stand()
    projector = await _service(stand.company, per_night=True)
    booking = await _booking(stand, stand.flats[0], _day(1), _day(3))
    use(stand.company, Permission.BOOKINGS_READ)
    assert (await _post(http, booking, projector)).status_code == 403
    assert (await http.get("/api/v1/guest-orders/services", params={"booking_id": str(booking)})).status_code == 200

    use(stand.company, *_HOST)
    assert (await _post(http, booking, projector)).status_code == 201

    async def logs(session):
        found = await session.scalars(select(BookingAuditLogModel).where(BookingAuditLogModel.booking_id == booking))
        return found.all()

    [log] = await _in_session(logs)
    assert (log.field_name, log.action) == ("service_order", "update")
    assert log.changed_by is not None and "Проектор" in log.new_value
