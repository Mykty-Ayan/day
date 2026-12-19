"""A booking made with a promo code: which codes it takes, what it keeps of them, and how
a code's uses are counted. The price a code gives is in test_promo_price.py."""

import uuid
from dataclasses import replace
from datetime import datetime, timedelta
from decimal import Decimal

import pytest

from app.application.booking.create_booking import CreateBookingInput, CreateBookingService
from app.application.booking.stay_rules import company_now
from app.application.booking.update_booking import UpdateBookingInput, UpdateBookingService
from app.application.promo.check_code import CheckPromoCodeService
from app.domain.auth.permissions import Permission
from app.domain.booking.value_objects import BookingStatus
from app.domain.promo.entities import DayCodeHost, PromoCode, PromoRefusedError
from app.domain.promo.repositories import PromoCodeRepository
from app.domain.property.entities import DiscountRule, PricingConfig
from tests.test_booking_services import (
    COMPANY_ID,
    OTHER_COMPANY_ID,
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
from tests.test_promo_codes import _other_company
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

# 1 July 2030 is a Monday.
JUL_1 = datetime(2030, 7, 1, 14)


def _day(n: int, hour: int = 14) -> datetime:
    return JUL_1.replace(day=n, hour=hour)


class FakePromoCodeRepository(PromoCodeRepository):
    """Counts uses from the bookings, as the database does. Names are not checked here: the
    database's tests are in test_day_promo_store.py."""

    def __init__(self, bookings: FakeBookingRepository, guests: FakeGuestRepository) -> None:
        self._codes: dict[uuid.UUID, PromoCode] = {}
        self._bookings = bookings
        self._guests = guests
        # (code id, company id): who agreed, when, and when it left.
        self.hosts: dict[tuple[uuid.UUID, uuid.UUID], DayCodeHost] = {}

    async def add(self, promo):
        self._codes[promo.id] = promo
        return promo

    async def get(self, company_id, promo_id):
        promo = self._codes.get(promo_id)
        return promo if promo and promo.company_id == company_id else None

    async def list(self, company_id, *, include_inactive=False):
        return [p for p in self._codes.values() if p.company_id == company_id and (include_inactive or p.is_active)]

    async def update(self, promo):
        self._codes[promo.id] = promo
        return promo

    async def get_by_code(self, company_id, code, *, lock=False):
        return next((p for p in self._codes.values() if p.company_id == company_id and p.code == code), None)

    async def count_uses(self, company_id, promo_id, *, guest_ids=None):
        return sum(
            1
            for b in self._bookings._bookings.values()
            if b.company_id == company_id and b.promo_code_id == promo_id and b.status != BookingStatus.CANCELLED
            and (guest_ids is None or b.guest_id in guest_ids)
        )

    async def uses_by_code(self, company_id):
        return {p.id: n for p in self._codes.values() if (n := await self.count_uses(company_id, p.id))}

    def _day(self, promo_id):
        promo = self._codes.get(promo_id)
        return promo if promo and promo.is_day else None

    async def add_day(self, promo):
        self._codes[promo.id] = promo
        return promo

    async def get_day(self, promo_id):
        return self._day(promo_id)

    async def list_day(self):
        return [p for p in self._codes.values() if p.is_day]

    async def set_day_active(self, promo_id, is_active):
        promo = self._day(promo_id)
        if promo:
            promo.is_active = is_active
        return promo

    async def get_day_by_code(self, code, *, lock=False):
        return next((p for p in self._codes.values() if p.is_day and p.code == code), None)

    async def day_name_taken(self, code):
        return await self.get_day_by_code(code) is not None

    async def join_day(self, promo_id, company_id, user_id, now):
        if self._day(promo_id) is None:
            return False
        self.hosts[(promo_id, company_id)] = DayCodeHost(company_id, now, user_id)
        return True

    async def leave_day(self, promo_id, company_id, now):
        host = self.hosts.get((promo_id, company_id))
        if host and host.left_at is None:
            self.hosts[(promo_id, company_id)] = replace(host, left_at=now)

    async def day_hosts(self, promo_id):
        return [h for (p, _), h in self.hosts.items() if p == promo_id]

    async def takes_part(self, promo_id, company_id, *, lock=False):
        host = self.hosts.get((promo_id, company_id))
        return host is not None and host.left_at is None

    def _day_uses(self, promo_id, now):
        if self._day(promo_id) is None:
            return []
        return [
            b for b in self._bookings._bookings.values()
            if b.promo_code_id == promo_id
            and b.status != BookingStatus.CANCELLED
            and not (b.status == BookingStatus.PENDING and b.expires_at is not None and b.expires_at <= now)
        ]

    async def count_day_uses(self, promo_id, *, now, phone=None):
        uses = self._day_uses(promo_id, now)
        if phone is None:
            return len(uses)
        # A list, not a generator: an await inside a generator makes it an async one, which len and sum refuse.
        return len([b for b in uses if (await self._guests.get_by_id(b.guest_id)).phone == phone])

    async def day_uses_by_company(self, promo_id, *, now):
        counts: dict[uuid.UUID, int] = {}
        for b in self._day_uses(promo_id, now):
            counts[b.company_id] = counts.get(b.company_id, 0) + 1
        return counts


class Desk:
    """A company with one flat at 10 000 a night, and its codes."""

    def __init__(self):
        self.props = FakePropertyRepository()
        self.pricing = FakePricingConfigRepository()
        self.discounts = FakeDiscountRuleRepository()
        self.bookings = FakeBookingRepository()
        self.guests = FakeGuestRepository()
        self.codes = FakePromoCodeRepository(self.bookings, self.guests)
        audit = FakeBookingAuditLogRepository()
        calc = _build_price_calculator(
            self.pricing, discount_repo=self.discounts, day_price_repo=FakeDayPriceRepository()
        )
        checker = CheckPromoCodeService(self.codes, self.guests)
        self.create = CreateBookingService(self.bookings, self.guests, self.props, audit, calc, None, checker)
        self.update = UpdateBookingService(self.bookings, self.props, audit, calc)
        self.prop = _make_property()
        self.config = PricingConfig(property_id=self.prop.id, base_price=Decimal("10000"))

    async def code(self, company_id=COMPANY_ID, **fields) -> PromoCode:
        await self.props.save(self.prop)
        await self.pricing.save(self.config)
        promo = PromoCode(**{"company_id": company_id, "code": "SUMMER", "discount_percent": Decimal("10"), **fields})
        return await self.codes.add(promo)

    async def book(self, promo_code="summer", check_in=1, check_out=4, phone="+77070000001", **fields):
        await self.props.save(self.prop)
        await self.pricing.save(self.config)
        return await self.create.execute(
            CreateBookingInput(
                company_id=COMPANY_ID, property_id=self.prop.id, guest_name="Ерлан", guest_phone=phone,
                check_in=_day(check_in), check_out=_day(check_out, 12), promo_code=promo_code, **fields,
            )
        )


async def test_a_booking_keeps_its_code_its_terms_and_what_it_took():
    desk = Desk()
    promo = await desk.code()
    booking = await desk.book()
    assert (booking.promo_code_id, booking.promo_terms, booking.promo_discount) == (
        promo.id, promo.terms, Decimal("3000"),
    )
    assert (booking.calculated_price, booking.total_price) == (Decimal("27000"), Decimal("27000"))


@pytest.mark.parametrize(
    ("code", "booked_as", "reason"),
    [
        ({}, "winter", "unknown"),
        ({}, "sum mer", "unknown"),  # badly typed
        ({"is_active": False}, "summer", "unknown"),
        ({"company_id": OTHER_COMPANY_ID}, "summer", "unknown"),
        ({"min_nights": 4}, "summer", "min_nights"),
        ({"stay_from": _day(10).date()}, "summer", "dates"),
    ],
)
async def test_a_refused_code_refuses_the_booking_and_makes_no_guest(code, booked_as, reason):
    desk = Desk()
    await desk.code(**code)
    with pytest.raises(PromoRefusedError) as refused:
        await desk.book(booked_as)
    assert refused.value.reason == reason
    assert (desk.bookings._bookings, desk.guests._guests) == ({}, {})


async def test_a_refusal_for_the_minimum_names_it():
    desk = Desk()
    await desk.code(min_nights=4)
    with pytest.raises(PromoRefusedError) as refused:
        await desk.book()
    assert refused.value.min_nights == 4


@pytest.mark.parametrize(("days_left", "reason"), [(0, None), (-1, "expired")])
async def test_a_code_is_taken_to_the_end_of_its_last_day(days_left, reason):
    desk = Desk()
    today = (await company_now(None, COMPANY_ID)).date()
    await desk.code(book_until=today + timedelta(days=days_left))
    try:
        await desk.book()
        refusal = None
    except PromoRefusedError as e:
        refusal = e.reason
    assert refusal == reason


async def test_a_cancelled_booking_gives_its_use_back():
    desk = Desk()
    await desk.code(max_uses=1)
    first = await desk.book()
    with pytest.raises(PromoRefusedError) as refused:
        await desk.book(check_in=10, check_out=12)
    assert refused.value.reason == "used_up"
    first.status = BookingStatus.CANCELLED
    assert (await desk.book(check_in=10, check_out=12)).promo_discount == Decimal("2000")


@pytest.mark.parametrize(("phone", "reason"), [("+77070000001", "guest_used"), ("+77070000002", None), (None, None)])
async def test_a_code_once_per_guest_refuses_a_guest_who_has_it(phone, reason):
    desk = Desk()
    await desk.code(once_per_guest=True)
    await desk.book()
    try:
        await desk.book(check_in=10, check_out=12, phone=phone)
        refusal = None
    except PromoRefusedError as e:
        refusal = e.reason
    assert refusal == reason


async def test_a_code_the_long_stay_discount_beats_is_left_off_and_not_spent():
    desk = Desk()
    promo = await desk.code(max_uses=1)
    rule = DiscountRule(pricing_config_id=desk.config.id, min_nights=3, discount_percent=Decimal("20"))
    await desk.discounts.save(rule)
    booking = await desk.book()
    assert (booking.promo_code_id, booking.promo_terms, booking.promo_discount) == (None, None, 0)
    assert booking.total_price == Decimal("24000")
    assert await desk.codes.count_uses(COMPANY_ID, promo.id) == 0


async def test_a_price_typed_by_hand_stays_and_the_code_is_still_kept():
    desk = Desk()
    promo = await desk.code()
    booking = await desk.book(total_price=Decimal("25000"))
    assert (booking.total_price, booking.calculated_price) == (Decimal("25000"), Decimal("27000"))
    assert (booking.promo_code_id, booking.promo_discount) == (promo.id, Decimal("3000"))


@pytest.mark.parametrize(
    ("code", "check_out", "discount", "total"),
    [
        # A night more at the booked 10 %, though the code is now 50 % and switched off.
        ({}, 5, "4000", "36000"),
        # The booked terms cover none of the new nights: nothing off, the code stays on the booking.
        ({"stay_until": _day(3).date()}, None, "0", "20000"),
    ],
)
async def test_new_dates_reprice_with_the_terms_the_booking_was_made_with(code, check_out, discount, total):
    desk = Desk()
    promo = await desk.code(**code)
    booking = await desk.book()
    await desk.codes.update(replace(promo, discount_percent=Decimal("50"), stay_until=None, is_active=False))
    dates = {"check_out": _day(check_out, 12)} if check_out else {"check_in": _day(10), "check_out": _day(12, 12)}
    moved = await desk.update.execute(UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, **dates))
    assert (moved.promo_discount, moved.total_price, moved.promo_code_id) == (
        Decimal(discount), Decimal(total), promo.id,
    )


def test_a_request_without_a_code_hashes_as_before_codes_existed():
    # A CRM retry of a key saved before this release must find its booking.
    import hashlib
    import json

    from app.presentation.api.v1.bookings import _request_hash
    from app.presentation.schemas.booking import BookingCreate

    body = BookingCreate(property_id=uuid.uuid4(), guest_name="Ерлан", check_in=_day(1), check_out=_day(2, 12))
    before = body.model_dump(
        mode="json", exclude={"override_rules", "agent_id", "total_price", "promo_code", "door_code"}
    )
    assert _request_hash(body) == hashlib.sha256(json.dumps(before, sort_keys=True).encode()).hexdigest()
    assert _request_hash(body.model_copy(update={"promo_code": "SUMMER"})) != _request_hash(body)
    # An empty form field is no code, not a wrong one.
    assert BookingCreate(**{**body.model_dump(), "promo_code": " "}).promo_code is None


# ---------- Through the API, on the database ----------

_STAY = {"guest_name": "Жалгас", "guest_phone": "+7 707 901 11 60", "check_in": "2030-07-01T14:00:00",
         "check_out": "2030-07-02T12:00:00", "adults_count": 1}
_WRITE = (Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_WRITE)


async def _made(client, use, **code) -> dict:
    use(*_WRITE)
    made = await client.post("/api/v1/promo-codes", json={"code": "summer", "discount_percent": 10, **code})
    assert made.status_code == 201, made.text
    return made.json()


@pytest.mark.integration
async def test_a_booking_shows_its_code_in_the_answer_and_the_feed(flat, monkeypatch):  # noqa: F811
    import app.application.booking.booking_feed as feed

    # The feed shows a change once it settled (30 s); here, at once.
    monkeypatch.setattr(feed, "FEED_SETTLE", timedelta(0))
    client, prop, use = flat
    await _made(client, use)

    booked = await client.post("/api/v1/bookings", json={**_STAY, "property_id": str(prop), "promo_code": "Summer"})
    assert booked.status_code == 201, booked.text
    answer = booked.json()
    assert (answer["promo_code"], answer["promo_discount"], answer["total_price"]) == ("SUMMER", 2000, 18000)
    item = (await client.get("/api/v1/bookings/feed")).json()["items"][0]
    assert (item["promo_code"], item["promo_discount"]) == ("SUMMER", "2000.00")


@pytest.mark.integration
async def test_the_codes_list_counts_uses_and_a_cancellation_gives_one_back(flat):  # noqa: F811
    client, prop, use = flat
    await _made(client, use)
    booking = (await client.post("/api/v1/bookings", json={**_STAY, "property_id": str(prop), "promo_code": "summer"}))
    assert [c["uses"] for c in (await client.get("/api/v1/promo-codes")).json()] == [1]

    await client.post(f"/api/v1/bookings/{booking.json()['id']}/status", json={"status": "cancelled"})
    assert [c["uses"] for c in (await client.get("/api/v1/promo-codes")).json()] == [0]


@pytest.mark.integration
@pytest.mark.parametrize(
    ("code", "detail"),
    [
        ({"code": "winter"}, {"reason": "unknown"}),
        ({"min_nights": 3}, {"reason": "min_nights", "min_nights": 3}),
    ],
)
async def test_a_refused_code_answers_422_and_books_nothing(flat, code, detail):  # noqa: F811
    client, prop, use = flat
    await _made(client, use, **code)

    refused = await client.post("/api/v1/bookings", json={**_STAY, "property_id": str(prop), "promo_code": "summer"})
    assert refused.status_code == 422, refused.text
    answer = refused.json()["detail"]
    assert {k: v for k, v in answer.items() if k != "message"} == {"code": "promo_refused", **detail}
    assert answer["message"]
    assert (await client.get("/api/v1/bookings")).json()["total"] == 0


@pytest.mark.integration
async def test_a_guest_with_the_code_is_known_by_any_spelling_of_the_phone(flat):  # noqa: F811
    client, prop, use = flat
    await _made(client, use, once_per_guest=True)
    first = await client.post("/api/v1/bookings", json={**_STAY, "property_id": str(prop), "promo_code": "summer"})
    assert first.status_code == 201, first.text

    again = {**_STAY, "guest_phone": "87079011160", "check_in": "2030-07-10T14:00:00",
             "check_out": "2030-07-11T12:00:00", "property_id": str(prop), "promo_code": "summer"}
    refused = await client.post("/api/v1/bookings", json=again)
    assert (refused.status_code, refused.json()["detail"]["reason"]) == (422, "guest_used")


@pytest.mark.integration
async def test_another_companys_code_is_unknown(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    await _other_company("SUMMER")
    use(*_WRITE)
    refused = await client.post("/api/v1/bookings", json={**_STAY, "property_id": str(prop), "promo_code": "summer"})
    assert (refused.status_code, refused.json()["detail"]["reason"]) == (422, "unknown")


async def _second_flat(prop_id: uuid.UUID) -> uuid.UUID:
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.config import settings
    from app.infrastructure.models.property import PricingConfigModel, PropertyModel
    from tests.test_property_tag_filter import _flat, _seed

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine)() as session:
            company_id = await session.scalar(select(PropertyModel.company_id).where(PropertyModel.id == prop_id))
    finally:
        await engine.dispose()
    second = _flat(company_id, "Т14")
    await _seed(second, PricingConfigModel(property_id=second.id, base_price=Decimal("20000")))
    return second.id


@pytest.mark.integration
async def test_two_bookings_racing_for_a_codes_last_use_leave_one(flat):  # noqa: F811  (the imported fixture)
    import asyncio

    client, prop, use = flat
    other = await _second_flat(prop)
    await _made(client, use, max_uses=1)

    answers = await asyncio.gather(*(
        client.post("/api/v1/bookings", json={**_STAY, "property_id": str(p), "promo_code": "summer"})
        for p in (prop, other)
    ))
    assert sorted(a.status_code for a in answers) == [201, 422]
    assert [c["uses"] for c in (await client.get("/api/v1/promo-codes")).json()] == [1]


@pytest.mark.integration
@pytest.mark.parametrize(
    ("code", "asked", "expected"),
    [
        ({}, {}, {"promo_discount": 2000, "total": 18000, "promo_refusal": None, "promo_min_nights": None}),
        ({}, {"promo_code": "winter"}, {"promo_discount": 0, "total": 20000, "promo_refusal": "unknown"}),
        ({"min_nights": 3}, {}, {"promo_discount": 0, "total": 20000, "promo_refusal": "min_nights",
                                 "promo_min_nights": 3}),
    ],
)
async def test_the_price_with_a_code_says_what_it_takes_or_why_not(flat, code, asked, expected):  # noqa: F811
    client, prop, use = flat
    await _made(client, use, **code)
    body = {"property_id": str(prop), "check_in": _STAY["check_in"], "check_out": _STAY["check_out"],
            "promo_code": "summer", "guest_phone": _STAY["guest_phone"], **asked}
    answer = await client.post("/api/v1/bookings/calculate-price", json=body)
    assert answer.status_code == 200, answer.text
    assert {k: answer.json()[k] for k in expected} == expected


# ---------- The price of new dates for a booking already made ----------


@pytest.mark.integration
async def test_the_preview_of_new_dates_is_what_the_booking_then_saves_after_the_code_is_off(flat):  # noqa: F811
    client, prop, use = flat
    code = await _made(client, use)
    booked = (await client.post("/api/v1/bookings", json={**_STAY, "property_id": str(prop), "promo_code": "summer"}))
    await client.patch(f"/api/v1/promo-codes/{code['id']}", json={"is_active": False})

    longer = {"check_in": _STAY["check_in"], "check_out": "2030-07-03T12:00:00"}
    preview = await client.post(
        "/api/v1/bookings/calculate-price",
        json={"property_id": str(prop), "booking_id": booked.json()["id"], **longer},
    )
    assert preview.status_code == 200, preview.text
    saved = await client.patch(f"/api/v1/bookings/{booked.json()['id']}", json=longer)
    assert saved.status_code == 200, saved.text
    assert (preview.json()["total"], preview.json()["promo_discount"]) == (36000, 4000)
    assert (saved.json()["total_price"], saved.json()["promo_discount"]) == (36000, 4000)


@pytest.mark.integration
async def test_the_preview_of_another_companys_booking_is_not_found(flat):  # noqa: F811
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.property import PricingConfigModel
    from app.main import app
    from app.presentation.api.deps import Principal, get_principal
    from tests.test_property_tag_filter import _flat, _seed

    client, prop, use = flat
    use(*_WRITE)
    ours = await client.post("/api/v1/bookings", json={**_STAY, "property_id": str(prop)})
    theirs = uuid.uuid4()
    their_flat = _flat(theirs, "Т20")
    await _seed(
        CompanyModel(id=theirs, name=f"Preview other {theirs.hex[:6]}"),
        their_flat,
        PricingConfigModel(property_id=their_flat.id, base_price=Decimal("20000")),
    )
    app.dependency_overrides[get_principal] = lambda: Principal(
        company_id=theirs, permissions=frozenset(_WRITE), kind="api_key", api_key_id=uuid.uuid4(), actor_id=uuid.uuid4()
    )

    answer = await client.post(
        "/api/v1/bookings/calculate-price",
        json={"property_id": str(their_flat.id), "booking_id": ours.json()["id"],
              "check_in": _STAY["check_in"], "check_out": _STAY["check_out"]},
    )
    assert answer.status_code == 404, answer.text


def test_a_preview_takes_a_booking_or_a_code_not_both():
    from pydantic import ValidationError

    from app.presentation.schemas.booking import PriceCalculateRequest

    stay = {"property_id": uuid.uuid4(), "check_in": _day(1), "check_out": _day(2, 12)}
    with pytest.raises(ValidationError):
        PriceCalculateRequest(**stay, booking_id=uuid.uuid4(), promo_code="SUMMER")
    assert PriceCalculateRequest(**stay, booking_id=uuid.uuid4(), promo_code=" ").promo_code is None
