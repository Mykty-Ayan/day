"""A guest's personal code: 10 % off a friend's first booking in Day, at most 10 000, paid by a host
that accepts invited guests. The rules are the 0.14.0 plan's section 7; a host's own code is in
test_promo_*.py. The flat of the fixture costs 20 000 a night."""

import asyncio
import secrets
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.application.messaging.notifications import render
from app.config import settings
from app.domain.auth.permissions import Permission
from app.domain.guest_app.entities import REFERRAL_ALPHABET, REFERRAL_CODE_LENGTH
from app.domain.messaging.value_objects import NotificationEvent
from app.domain.promo.entities import PromoTerms, friend_terms
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

_HOST = (
    Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE,
    Permission.SETTINGS_READ, Permission.SETTINGS_WRITE,
)
# The flat's page books from today on; the cabinet any day.
PAGE_DAY = date.today() + timedelta(days=30)


def _phone() -> str:
    return f"+7707{secrets.randbelow(10**7):07d}"


def _stay(first: int, nights: int) -> dict:
    """Nights from 2 August 2030 on, by the cabinet's clock."""
    check_in = date(2030, 8, first)
    return {"check_in": f"{check_in}T14:00:00", "check_out": f"{check_in + timedelta(days=nights)}T12:00:00"}


# ---------- Seeding ----------


async def _db(*rows) -> None:
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            for row in rows:
                session.add(row)
                await session.flush()
            await session.commit()
    finally:
        await engine.dispose()


async def _read(stmt):
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine)() as session:
            return (await session.execute(stmt)).one()
    finally:
        await engine.dispose()


async def _inviter(phone: str | None = None, code: str | None = None) -> tuple[str, uuid.UUID, str]:
    """A guest account: its personal code, id and phone."""
    from app.infrastructure.models.guest_app import GuestAccountModel

    code = code or "".join(secrets.choice(REFERRAL_ALPHABET) for _ in range(REFERRAL_CODE_LENGTH))
    account = GuestAccountModel(id=uuid.uuid4(), phone=phone or _phone(), language="ru", referral_code=code)
    await _db(account)
    return code, account.id, account.phone


async def _elsewhere(phone: str, status: str = "confirmed", mode: str = "daily", expires_at=None) -> None:
    """A booking on this number at another host."""
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.booking import BookingModel, GuestModel
    from tests.test_property_tag_filter import _flat

    company = uuid.uuid4()
    their_flat = _flat(company, "Чужая")
    guest = GuestModel(id=uuid.uuid4(), company_id=company, name="Кто-то", phone=phone)
    start = datetime(2030, 3, 1, 14)
    await _db(
        CompanyModel(id=company, name=f"Referral other {company.hex[:6]}"),
        their_flat,
        guest,
        BookingModel(
            company_id=company, property_id=their_flat.id, guest_id=guest.id, check_in=start,
            check_out=start + (timedelta(hours=3) if mode == "hourly" else timedelta(days=1, hours=-2)),
            rental_mode=mode, status=status, total_price=20000, calculated_price=20000, expires_at=expires_at,
        ),
    )


async def _flat_of(prop: uuid.UUID, price: str, mode: str = "daily", **pricing) -> uuid.UUID:
    """Another flat of the fixture's company."""
    from app.infrastructure.models.property import PricingConfigModel
    from tests.test_property_tag_filter import _company_of, _flat

    second = _flat(await _company_of(prop), "Т25")
    second.rental_mode = mode
    await _db(second, PricingConfigModel(property_id=second.id, base_price=Decimal(price), **pricing))
    return second.id


async def _long_stay_rule(prop: uuid.UUID, nights: int, percent: str) -> None:
    from app.infrastructure.models.property import DiscountRuleModel, PricingConfigModel

    config = (await _read(select(PricingConfigModel.id).where(PricingConfigModel.property_id == prop)))[0]
    await _db(DiscountRuleModel(pricing_config_id=config, min_nights=nights, discount_percent=Decimal(percent)))


async def _saved(booking_id: str):
    """What the answers never show: who invited, and the terms as stored."""
    from app.infrastructure.models.booking import BookingModel

    return await _read(
        select(BookingModel.invited_by, BookingModel.promo_terms, BookingModel.promo_code_id).where(
            BookingModel.id == uuid.UUID(booking_id)
        )
    )


async def _accepting(client, use, accepts: bool = True) -> None:
    use(*_HOST)
    changed = await client.patch("/api/v1/settings", json={"accepts_referrals": accepts})
    assert changed.status_code == 200, changed.text
    assert changed.json()["accepts_referrals"] is accepts


async def _book(client, prop, code: str | None, phone: str | None, **fields):
    body = {"property_id": str(prop), "guest_name": "Бек", "guest_phone": phone, **_stay(2, 3), **fields}
    if code is not None:
        body["promo_code"] = code
    return await client.post("/api/v1/bookings", json=body)


# ---------- Section 7, through the API on the database ----------


@pytest.mark.integration
@pytest.mark.parametrize(("price", "nights", "discount"), [("20000", 3, 6000), ("25000", 2, 5000)])
async def test_a_friend_gets_ten_percent_of_the_nights(flat, price, nights, discount):  # noqa: F811
    # Example 1: Бек, 3 nights at 20 000; Чингиз, 2 nights at 25 000.
    client, prop, use = flat
    code, inviter, _ = await _inviter()
    await _accepting(client, use)
    room = prop if price == "20000" else await _flat_of(prop, price)

    booked = await _book(client, room, code.lower(), _phone(), **_stay(2, nights))
    assert booked.status_code == 201, booked.text
    answer = booked.json()
    total = int(price) * nights
    assert (answer["promo_code"], answer["promo_kind"], answer["promo_discount"]) == (code, "friend", discount)
    assert (answer["total_price"], answer["calculated_price"]) == (total - discount, total - discount)
    invited_by, terms, promo_code_id = await _saved(answer["id"])
    assert (invited_by, promo_code_id) == (inviter, None)
    assert terms == {**friend_terms(code).to_dict()} and terms["max_discount"] == "10000"


@pytest.mark.integration
async def test_a_friends_discount_is_at_most_ten_thousand(flat):  # noqa: F811
    client, prop, use = flat
    code, _, _ = await _inviter()
    await _accepting(client, use)

    booked = await _book(client, prop, code, _phone(), **_stay(2, 6))  # 120 000: 10 % is 12 000
    assert booked.status_code == 201, booked.text
    assert (booked.json()["promo_discount"], booked.json()["total_price"]) == (10000, 110000)


@pytest.mark.integration
@pytest.mark.parametrize(("nights", "percent", "discount"), [(7, "15", 21000), (3, "10", 6000)])
async def test_the_long_stay_discount_wins_and_the_friend_is_still_counted(  # noqa: F811
    flat, nights, percent, discount  # noqa: F811
):
    # Example 4: 7 nights, 140 000, 15 % = 21 000 against a friend's 10 000; and a tie (6 000 each).
    client, prop, use = flat
    code, inviter, _ = await _inviter()
    await _accepting(client, use)
    await _long_stay_rule(prop, nights, percent)

    booked = await _book(client, prop, code, _phone(), **_stay(2, nights))
    assert booked.status_code == 201, booked.text
    answer = booked.json()
    assert (answer["promo_code"], answer["promo_kind"], answer["promo_discount"]) == (None, None, 0)
    assert answer["total_price"] == 20000 * nights - discount
    invited_by, terms, _ = await _saved(answer["id"])
    assert (invited_by, terms) == (inviter, None)

    # New dates of such a booking do not bring the friend's discount back.
    shorter = await client.patch(f"/api/v1/bookings/{answer['id']}", json=_stay(2, 2))
    assert shorter.status_code == 200, shorter.text
    assert (shorter.json()["promo_discount"], shorter.json()["total_price"]) == (0, 40000)


@pytest.mark.integration
async def test_a_hosts_code_with_the_same_letters_wins(flat):  # noqa: F811
    client, prop, use = flat
    code, _, _ = await _inviter()
    await _accepting(client, use)
    made = await client.post("/api/v1/promo-codes", json={"code": code, "discount_fixed": 1000})
    assert made.status_code == 201, made.text

    booked = await _book(client, prop, code, _phone())
    assert booked.status_code == 201, booked.text
    assert (booked.json()["promo_kind"], booked.json()["promo_discount"]) == ("promo", 1000)
    invited_by, _, promo_code_id = await _saved(booked.json()["id"])
    assert (invited_by, str(promo_code_id)) == (None, made.json()["id"])


@pytest.mark.integration
@pytest.mark.parametrize(
    ("status", "expires_at"),
    [("cancelled", None), ("pending", datetime.utcnow() - timedelta(minutes=1))],
)
async def test_a_cancelled_booking_or_a_lapsed_hold_elsewhere_leaves_the_number_new(  # noqa: F811
    flat, status, expires_at  # noqa: F811
):
    client, prop, use = flat
    code, _, _ = await _inviter()
    await _accepting(client, use)
    friend = _phone()
    await _elsewhere(friend, status, expires_at=expires_at)

    booked = await _book(client, prop, code, friend)
    assert (booked.status_code, booked.json()["promo_discount"]) == (201, 6000), booked.text


@pytest.mark.integration
async def test_an_hourly_stay_is_refused_as_hourly_only_for_a_code_that_could_count(flat):  # noqa: F811
    client, prop, use = flat
    code, _, _ = await _inviter()
    await _accepting(client, use)
    room = await _flat_of(prop, "20000", mode="both", price_3h=Decimal("6000"))
    hours = {"check_in": "2030-08-02T15:00:00", "check_out": "2030-08-02T18:00:00", "rental_mode": "hourly"}
    booked_before = _phone()
    await _elsewhere(booked_before)

    new = await _book(client, room, code, _phone(), **hours)
    known = await _book(client, room, code, booked_before, **hours)
    assert (new.status_code, new.json()["detail"]["reason"]) == (422, "hourly")
    assert (known.status_code, known.json()["detail"]["reason"]) == (422, "unknown")


@pytest.mark.integration
async def test_a_price_typed_by_hand_stays_and_the_friend_is_counted(flat):  # noqa: F811
    client, prop, use = flat
    code, inviter, _ = await _inviter()
    await _accepting(client, use)

    booked = await _book(client, prop, code, _phone(), total_price=50000)
    assert booked.status_code == 201, booked.text
    answer = booked.json()
    assert (answer["total_price"], answer["calculated_price"], answer["promo_discount"]) == (50000, 54000, 6000)
    assert (await _saved(answer["id"]))[0] == inviter

    # New dates keep the host's price.
    longer = await client.patch(f"/api/v1/bookings/{answer['id']}", json=_stay(2, 4))
    assert (longer.json()["total_price"], longer.json()["calculated_price"]) == (50000, 72000)


@pytest.mark.integration
async def test_new_dates_reprice_with_the_cap_there_and_back(flat):  # noqa: F811
    client, prop, use = flat
    code, inviter, _ = await _inviter()
    await _accepting(client, use)
    booked = (await _book(client, prop, code, _phone())).json()

    longer = await client.patch(f"/api/v1/bookings/{booked['id']}", json=_stay(2, 9))  # 180 000: 18 000
    assert (longer.json()["promo_discount"], longer.json()["total_price"]) == (10000, 170000)
    back = await client.patch(f"/api/v1/bookings/{booked['id']}", json=_stay(2, 3))
    assert (back.json()["promo_discount"], back.json()["total_price"]) == (6000, 54000)
    # update() never writes who invited.
    assert (await _saved(booked["id"]))[0] == inviter


@pytest.mark.integration
async def test_two_first_bookings_at_once_give_one_discount(flat):  # noqa: F811
    client, prop, use = flat
    code, _, _ = await _inviter()
    await _accepting(client, use)
    other = await _flat_of(prop, "20000")
    friend = _phone()

    answers = await asyncio.gather(*(_book(client, p, code, friend) for p in (prop, other)))
    assert sorted(a.status_code for a in answers) == [201, 422]
    [refused] = [a for a in answers if a.status_code == 422]
    assert refused.json()["detail"]["reason"] == "unknown"


@pytest.mark.integration
async def test_answers_say_the_kind_and_never_who_invited(flat, monkeypatch):  # noqa: F811
    import app.application.booking.booking_feed as feed

    monkeypatch.setattr(feed, "FEED_SETTLE", timedelta(0))
    client, prop, use = flat
    code, inviter, _ = await _inviter()
    await _accepting(client, use)
    friend = _phone()

    price = await client.post(
        "/api/v1/bookings/calculate-price",
        json={"property_id": str(prop), **_stay(2, 3), "promo_code": code, "guest_phone": friend},
    )
    assert (price.json()["promo_kind"], price.json()["promo_discount"], price.json()["total"]) == (
        "friend", 6000, 54000,
    )
    booked = await _book(client, prop, code, friend)
    one = await client.get(f"/api/v1/bookings/{booked.json()['id']}")
    [item] = (await client.get("/api/v1/bookings/feed")).json()["items"]
    assert (one.json()["booking"]["promo_kind"], item["promo_kind"], item["promo_code"]) == ("friend", "friend", code)
    for answer in (booked, one, price):
        assert str(inviter) not in answer.text and "invited" not in answer.text
    assert str(inviter) not in str(item)


@pytest.mark.integration
async def test_the_setting_is_off_until_the_owner_turns_it_on(flat):  # noqa: F811
    client, _, use = flat
    use(Permission.SETTINGS_READ)
    assert (await client.get("/api/v1/settings")).json()["accepts_referrals"] is False
    assert (await client.patch("/api/v1/settings", json={"accepts_referrals": True})).status_code == 403
    await _accepting(client, use)
    assert (await client.get("/api/v1/settings")).json()["accepts_referrals"] is True


# ---------- One refusal for every reason, on every path ----------


def _as_user(company_id: uuid.UUID) -> None:
    from app.domain.auth.permissions import permissions_for_role
    from app.domain.auth.value_objects import UserRole
    from app.main import app
    from app.presentation.api.deps import Principal, get_principal

    user = uuid.uuid4()
    app.dependency_overrides[get_principal] = lambda: Principal(
        company_id=company_id, permissions=permissions_for_role(UserRole.OWNER), kind="user", user_id=user,
        role=UserRole.OWNER, actor_id=user,
    )


@pytest.mark.integration
@pytest.mark.parametrize("path", ["page", "hand", "miniapp", "crm"])
async def test_every_reason_reads_as_no_such_code_byte_for_byte(flat, path):  # noqa: F811
    from tests.test_property_tag_filter import _company_of

    client, prop, use = flat
    code, _, inviter_phone = await _inviter()
    use(*_HOST)
    await client.put("/api/v1/site", json={"slug": f"t-{uuid.uuid4().hex[:8]}", "title": "Munar"})
    public = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    company = await _company_of(prop)
    booked_by_night, booked_by_hour = _phone(), _phone()
    await _elsewhere(booked_by_night)
    await _elsewhere(booked_by_hour, mode="hourly")
    tries = iter(range(100))

    async def attempt(promo: str, phone: str):
        n = next(tries)
        if path == "page":
            use()
            day = PAGE_DAY + timedelta(days=3 * n)
            return await client.post(f"/api/v1/public/stays/{public}/book", json={
                "check_in": day.isoformat(), "check_out": (day + timedelta(days=2)).isoformat(), "guests": 1,
                "name": "Бек", "phone": phone, "promo": promo,
            })
        stay = _stay(1 + 3 * (n % 9), 2)
        if path == "crm":
            use(*_HOST)
            return await client.post(
                "/api/v1/bookings", headers={"Idempotency-Key": uuid.uuid4().hex},
                json={"property_id": str(prop), "guest_name": "Бек", "guest_phone": phone, "promo_code": promo,
                      **stay},
            )
        _as_user(company)
        # The cabinet sends the number as typed; the Mini App in E.164.
        typed = phone if path == "miniapp" else f"{phone[:2]} {phone[2:5]} {phone[5:8]} {phone[8:]}"
        return await client.post("/api/v1/bookings", json={
            "property_id": str(prop), "guest_name": "Бек", "guest_phone": typed, "promo_code": promo,
            "source": "direct", **stay,
        })

    await _accepting(client, use, False)
    not_accepted = await attempt(code, _phone())
    no_such_code = await attempt("NOSUCH7", _phone())
    await _accepting(client, use, True)
    refusals = [
        not_accepted,
        await attempt(code, booked_by_night),
        await attempt(code, booked_by_hour),
        await attempt(code, inviter_phone),
    ]
    assert no_such_code.status_code == 422, no_such_code.text
    assert no_such_code.json()["detail"]["reason"] == "unknown"
    assert [r.content for r in refusals] == [no_such_code.content] * 4
    assert [r.status_code for r in refusals] == [422] * 4

    taken = await attempt(code, _phone())
    assert taken.status_code == 201, taken.text


@pytest.mark.integration
async def test_a_booking_without_a_phone_cannot_be_a_friends(flat):  # noqa: F811
    client, prop, use = flat
    code, _, _ = await _inviter()
    await _accepting(client, use)
    refused = await _book(client, prop, code, None)
    assert (refused.status_code, refused.json()["detail"]["reason"]) == (422, "unknown")


@pytest.mark.integration
async def test_a_crm_retry_with_a_friends_code_gets_its_booking_back(flat):  # noqa: F811
    client, prop, use = flat
    code, _, _ = await _inviter()
    await _accepting(client, use)
    body = {"property_id": str(prop), "guest_name": "Бек", "guest_phone": _phone(), "promo_code": code, **_stay(2, 3)}
    key = {"Idempotency-Key": uuid.uuid4().hex}

    first = await client.post("/api/v1/bookings", json=body, headers=key)
    again = await client.post("/api/v1/bookings", json=body, headers=key)
    assert (first.status_code, again.status_code) == (201, 200), again.text
    assert again.json()["id"] == first.json()["id"]


# ---------- The flat's page ----------


@pytest.mark.integration
async def test_the_page_quotes_a_friends_code_without_a_number_and_the_booking_checks_it(flat):  # noqa: F811
    client, prop, use = flat
    code, _, _ = await _inviter()
    use(*_HOST)
    await client.put("/api/v1/site", json={"slug": f"t-{uuid.uuid4().hex[:8]}", "title": "Munar"})
    public = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    two = {"check_in": PAGE_DAY.isoformat(), "check_out": (PAGE_DAY + timedelta(days=2)).isoformat(), "guests": 1}

    use()
    off = (await client.get(f"/api/v1/public/stays/{public}/quote", params={**two, "promo": code})).json()
    assert (off["promo_refusal"], off["promo_kind"], off["total"]) == ("unknown", None, 40000)
    await _accepting(client, use)
    use()
    quote = (await client.get(f"/api/v1/public/stays/{public}/quote", params={**two, "promo": code})).json()
    assert (quote["promo_code"], quote["promo_kind"], quote["promo_discount"], quote["total"]) == (
        code, "friend", 4000, 36000,
    )

    booked = await client.post(f"/api/v1/public/stays/{public}/book",
                               json={**two, "name": "Бек", "phone": _phone(), "promo": code})
    assert (booked.status_code, booked.json()["total"]) == (201, 36000), booked.text


# ---------- Without the database ----------


def test_terms_stored_before_the_referral_load_as_a_hosts_code():
    old = {"code": "LETO", "discount_percent": "10", "discount_fixed": None, "stay_from": None,
           "stay_until": None, "min_nights": 1}
    terms = PromoTerms.from_dict(old)
    assert (terms.kind, terms.max_discount, terms.calendar_nights) == ("promo", None, False)
    # A host's code is stored exactly as before.
    assert terms.to_dict() == old
    assert PromoTerms.from_dict(friend_terms("T8N4RW6").to_dict()) == friend_terms("T8N4RW6")


def test_old_crm_keys_hash_as_before():
    # No field was added to the booking request: a key 0.13.1 saved, with a code in it, still matches.
    import hashlib
    import json

    from app.presentation.api.v1.bookings import _request_hash
    from app.presentation.schemas.booking import BookingCreate

    body = BookingCreate(property_id=uuid.uuid4(), guest_name="Бек", guest_phone="+77071234567",
                         promo_code="T8N4RW6", check_in=datetime(2030, 8, 2, 14), check_out=datetime(2030, 8, 5, 12))
    dump = body.model_dump(mode="json", exclude={"override_rules", "agent_id", "total_price", "door_code"})
    assert _request_hash(body) == hashlib.sha256(json.dumps(dump, sort_keys=True).encode()).hexdigest()


def test_the_host_reads_an_invitation_not_the_code():
    payload = {"property_name": "Студия", "guest_name": "Бек", "phone": "+77012345678", "total_price": "54000",
               "promo_code": "T8N4RW6", "promo_discount": "6000", "promo_kind": "friend", "source": "site"}
    text = render(NotificationEvent.GUEST_HOLD, payload)
    assert "За ночи при заселении: 54 000 ₸ (по приглашению −6 000 ₸)" in text
    assert "T8N4RW6" not in text
    # A notice queued before 0.14.0 has no kind: a host's code.
    del payload["promo_kind"]
    assert "(промокод T8N4RW6 −6 000 ₸)" in render(NotificationEvent.GUEST_HOLD, payload)
