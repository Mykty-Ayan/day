"""Services in PostgreSQL and over HTTP: the host's catalogue, the flat's page before
booking, the guest's page and order, one projector for all flats, two guests racing
for it, and a cancelled booking taking its open orders with it by every path."""

import asyncio
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

import app.main  # noqa: F401  (every model registered, for the foreign keys)
from app.config import settings
from app.domain.auth.permissions import Permission

pytestmark = pytest.mark.integration

_HOST = (Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.INVENTORY_MANAGE)


def _day(ahead: int) -> date:
    return datetime.now(ZoneInfo("Asia/Almaty")).date() + timedelta(days=ahead)


class Stand:
    def __init__(self, company, flats, guest):
        self.company, self.flats, self.guest = company, flats, guest
        self.codes: dict[uuid.UUID, str] = {}


async def _stand(site=True) -> Stand:
    """A company with two flats and a guest; its site, unless told otherwise."""
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.booking import GuestModel
    from app.infrastructure.models.property import PropertyModel
    from app.infrastructure.models.site import CompanySiteModel
    from tests.test_property_tag_filter import _seed

    company, guest = uuid.uuid4(), uuid.uuid4()
    flats = [uuid.uuid4(), uuid.uuid4()]
    rows = [CompanyModel(id=company, name=f"Services {company.hex[:6]}")]
    rows += [
        PropertyModel(id=f, company_id=company, name=f"Т{n}", internal_name=f"t{n}-{f.hex[:6]}", type="apartment",
                      status="active", rental_mode="daily")
        for n, f in enumerate(flats, start=1)
    ]
    rows.append(GuestModel(id=guest, company_id=company, name="Жалгас", phone="+77079011161"))
    if site:
        rows.append(CompanySiteModel(company_id=company, slug=f"s{company.hex[:10]}", title="Munar"))
    await _seed(*rows)
    return Stand(company, flats, guest)


async def _booking(stand: Stand, flat: uuid.UUID, start: date, end: date, **kw) -> uuid.UUID:
    from app.domain.booking.entities import new_guest_code
    from app.infrastructure.models.booking import BookingModel
    from tests.test_property_tag_filter import _seed

    booking, code = uuid.uuid4(), new_guest_code()
    await _seed(
        BookingModel(id=booking, company_id=stand.company, property_id=flat, guest_id=stand.guest,
                     check_in=datetime.combine(start, datetime.min.time()).replace(hour=14),
                     check_out=datetime.combine(end, datetime.min.time()).replace(hour=12),
                     status=kw.pop("status", "confirmed"), guest_code=code, **kw)
    )
    stand.codes[booking] = code
    return booking


async def _service(company: uuid.UUID, name="Проектор", price=5000, **kw) -> uuid.UUID:
    from app.infrastructure.models.inventory import ProductModel
    from tests.test_property_tag_filter import _seed

    product = uuid.uuid4()
    await _seed(ProductModel(id=product, company_id=company, name=name, price=price, kind="service", **kw))
    return product


async def _order(stand: Stand, booking: uuid.UUID, flat: uuid.UUID, product: uuid.UUID, start: date, end: date,
                 status="new", payment_status=None) -> uuid.UUID:
    """An order of one service, written as it stands, numbered by the repository."""
    from app.domain.inventory.entities import GuestOrder, GuestOrderItem, OrderPaymentStatus, OrderStatus
    from app.infrastructure.repositories.inventory import SqlGuestOrderRepository

    async def work(session):
        repo = SqlGuestOrderRepository(session)
        order = await repo.add(GuestOrder(
            company_id=stand.company, booking_id=booking, property_id=flat, total=Decimal("5000"),
            status=OrderStatus(status),
            items=[GuestOrderItem(product_id=product, name="Проектор", price=Decimal("5000"),
                                  quantity=(end - start).days, service_from=start, service_until=end)],
        ))
        if payment_status:
            order.payment_status = OrderPaymentStatus(payment_status)
            await repo.move(stand.company, order.id, {OrderStatus(status)}, order, None)
        return order.id

    return await _in_session(work)


async def _in_session(work):
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            result = await work(session)
            await session.commit()
            return result
    finally:
        await engine.dispose()


async def _statuses(*orders: uuid.UUID) -> list[tuple[str, str | None]]:
    from app.infrastructure.models.inventory import GuestOrderModel

    async def work(session):
        found = {
            m.id: (m.status, m.payment_status)
            for m in await session.scalars(select(GuestOrderModel).where(GuestOrderModel.id.in_(orders)))
        }
        return [found[o] for o in orders]

    return await _in_session(work)


@pytest.fixture
async def client():
    """A client on the app; use(company, *scopes) signs it in as that company's key."""
    from app.infrastructure.database import get_session
    from app.main import app
    from app.presentation.api.deps import Principal, get_principal

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)

    async def _session():
        async with maker() as session:
            yield session

    def use(company_id, *scopes):
        principal = Principal(company_id=company_id, permissions=frozenset(scopes), kind="api_key",
                              api_key_id=uuid.uuid4(), actor_id=uuid.uuid4())
        app.dependency_overrides[get_principal] = lambda: principal

    app.dependency_overrides[get_session] = _session
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http, use
    finally:
        app.dependency_overrides.pop(get_session, None)
        app.dependency_overrides.pop(get_principal, None)
        await engine.dispose()


# ---------- the host's catalogue ----------


async def test_the_host_makes_a_service_changes_it_but_not_its_kind_and_counts_no_stock(client):
    http, use = client
    stand = await _stand()
    use(stand.company, *_HOST)
    body = {"name": "Проектор", "price": 5000, "kind": "service", "per_night": True, "daily_limit": 1}
    made = await http.post("/api/v1/inventory/products", json=body)
    assert made.status_code == 201, made.text
    projector = made.json()
    assert [projector[k] for k in ("kind", "per_night", "daily_limit", "lead_hours")] == ["service", True, 1, 0]

    changed = await http.patch(f"/api/v1/inventory/products/{projector['id']}",
                               json={"kind": "goods", "daily_limit": None, "lead_hours": 12})
    assert [changed.json()[k] for k in ("kind", "daily_limit", "lead_hours")] == ["service", None, 12]
    assert (await http.patch(f"/api/v1/inventory/products/{projector['id']}",
                             json={"lead_hours": None})).status_code == 422
    moved = await http.post(f"/api/v1/inventory/products/{projector['id']}/movements",
                            json={"kind": "purchase", "quantity": 1, "unit_cost": 1})
    assert moved.status_code == 422 and "no stock" in moved.json()["detail"]
    goods = await http.post("/api/v1/inventory/products", json={"name": "Кола", "price": 800, "per_night": True})
    assert goods.status_code == 422

    cola = (await http.post("/api/v1/inventory/products", json={"name": "Кола", "price": 800})).json()
    listed = await http.get("/api/v1/inventory/products", params={"kind": "service"})
    assert [p["id"] for p in listed.json()] == [projector["id"]]
    assert [p["id"] for p in (await http.get("/api/v1/inventory/products", params={"kind": "goods"})).json()] == [
        cola["id"]
    ]


async def test_a_bookings_card_reads_its_own_orders_and_no_other_companys(client):
    http, use = client
    stand, other = await _stand(), await _stand()
    projector = await _service(stand.company, per_night=True)
    first = await _booking(stand, stand.flats[0], _day(1), _day(3))
    second = await _booking(stand, stand.flats[1], _day(1), _day(3))
    fresh = await _order(stand, first, stand.flats[0], projector, _day(1), _day(3))
    off = await _order(stand, first, stand.flats[0], projector, _day(1), _day(3), status="cancelled")
    await _order(stand, second, stand.flats[1], projector, _day(1), _day(3))

    async def ids(**params):
        answer = await http.get("/api/v1/guest-orders", params={k: str(v) for k, v in params.items()})
        assert answer.status_code == 200, answer.text
        return {o["id"] for o in answer.json()}

    use(stand.company, *_HOST)
    assert await ids(booking_id=first) == {str(fresh), str(off)}
    assert await ids(booking_id=first, status="new") == {str(fresh)}
    assert len(await ids()) == 3
    use(other.company, *_HOST)
    assert await ids(booking_id=first) == set()


# ---------- the flat's page before booking ----------


async def test_the_flats_page_offers_its_companys_services_for_the_dates(client):
    from app.infrastructure.models.property import PropertyModel

    http, _ = client
    stand = await _stand()
    projector = await _service(stand.company, per_night=True, daily_limit=1)
    decoration = await _service(stand.company, name="Оформление", lead_hours=720)
    await _service(stand.company, name="Скрытое", is_active=False)
    await _service((await _stand()).company, name="Чужое")

    async def code(session):
        return await session.scalar(select(PropertyModel.public_code).where(PropertyModel.id == stand.flats[0]))

    path = f"/api/v1/public/stays/{await _in_session(code)}/services"
    answer = await http.get(path, params={"check_in": str(_day(10)), "check_out": str(_day(13))})
    assert answer.status_code == 200, answer.text
    offers = {o["id"]: o for o in answer.json()}
    assert set(offers) == {str(projector), str(decoration)}
    assert [offers[str(projector)][k] for k in ("nights", "total", "available", "reason")] == [3, 15000, True, None]
    # Ordered at least 30 days ahead: ten days is too late.
    assert [offers[str(decoration)][k] for k in ("nights", "available", "reason")] == [1, False, "too_late"]

    bad = await http.get(path, params={"check_in": str(_day(13)), "check_out": str(_day(10))})
    assert bad.status_code == 422
    wrong = await http.get("/api/v1/public/stays/nosuchcode/services",
                           params={"check_in": str(_day(10)), "check_out": str(_day(13))})
    assert wrong.status_code == 404


async def test_a_company_without_a_site_offers_nothing_from_the_flats_page(client):
    from app.infrastructure.models.property import PropertyModel

    http, _ = client
    stand = await _stand(site=False)
    await _service(stand.company)

    async def code(session):
        return await session.scalar(select(PropertyModel.public_code).where(PropertyModel.id == stand.flats[0]))

    answer = await http.get(f"/api/v1/public/stays/{await _in_session(code)}/services",
                            params={"check_in": str(_day(10)), "check_out": str(_day(13))})
    assert answer.status_code == 404


# ---------- one projector for all flats ----------


async def test_one_projector_is_never_in_two_flats_the_same_night(client):
    http, use = client
    stand = await _stand()
    projector = str(await _service(stand.company, per_night=True, daily_limit=1))
    first = await _booking(stand, stand.flats[0], _day(10), _day(13))
    same_night = await _booking(stand, stand.flats[1], _day(11), _day(12))
    # Arrives the day the first leaves: their nights do not meet.
    next_one = await _booking(stand, stand.flats[0], _day(13), _day(15))
    order = {"items": [{"product_id": projector, "quantity": 1}]}

    def path(booking):
        return f"/api/v1/public/guest/{stand.codes[booking]}"

    placed = await http.post(f"{path(first)}/orders", json=order)
    assert placed.status_code == 201, placed.text
    assert placed.json()["total"] == 15000

    page = (await http.get(path(same_night))).json()
    assert [(s["available"], s["reason"]) for s in page["services"]] == [(False, "taken")]
    refused = await http.post(f"{path(same_night)}/orders", json=order)
    assert refused.status_code == 409
    assert refused.json()["detail"] == {
        "code": "service_unavailable", "reason": "taken", "product_id": projector,
        "message": "Проектор is taken for these dates",
    }
    assert (await http.post(f"{path(next_one)}/orders", json=order)).status_code == 201
    mine = (await http.get(path(first))).json()
    assert [(s["available"], s["reason"]) for s in mine["services"]] == [(False, "ordered")]
    assert mine["orders"][0]["lines"] == [f"Проектор, {_day(10):%d.%m}–{_day(13):%d.%m}"]

    # The host reads the same line; cancelling the order frees the night.
    use(stand.company, *_HOST)
    listed = (await http.get("/api/v1/guest-orders")).json()
    held = next(o for o in listed if o["booking_id"] == str(first))
    assert held["items"][0]["label"] == f"Проектор, {_day(10):%d.%m}–{_day(13):%d.%m}"
    assert (await http.post(f"/api/v1/guest-orders/{held['id']}/cancel")).status_code == 200
    assert (await http.post(f"{path(same_night)}/orders", json=order)).status_code == 201


async def test_another_companys_service_is_not_found(client):
    http, _ = client
    stand = await _stand()
    theirs = await _service((await _stand()).company)
    # During the stay, so that the minibar's rules do not answer first: an unknown product, as any other id.
    booking = await _booking(stand, stand.flats[0], _day(0), _day(2))
    answer = await http.post(f"/api/v1/public/guest/{stand.codes[booking]}/orders",
                             json={"items": [{"product_id": str(theirs), "quantity": 1}]})
    assert (answer.status_code, answer.json()["detail"]) == (422, "No such product")
    assert (await http.get(f"/api/v1/public/guest/{stand.codes[booking]}")).json()["services"] == []


async def test_two_guests_racing_for_the_last_projector_get_it_once():
    from app.presentation.api.v1.public import guest_orders

    stand = await _stand()
    projector = await _service(stand.company, per_night=True, daily_limit=1)
    bookings = [await _booking(stand, flat, _day(20), _day(22)) for flat in stand.flats]

    async def place(booking):
        async def work(session):
            return await guest_orders(session).place(stand.codes[booking], [(projector, 1)], None)

        try:
            return await _in_session(work)
        except Exception as e:  # noqa: BLE001  (the loser's refusal is the result)
            return e

    results = await asyncio.gather(*(place(b) for b in bookings))

    from app.application.inventory.guest_services import ServiceReason, ServiceUnavailableError

    refused = [r for r in results if isinstance(r, ServiceUnavailableError)]
    assert len(refused) == 1 and refused[0].reason == ServiceReason.TAKEN
    assert len([r for r in results if not isinstance(r, Exception)]) == 1


# ---------- what is counted ----------


async def test_the_count_keeps_to_the_company_and_skips_cancelled_orders_and_bookings():
    from app.infrastructure.repositories.inventory import SqlGuestOrderRepository

    stand = await _stand()
    projector = await _service(stand.company, per_night=True)
    live = await _booking(stand, stand.flats[0], _day(30), _day(32))
    gone = await _booking(stand, stand.flats[1], _day(30), _day(32), status="cancelled")
    await _order(stand, live, stand.flats[0], projector, _day(30), _day(32))
    await _order(stand, live, stand.flats[0], projector, _day(30), _day(32), status="cancelled")
    await _order(stand, gone, stand.flats[1], projector, _day(30), _day(32), status="accepted", payment_status="paid")

    async def read(company):
        return await _in_session(
            lambda s: SqlGuestOrderRepository(s).service_dates(company, [projector], _day(31), _day(32))
        )

    [found] = await read(stand.company)
    assert (found.booking_id, found.service_from, found.service_until) == (live, _day(30), _day(32))
    assert await read(uuid.uuid4()) == []
    # A stay that ends the day the window opens is not in it.
    assert await _in_session(
        lambda s: SqlGuestOrderRepository(s).service_dates(stand.company, [projector], _day(32), _day(33))
    ) == []


# ---------- a cancelled booking takes its open orders ----------


async def test_the_host_cancelling_a_booking_cancels_its_open_order_but_not_a_paid_one(client):
    http, use = client
    stand = await _stand()
    projector = await _service(stand.company, per_night=True, daily_limit=1)
    booking = await _booking(stand, stand.flats[0], _day(10), _day(12))
    open_ = await _order(stand, booking, stand.flats[0], projector, _day(10), _day(12))
    paid = await _order(stand, booking, stand.flats[0], projector, _day(10), _day(12), status="accepted",
                        payment_status="paid")

    use(stand.company, *_HOST)
    done = await http.post(f"/api/v1/bookings/{booking}/status", json={"status": "cancelled"})
    assert done.status_code == 200, done.text

    assert await _statuses(open_, paid) == [("cancelled", None), ("accepted", "paid")]
    # The paid order stays for the host to refund, and its night is free all the same.
    other = await _booking(stand, stand.flats[1], _day(10), _day(11))
    placed = await http.post(f"/api/v1/public/guest/{stand.codes[other]}/orders",
                             json={"items": [{"product_id": str(projector), "quantity": 1}]})
    assert placed.status_code == 201, placed.text


async def test_the_hold_sweep_cancels_the_holds_open_order_but_not_a_paid_one():
    from app.application.booking.expire_holds import ExpireHoldsService
    from app.infrastructure.repositories.booking import SqlBookingAuditLogRepository, SqlBookingRepository

    stand = await _stand()
    projector = await _service(stand.company, per_night=True)
    hold = await _booking(stand, stand.flats[0], _day(10), _day(12), status="pending",
                          expires_at=datetime.utcnow() - timedelta(minutes=1))
    open_ = await _order(stand, hold, stand.flats[0], projector, _day(10), _day(12))
    paid = await _order(stand, hold, stand.flats[0], projector, _day(10), _day(12), status="accepted",
                        payment_status="paid")

    async def sweep(session):
        service = ExpireHoldsService(SqlBookingRepository(session), SqlBookingAuditLogRepository(session))
        return [b.id for b in await service.execute(datetime.utcnow())]

    assert hold in await _in_session(sweep)
    assert await _statuses(open_, paid) == [("cancelled", None), ("accepted", "paid")]


async def test_an_ota_cancelling_a_booking_cancels_its_open_order_but_not_a_paid_one():
    from app.application.channex.process_booking_event import ProcessBookingEventService
    from app.domain.channex.entities import ChannexBookingEvent, ChannexListing
    from app.domain.channex.value_objects import ListingSyncState
    from app.infrastructure.repositories.booking import SqlBookingRepository, SqlGuestRepository
    from app.infrastructure.repositories.property import SqlPropertyRepository
    from tests.test_channex_services import FakeEventRepository, FakeGateway, FakeListingRepository, _revision

    stand = await _stand()
    projector = await _service(stand.company, per_night=True)
    booking = await _booking(stand, stand.flats[0], _day(10), _day(12), source="booking")
    open_ = await _order(stand, booking, stand.flats[0], projector, _day(10), _day(12), status="accepted")
    paid = await _order(stand, booking, stand.flats[0], projector, _day(10), _day(12), status="accepted",
                        payment_status="paid")
    listings, events = FakeListingRepository(), FakeEventRepository()
    channex_property = f"prop-{stand.company.hex[:8]}"
    await listings.create(ChannexListing(
        company_id=stand.company, property_id=stand.flats[0], channex_property_id=channex_property,
        channex_room_type_id="room-1", channex_rate_plan_id="rate-1", sync_state=ListingSyncState.ACTIVE,
    ))
    await events.save(ChannexBookingEvent(company_id=stand.company, property_id=stand.flats[0], booking_id=booking,
                                          revision_id="rev-1", unique_id="BDC-1"))

    async def cancel(session):
        service = ProcessBookingEventService(
            listings, events, SqlBookingRepository(session), SqlGuestRepository(session), FakeGateway(),
            SqlPropertyRepository(session),
        )
        return await service.execute(_revision("rev-2", "cancelled", property_id=channex_property))

    assert (await _in_session(cancel)).applied
    assert await _statuses(open_, paid) == [("cancelled", None), ("accepted", "paid")]
