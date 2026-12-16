"""Paid services a host offers guests: a product of another kind, ordered as a guest
order for the days of a stay. Once (decorating the flat for a date) or by the night
(a projector), limited per night across the company's flats, ordered some hours
before check-in. The price is the server's; a service never touches the stock.
"""

import uuid
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from urllib.parse import unquote

import pytest

from app.application.inventory.guest_orders import (
    MinibarAfterHoursError,
    MinibarClosedError,
    ServicesClosedError,
)
from app.application.inventory.guest_services import (
    ServiceReason,
    ServiceUnavailableError,
    service_reason,
    service_span,
    services_open,
)
from app.application.inventory.manage_stock import NewMovement
from app.application.messaging.notifications import render
from app.domain.booking.value_objects import BookingSource, BookingStatus
from app.domain.inventory.entities import (
    GuestOrderItem,
    MovementKind,
    OrderPayment,
    OrderStatus,
    Product,
    ProductKind,
    ServiceDates,
)
from app.domain.messaging.value_objects import NotificationEvent
from app.domain.settings.entities import CompanySettings
from tests.test_guest_orders import CODE, NOW, FakeOrders, _booking, _Settings, _setup
from tests.test_inventory import COMPANY, OWNER, _service
from tests.test_property_services import COMPANY_ID

# NOW is 26 Oct, 11:00 in Almaty; the default stay runs 25 Oct 14:00 to 27 Oct 12:00.


class ServiceOrders(FakeOrders):
    async def service_dates(self, company_id, product_ids, start, end):
        return [
            ServiceDates(i.product_id, o.booking_id, i.service_from, i.service_until)
            for o in self.rows.values()
            if o.company_id == company_id and o.status != OrderStatus.CANCELLED
            for i in o.items
            if i.is_service and i.product_id in product_ids and i.service_from < end and i.service_until > start
        ]


def _service_product(name="Проектор", price="5000", **kw):
    return Product(company_id=COMPANY_ID, name=name, price=Decimal(price), kind=ProductKind.SERVICE, **kw)


async def _services_setup(booking=None, company=None, **product):
    svc, _, movements, products, cola, _ = await _setup(booking, company=company)
    orders = ServiceOrders()
    svc._orders = orders
    locked = []

    async def lock(company_id, ids):
        locked.append((company_id, list(ids)))

    products.lock = lock
    service = await products.add(_service_product(**product))
    return svc, orders, movements, products, service, cola, locked


def _stay(check_in=datetime(2026, 12, 17, 14), check_out=datetime(2026, 12, 20, 12)):
    return check_in, check_out


# ---------- the days a service covers ----------


def test_a_service_once_covers_the_arrival_day_or_today_during_the_stay():
    once = _service_product(name="Оформление")
    assert service_span(once, *_stay(), date(2026, 12, 10)) == (date(2026, 12, 17), date(2026, 12, 18), 1)
    assert service_span(once, *_stay(), date(2026, 12, 18)) == (date(2026, 12, 18), date(2026, 12, 19), 1)


def test_a_service_by_the_night_covers_the_nights_left_from_the_later_of_arrival_and_today():
    projector = _service_product(per_night=True)
    assert service_span(projector, *_stay(), date(2026, 12, 10)) == (date(2026, 12, 17), date(2026, 12, 20), 3)
    assert service_span(projector, *_stay(), date(2026, 12, 19)) == (date(2026, 12, 19), date(2026, 12, 20), 1)


def test_a_stay_within_one_day_counts_one_day():
    projector = _service_product(per_night=True)
    hourly = _stay(datetime(2026, 12, 17, 14), datetime(2026, 12, 17, 20))
    assert service_span(projector, *hourly, date(2026, 12, 17)) == (date(2026, 12, 17), date(2026, 12, 18), 1)


# ---------- whether it can be ordered now ----------


def test_the_lead_time_holds_to_the_minute():
    decoration = _service_product(name="Оформление", lead_hours=12)
    check_in, check_out = _stay()
    at_the_limit = check_in - timedelta(hours=12)
    assert service_reason(decoration, check_in, check_out, at_the_limit, []) is None
    later = at_the_limit + timedelta(minutes=1)
    assert service_reason(decoration, check_in, check_out, later, []) == ServiceReason.TOO_LATE


def test_without_a_lead_time_a_service_is_ordered_until_the_departure_day():
    projector = _service_product(per_night=True)
    check_in, check_out = _stay()
    assert service_reason(projector, check_in, check_out, datetime(2026, 12, 19, 22), []) is None
    # Leaving at noon: no night left to have it for.
    assert service_reason(projector, check_in, check_out, datetime(2026, 12, 20, 9), []) == ServiceReason.TOO_LATE
    by_the_hour = _stay(datetime(2026, 12, 17, 14), datetime(2026, 12, 17, 20))
    assert service_reason(projector, *by_the_hour, datetime(2026, 12, 17, 15), []) is None


def test_the_last_unit_taken_on_any_night_of_the_stay_refuses_it():
    projector = _service_product(per_night=True, daily_limit=1)
    elsewhere = ServiceDates(projector.id, uuid.uuid4(), date(2026, 12, 19), date(2026, 12, 20))
    assert service_reason(projector, *_stay(), datetime(2026, 12, 10), [elsewhere]) == ServiceReason.TAKEN


def test_back_to_back_stays_share_the_unit():
    # One guest leaves the day the other arrives: their nights do not meet.
    projector = _service_product(per_night=True, daily_limit=1)
    before = ServiceDates(projector.id, uuid.uuid4(), date(2026, 12, 14), date(2026, 12, 17))
    after = ServiceDates(projector.id, uuid.uuid4(), date(2026, 12, 20), date(2026, 12, 22))
    assert service_reason(projector, *_stay(), datetime(2026, 12, 10), [before, after]) is None


def test_a_limit_above_one_counts_every_unit_out():
    consoles = _service_product(name="Приставка", per_night=True, daily_limit=2)
    one = ServiceDates(consoles.id, uuid.uuid4(), date(2026, 12, 18), date(2026, 12, 19))
    assert service_reason(consoles, *_stay(), datetime(2026, 12, 10), [one]) is None
    assert service_reason(consoles, *_stay(), datetime(2026, 12, 10), [one, one]) == ServiceReason.TAKEN


def test_no_limit_is_never_taken():
    consoles = _service_product(name="Приставка", per_night=True)
    many = [ServiceDates(consoles.id, uuid.uuid4(), date(2026, 12, 17), date(2026, 12, 20))] * 10
    assert service_reason(consoles, *_stay(), datetime(2026, 12, 10), many) is None


def test_the_same_booking_has_it_already():
    projector = _service_product(per_night=True)
    mine = uuid.uuid4()
    booked = [ServiceDates(projector.id, mine, date(2026, 12, 19), date(2026, 12, 20))]
    assert service_reason(projector, *_stay(), datetime(2026, 12, 10), booked, mine) == ServiceReason.ORDERED
    # Another service's dates are not this one's.
    other = _service_product(name="Приставка", per_night=True)
    assert service_reason(other, *_stay(), datetime(2026, 12, 10), booked, mine) is None


# ---------- who may order ----------


def test_a_live_booking_orders_services_before_arrival_too():
    before = date(2026, 10, 20)
    for status in (BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN):
        assert services_open(_booking(status=status), before, datetime(2026, 10, 20)) is True
    pending = _booking(status=BookingStatus.PENDING)
    assert services_open(pending, before, datetime(2026, 10, 20)) is True
    pending.expires_at = datetime(2026, 10, 20, 0, 30)
    assert services_open(pending, before, datetime(2026, 10, 20)) is True
    assert services_open(pending, before, datetime(2026, 10, 20, 1)) is False


def test_no_services_from_the_departure_day_for_a_closed_stay_or_an_airbnb_guest():
    assert services_open(_booking(), date(2026, 10, 26), datetime(2026, 10, 26)) is True
    assert services_open(_booking(), date(2026, 10, 27), datetime(2026, 10, 27)) is False
    for status in (BookingStatus.CANCELLED, BookingStatus.CHECKED_OUT, BookingStatus.COMPLETED):
        assert services_open(_booking(status=status), date(2026, 10, 26), datetime(2026, 10, 26)) is False
    airbnb = _booking()
    airbnb.source = BookingSource.AIRBNB
    assert services_open(airbnb, date(2026, 10, 26), datetime(2026, 10, 26)) is False


# ---------- ordering ----------


async def test_a_service_by_the_night_is_ordered_for_the_nights_left_at_the_servers_price():
    svc, orders, movements, _, projector, _, locked = await _services_setup(per_night=True, daily_limit=1)
    placed = await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)

    [item] = placed.order.items
    # Ordered on the 26th of a stay 25–27: one night left.
    assert (item.service_from, item.service_until, item.quantity) == (date(2026, 10, 26), date(2026, 10, 27), 1)
    assert (placed.order.total, placed.order.kind) == (Decimal("5000"), ProductKind.SERVICE)
    assert locked == [(COMPANY_ID, [projector.id])]
    assert "Проектор, 26.10 — 5 000 ₸" in unquote(placed.whatsapp_url)


async def test_a_live_hold_orders_before_arrival():
    booking = _booking(status=BookingStatus.PENDING, check_in=datetime(2026, 10, 28, 14),
                       check_out=datetime(2026, 10, 31, 12))
    booking.expires_at = datetime(2026, 10, 26, 6, 30)
    svc, _, _, _, projector, cola, _ = await _services_setup(booking, per_night=True)

    placed = await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)

    [item] = placed.order.items
    assert (item.service_from, item.service_until, item.quantity) == (date(2026, 10, 28), date(2026, 10, 31), 3)
    assert placed.order.total == Decimal("15000")
    # The minibar keeps its own days.
    with pytest.raises(MinibarClosedError):
        await svc.place(CODE, [(cola.id, 1)], None, "ru", NOW)


async def test_the_minibars_hours_do_not_bind_services():
    # NOW is 11:00 in Almaty; the minibar opens at 22:00.
    company = CompanySettings(minibar_opens=time(22), minibar_closes=time(23))
    svc, _, _, _, projector, cola, _ = await _services_setup(company=company)
    with pytest.raises(MinibarAfterHoursError):
        await svc.place(CODE, [(cola.id, 1)], None, "ru", NOW)
    assert (await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)).order.number == 1


async def test_an_airbnb_guest_or_an_expired_hold_orders_no_service():
    airbnb = _booking()
    airbnb.source = BookingSource.AIRBNB
    svc, *_, projector, _, _ = await _services_setup(airbnb)
    with pytest.raises(ServicesClosedError):
        await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)

    expired = _booking(status=BookingStatus.PENDING)
    expired.expires_at = datetime(2026, 10, 26, 5)
    svc, *_, projector, _, _ = await _services_setup(expired)
    with pytest.raises(ServicesClosedError):
        await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)


async def test_an_order_is_all_goods_or_all_services_and_a_service_is_asked_for_once():
    svc, *_, projector, cola, _ = await _services_setup()
    with pytest.raises(ValueError, match="not both"):
        await svc.place(CODE, [(projector.id, 1), (cola.id, 1)], None, "ru", NOW)
    for lines in ([(projector.id, 2)], [(projector.id, 1), (projector.id, 1)]):
        with pytest.raises(ValueError, match="once"):
            await svc.place(CODE, lines, None, "ru", NOW)


async def test_an_inactive_or_another_companys_service_is_not_found():
    svc, _, _, products, projector, _, _ = await _services_setup()
    theirs = await products.add(Product(company_id=uuid.uuid4(), name="Чужой", price=Decimal("1"),
                                        kind=ProductKind.SERVICE))
    projector.is_active = False
    for product in (projector, theirs):
        with pytest.raises(ValueError, match="No such product"):
            await svc.place(CODE, [(product.id, 1)], None, "ru", NOW)


async def test_too_late_for_the_lead_time_is_refused_with_its_reason():
    booking = _booking(check_in=datetime(2026, 10, 26, 20), check_out=datetime(2026, 10, 28, 12))
    svc, *_, decoration, _, _ = await _services_setup(booking, name="Оформление", lead_hours=12)
    with pytest.raises(ServiceUnavailableError) as refused:
        await svc.place(CODE, [(decoration.id, 1)], None, "ru", NOW)
    assert (refused.value.reason, refused.value.product_id) == (ServiceReason.TOO_LATE, decoration.id)


async def test_the_same_booking_ordering_it_again_is_told_it_has_it():
    svc, orders, *_ , projector, _, _ = await _services_setup(per_night=True)
    first = await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)
    # The same cart within a minute is the same order, the nights notwithstanding.
    again = await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)
    assert (again.repeated, again.order.id) == (True, first.order.id)
    with pytest.raises(ServiceUnavailableError) as refused:
        await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW + timedelta(minutes=5))
    assert refused.value.reason == ServiceReason.ORDERED
    # Once cancelled, it may be ordered again.
    await svc.cancel(COMPANY_ID, first.order.id, None)
    assert (await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW + timedelta(minutes=6))).order.total


async def test_delivering_a_service_moves_no_stock():
    svc, _, movements, _, projector, _, _ = await _services_setup(per_night=True)
    order = (await svc.place(CODE, [(projector.id, 1)], None, "ru", NOW)).order
    before = list(movements.rows)
    await svc.accept(COMPANY_ID, order.id, None)
    done = await svc.deliver(COMPANY_ID, order.id, OrderPayment.KASPI, OWNER)
    assert done.status == OrderStatus.DELIVERED
    assert movements.rows == before


async def test_the_minibars_menu_holds_goods_only():
    svc, *_, projector, cola, _ = await _services_setup()
    menu = [p.id for p in await svc.menu(COMPANY_ID)]
    assert cola.id in menu and projector.id not in menu


# ---------- the line's text ----------


def test_an_order_line_reads_as_goods_or_as_a_service_with_its_dates():
    def line(**kw):
        return GuestOrderItem(product_id=uuid.uuid4(), price=Decimal("1"), **kw)

    assert line(name="Кола", quantity=2).label == "Кола × 2"
    assert line(name="Кола", quantity=1).label == "Кола"
    nights = line(name="Проектор", quantity=3, service_from=date(2026, 12, 17), service_until=date(2026, 12, 20))
    assert nights.label == "Проектор, 17.12–20.12"
    once = line(name="Оформление к свиданию", quantity=1, service_from=date(2026, 12, 17),
                service_until=date(2026, 12, 18))
    assert once.label == "Оформление к свиданию, 17.12"


def test_the_host_and_the_guest_page_read_the_same_line():
    from app.presentation.schemas.guest_orders import GuestOrderItemResponse

    item = GuestOrderItem(product_id=uuid.uuid4(), name="Проектор", price=Decimal("5000"), quantity=3,
                          service_from=date(2026, 12, 17), service_until=date(2026, 12, 20))
    read = GuestOrderItemResponse.model_validate(item, from_attributes=True)
    assert (read.label, read.service_until) == ("Проектор, 17.12–20.12", date(2026, 12, 20))


def test_the_host_is_told_of_services_without_a_delivery():
    order = {"number": 5, "property_name": "Кв. 92", "lines": ["Проектор, 17.12–20.12"], "total": "15000",
             "billing": "booking"}
    text = render(NotificationEvent.GUEST_ORDER, {**order, "kind": "service"})
    assert text.startswith("🛎 <b>Заказ услуг №5</b>") and "везите" not in text
    assert "🛒 <b>Новый заказ №5</b>" in render(NotificationEvent.GUEST_ORDER, {**order, "kind": "goods"})


# ---------- the host's catalogue ----------


async def test_a_service_is_made_with_its_kind_and_fields_and_the_kind_never_changes():
    svc, _ = _service()
    projector = await svc.add_product(COMPANY, kind="service", name="Проектор", price=Decimal("5000"),
                                      per_night=True, daily_limit=1, lead_hours=0)
    assert (projector.kind, projector.per_night, projector.daily_limit) == (ProductKind.SERVICE, True, 1)
    changed = await svc.update_product(COMPANY, projector.id, daily_limit=None, lead_hours=12, price=Decimal("6000"))
    assert (changed.daily_limit, changed.lead_hours, changed.price) == (None, 12, Decimal("6000"))
    with pytest.raises(ValueError, match="cannot be changed"):
        await svc.update_product(COMPANY, projector.id, kind=ProductKind.GOODS)


async def test_goods_refuse_a_services_fields_and_a_service_refuses_a_threshold():
    svc, _ = _service()
    for fields in ({"per_night": True}, {"daily_limit": 1}, {"lead_hours": 12}):
        with pytest.raises(ValueError, match="Goods"):
            await svc.add_product(COMPANY, name="Кола", price=Decimal("800"), **fields)
    with pytest.raises(ValueError, match="threshold"):
        await svc.add_product(COMPANY, kind="service", name="Проектор", price=Decimal("1"), par_level=1)
    for fields, word in (({"daily_limit": 0}, "limit"), ({"lead_hours": 721}, "lead time")):
        with pytest.raises(ValueError, match=word):
            await svc.add_product(COMPANY, kind="service", name="Проектор", price=Decimal("1"), **fields)


async def test_a_service_takes_no_stock_movement_and_stays_off_the_list_to_buy():
    svc, _ = _service()
    projector = await svc.add_product(COMPANY, kind="service", name="Проектор", price=Decimal("5000"))
    cola = await svc.add_product(COMPANY, name="Кола", price=Decimal("800"), par_level=5)
    for kind in (MovementKind.PURCHASE, MovementKind.WRITEOFF, MovementKind.ADJUST):
        move = NewMovement(company_id=COMPANY, product_id=projector.id, kind=kind, quantity=1, created_by=OWNER,
                           unit_cost=Decimal("1"), note="x")
        with pytest.raises(ValueError, match="no stock"):
            await svc.record(move)
    assert [p.id for p in await svc.to_buy(COMPANY)] == [cola.id]
    assert [p.id for p in await svc.list(COMPANY, kind=ProductKind.SERVICE)] == [projector.id]
    assert [p.id for p in await svc.list(COMPANY, kind=ProductKind.GOODS)] == [cola.id]


# ---------- the guest's page ----------


async def test_the_guest_page_offers_services_while_the_booking_may_order_them():
    from tests.test_guest_panel import CODE as PANEL_CODE
    from tests.test_guest_panel import NOW as PANEL_NOW
    from tests.test_guest_panel import _setup as panel_setup
    from tests.test_inventory import FakeMovements, FakeProducts

    page = panel_setup()
    products = FakeProducts(FakeMovements())
    orders = ServiceOrders()
    page._products, page._orders, page._settings = products, orders, _Settings()
    projector = await products.add(_service_product(per_night=True, daily_limit=1))

    panel = await page.execute(PANEL_CODE, PANEL_NOW)
    [offer] = panel.services
    # On the 25th of a stay 25–27: two nights.
    assert (offer.product.id, offer.nights, offer.total, offer.reason) == (projector.id, 2, Decimal("10000"), None)
    assert panel.menu == []

    stay = panel.booking
    from app.domain.inventory.entities import GuestOrder

    mine = GuestOrder(company_id=COMPANY_ID, booking_id=stay.id, property_id=stay.property_id, total=Decimal("1"),
                      items=[GuestOrderItem(product_id=projector.id, name="Проектор", price=Decimal("5000"),
                                            quantity=1, service_from=date(2026, 10, 26),
                                            service_until=date(2026, 10, 27))])
    await orders.add(mine)
    [offer] = (await page.execute(PANEL_CODE, PANEL_NOW)).services
    assert offer.reason == ServiceReason.ORDERED


async def test_no_services_on_the_page_of_an_airbnb_guest():
    from tests.test_guest_panel import CODE as PANEL_CODE
    from tests.test_guest_panel import NOW as PANEL_NOW
    from tests.test_guest_panel import _setup as panel_setup
    from tests.test_inventory import FakeMovements, FakeProducts

    page = panel_setup(source=BookingSource.AIRBNB)
    products = FakeProducts(FakeMovements())
    page._products, page._orders, page._settings = products, ServiceOrders(), _Settings()
    await products.add(_service_product())
    assert (await page.execute(PANEL_CODE, PANEL_NOW)).services is None

