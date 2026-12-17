"""A guest's rewards for invited friends: 10 % off a booking of their own for every friend who
came, at most two at once and 10 000 off, spent from the guest's cabinet only. The rules are the
0.14.0 plan's section 7; a friend's own discount is in test_referral_friend.py."""

import asyncio
import random
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select, update

from app.application.messaging.notifications import render
from app.domain.messaging.value_objects import NotificationEvent
from app.domain.promo.rewards import REWARD_DAYS, REWARD_LIMIT, RewardBalance, reward_balance, reward_terms
from app.infrastructure.security import create_access_token, create_guest_token
from tests.test_property_facts import flat  # noqa: F401  (a fixture)
from tests.test_referral_friend import _as_user, _db, _inviter, _long_stay_rule, _phone, _read

# The cabinet books from today on, by the night, within 30 nights.
PAGE_DAY = date.today() + timedelta(days=30)
ALMATY_TODAY = (datetime.utcnow() + timedelta(hours=5)).date()


# ---------- Seeding ----------


@dataclass
class Account:
    id: uuid.UUID
    phone: str
    code: str
    headers: dict


@dataclass
class Host:
    company: uuid.UUID
    prop: uuid.UUID
    public: str


async def _account() -> Account:
    code, account_id, phone = await _inviter()
    return Account(account_id, phone, code, {"Authorization": f"Bearer {create_guest_token(account_id, 0)}"})


async def _host(price: str = "20000", *, accepts: bool = True, zone: str = "Asia/Almaty", mode="daily") -> Host:
    """A host with a site, its settings and one flat."""
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.property import PricingConfigModel
    from app.infrastructure.models.settings import CompanySettingsModel
    from app.infrastructure.models.site import CompanySiteModel
    from tests.test_property_tag_filter import _flat

    company = uuid.uuid4()
    room = _flat(company, "Т13")
    room.rental_mode = mode
    await _db(
        CompanyModel(id=company, name=f"Rewards {company.hex[:6]}"),
        CompanySettingsModel(company_id=company, accepts_referrals=accepts, time_zone=zone),
        CompanySiteModel(company_id=company, slug=f"r-{company.hex[:10]}", title="Munar"),
        room,
        PricingConfigModel(property_id=room.id, base_price=Decimal(price), price_3h=Decimal("6000")),
    )
    return Host(company, room.id, room.public_code)


async def _friends(
    account: uuid.UUID,
    check_outs: list[date],
    *,
    price: int = 20000,
    paid: int | None = None,
    status: str = "confirmed",
    expires_at: datetime | None = None,
    zone: str = "Asia/Almaty",
) -> list[uuid.UUID]:
    """Friends' stays the account invited, each on a flat of its own at one host, paid as asked."""
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.booking import BookingModel, BookingPaymentModel, GuestModel
    from app.infrastructure.models.settings import CompanySettingsModel
    from tests.test_property_tag_filter import _flat

    company = uuid.uuid4()
    rows: list = [
        CompanyModel(id=company, name=f"Friends {company.hex[:6]}"),
        CompanySettingsModel(company_id=company, accepts_referrals=True, time_zone=zone),
    ]
    ids = []
    for check_out in check_outs:
        room = _flat(company, "Друг")
        guest = GuestModel(id=uuid.uuid4(), company_id=company, name="Бек", phone=_phone())
        booking = BookingModel(
            id=uuid.uuid4(), company_id=company, property_id=room.id, guest_id=guest.id,
            check_in=datetime.combine(check_out - timedelta(days=2), datetime.min.time()).replace(hour=14),
            check_out=datetime.combine(check_out, datetime.min.time()).replace(hour=12),
            rental_mode="daily", status=status, total_price=price, calculated_price=price, expires_at=expires_at,
            invited_by=account,
        )
        rows += [room, guest, booking]
        money = price if paid is None else paid
        if money:
            rows.append(BookingPaymentModel(booking_id=booking.id, amount=money, status="completed"))
        ids.append(booking.id)
    await _db(*rows)
    return ids


async def _refund(booking: uuid.UUID, amount: int) -> None:
    from app.infrastructure.models.booking import BookingPaymentModel

    await _db(BookingPaymentModel(booking_id=booking, amount=amount, type="refund", status="completed"))


async def _spent_before(account: uuid.UUID, made: datetime, used: int) -> None:
    """A booking made earlier that spent rewards, at a host of its own."""
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.booking import BookingModel, GuestModel
    from tests.test_property_tag_filter import _flat

    company = uuid.uuid4()
    room = _flat(company, "Айда")
    guest = GuestModel(id=uuid.uuid4(), company_id=company, name="Айда", phone=_phone())
    start = datetime(2031, 1, 10, 14)
    await _db(
        CompanyModel(id=company, name=f"Spent {company.hex[:6]}"), room, guest,
        BookingModel(
            company_id=company, property_id=room.id, guest_id=guest.id, check_in=start,
            check_out=start + timedelta(days=1, hours=-2), rental_mode="daily", status="confirmed",
            total_price=10000, calculated_price=10000, promo_discount=1000,
            promo_terms=reward_terms(used).to_dict(), rewards_account_id=account, rewards_used=used, created_at=made,
        ),
    )


def _nights(first: date, nights: int) -> dict:
    return {"check_in": first.isoformat(), "check_out": (first + timedelta(days=nights)).isoformat()}


def _times(first: date, nights: int) -> dict:
    """The same nights as the cabinet's edit form sends them."""
    return {"check_in": f"{first}T14:00:00", "check_out": f"{first + timedelta(days=nights)}T12:00:00"}


async def _book(client, host: Host, account: Account | None, nights: int, *, first: date = PAGE_DAY,
                use_rewards: bool = True, phone: str | None = None, headers: dict | None = None, **fields):
    """A booking from the guest's cabinet: the flat's page with the guest token."""
    body = {**_nights(first, nights), "guests": 1, "name": "Айда",
            "phone": phone or (account.phone if account else _phone()), "use_rewards": use_rewards, **fields}
    if headers is None:
        headers = account.headers if account else {}
    return await client.post(f"/api/v1/public/stays/{host.public}/book", json=body, headers=headers)


async def _made(host: Host):
    """The latest booking at the host's flat, with what the answers never show."""
    from app.infrastructure.models.booking import BookingModel

    return await _read(
        select(
            BookingModel.id, BookingModel.rewards_account_id, BookingModel.rewards_used, BookingModel.promo_discount,
            BookingModel.promo_terms, BookingModel.invited_by, BookingModel.total_price,
        ).where(BookingModel.property_id == host.prop).order_by(BookingModel.created_at.desc()).limit(1)
    )


async def _count(host: Host) -> int:
    from sqlalchemy import func

    from app.infrastructure.models.booking import BookingModel

    return (await _read(select(func.count()).where(BookingModel.property_id == host.prop)))[0]


async def _referral(client, account: Account) -> dict:
    answer = await client.get("/api/v1/guest-app/referral", headers=account.headers)
    assert answer.status_code == 200, answer.text
    return answer.json()


async def _available(client, account: Account) -> int:
    return (await _referral(client, account))["available"]


async def _accepted(client, host: Host, account: Account, nights: int, **fields):
    booked = await _book(client, host, account, nights, **fields)
    assert booked.status_code == 201, booked.text
    return booked, await _made(host)


def _refusal(answer, reason: str) -> None:
    assert answer.status_code == 422, answer.text
    assert answer.json() == {"detail": {"code": "rewards_refused", "reason": reason}}


YESTERDAY = ALMATY_TODAY - timedelta(days=1)


# ---------- The five examples of section 7, through the API on the database ----------


@pytest.mark.integration
async def test_example_1_two_friends_who_came_give_two_rewards(flat):  # noqa: F811
    # Бек: 3 nights at 20 000, 6 000 off; Чингиз: 2 nights at 25 000, 5 000 off. Айда has two rewards.
    client, _, _ = flat
    aida = await _account()
    hosts = [await _host("20000"), await _host("25000")]
    for host, nights, discount in ((hosts[0], 3, 6000), (hosts[1], 2, 5000)):
        _as_user(host.company)
        stay = {"check_in": f"{YESTERDAY - timedelta(days=nights)}T14:00:00", "check_out": f"{YESTERDAY}T12:00:00"}
        booked = await client.post("/api/v1/bookings", json={
            "property_id": str(host.prop), "guest_name": "Бек", "guest_phone": _phone(), "promo_code": aida.code,
            **stay,
        })
        assert (booked.status_code, booked.json()["promo_discount"]) == (201, discount), booked.text
        paid = await client.post(f"/api/v1/bookings/{booked.json()['id']}/payments",
                                 json={"amount": booked.json()["total_price"]})
        assert paid.status_code == 201, paid.text

    assert await _referral(client, aida) == {
        "code": aida.code, "link": _link(aida.code),
        "friends_came": 2, "available": 2, "percent": 20,
        "burns_at": (YESTERDAY + timedelta(days=REWARD_DAYS)).isoformat(), "limit_reached": False,
    }


def _link(code: str) -> str:
    from app.config import settings

    return f"{settings.PUBLIC_APP_URL.rstrip('/')}/?promo={code}"


@pytest.mark.integration
async def test_example_2_one_reward_is_spent_when_two_give_no_more(flat):  # noqa: F811
    # 120 000: one reward gives 12 000, capped at 10 000; two give 10 000 too. One is spent.
    client, _, _ = flat
    aida, host = await _account(), await _host("20000")
    await _friends(aida.id, [YESTERDAY, YESTERDAY])

    quote = await client.get(f"/api/v1/public/stays/{host.public}/quote",
                             params={**_nights(PAGE_DAY, 6), "guests": 1, "rewards": "true"}, headers=aida.headers)
    assert quote.json() == {
        "nights": 6, "total": 110000.0, "extra_guests": 0.0, "discount": 10000.0, "promo_code": None,
        "promo_kind": "reward", "promo_discount": 10000.0, "promo_refusal": None, "promo_min_nights": None,
        "rewards_available": 2, "rewards_used": 1,
    }
    booked, (_, account_id, used, discount, terms, invited_by, total) = await _accepted(client, host, aida, 6)
    assert booked.json()["total"] == 110000
    assert (account_id, used, discount, total, invited_by) == (aida.id, 1, 10000, 110000, None)
    assert terms == {"code": "", "discount_percent": "10", "discount_fixed": None, "stay_from": None,
                     "stay_until": None, "min_nights": 1, "kind": "reward", "max_discount": "10000"}
    assert await _available(client, aida) == 1


@pytest.mark.integration
async def test_example_3_both_rewards_are_spent_on_30_000(flat):  # noqa: F811
    client, _, _ = flat
    aida, host = await _account(), await _host("15000")
    await _friends(aida.id, [YESTERDAY, YESTERDAY])

    booked, (_, account_id, used, discount, terms, _, total) = await _accepted(client, host, aida, 2)
    assert (used, discount, total, terms["discount_percent"]) == (2, 6000, 24000, "20")
    got = await _referral(client, aida)
    assert (got["friends_came"], got["available"], got["percent"], got["burns_at"]) == (2, 0, 0, None)


@pytest.mark.integration
@pytest.mark.parametrize(("nights", "percent", "discount"), [(7, "15", 21000), (5, "10", 10000)])
async def test_example_4_the_long_stay_discount_wins_and_ties_and_the_rewards_stay(  # noqa: F811
    flat, nights, percent, discount  # noqa: F811
):
    # 7 nights, 140 000, 15 % = 21 000 against 10 000; and a tie: 100 000, 10 % = 10 000 against 10 000.
    client, _, _ = flat
    aida, host = await _account(), await _host("20000")
    await _friends(aida.id, [YESTERDAY, YESTERDAY])
    await _long_stay_rule(host.prop, nights, percent)

    quote = (await client.get(f"/api/v1/public/stays/{host.public}/quote",
                              params={**_nights(PAGE_DAY, nights), "guests": 1, "rewards": "true"},
                              headers=aida.headers)).json()
    assert (quote["promo_kind"], quote["rewards_used"], quote["promo_refusal"], quote["discount"]) == (
        None, 0, "long_stay", discount,
    )
    _, (_, account_id, used, promo_discount, terms, _, total) = await _accepted(client, host, aida, nights)
    assert (account_id, used, promo_discount, terms, total) == (None, 0, 0, None, 20000 * nights - discount)
    assert await _available(client, aida) == 2


@pytest.mark.integration
async def test_example_5_twelve_friends_in_march_give_ten(flat):  # noqa: F811
    client, _, _ = flat
    aida = await _account()
    march = date(ALMATY_TODAY.year if ALMATY_TODAY.month > 3 else ALMATY_TODAY.year - 1, 3, 20)
    await _friends(aida.id, [march] * 12)

    got = await _referral(client, aida)
    assert (got["friends_came"], got["available"], got["percent"], got["limit_reached"]) == (12, 10, 20, True)
    assert got["burns_at"] == (march + timedelta(days=REWARD_DAYS)).isoformat()


# ---------- When a friend's stay counts ----------


@pytest.mark.integration
@pytest.mark.parametrize(
    ("status", "price", "paid", "expires_at"),
    [
        ("cancelled", 20000, 20000, None),
        # A paid hold is not a stay yet.
        ("pending", 20000, 20000, datetime.utcnow() + timedelta(minutes=20)),
        ("confirmed", 20000, 19999, None),  # a partial payment
        ("confirmed", 0, 0, None),  # a price of zero
    ],
)
async def test_a_stay_that_does_not_count_brings_nothing(flat, status, price, paid, expires_at):  # noqa: F811
    client, _, _ = flat
    aida = await _account()
    await _friends(aida.id, [YESTERDAY], status=status, price=price, paid=paid, expires_at=expires_at)
    got = await _referral(client, aida)
    assert (got["friends_came"], got["available"]) == (0, 0)


@pytest.mark.integration
async def test_a_price_typed_by_hand_or_a_long_stay_the_friend_won_still_counts(flat):  # noqa: F811
    client, _, _ = flat
    aida, host = await _account(), await _host("20000")
    await _long_stay_rule(host.prop, 7, "15")
    _as_user(host.company)
    made = []
    for nights, fields in ((3, {"total_price": 50000}), (7, {})):
        end = YESTERDAY - timedelta(days=10 * len(made))
        booked = await client.post("/api/v1/bookings", json={
            "property_id": str(host.prop), "guest_name": "Бек", "guest_phone": _phone(), "promo_code": aida.code,
            "check_in": f"{end - timedelta(days=nights)}T14:00:00", "check_out": f"{end}T12:00:00", **fields,
        })
        assert booked.status_code == 201, booked.text
        made.append(booked.json())
        await client.post(f"/api/v1/bookings/{booked.json()['id']}/payments",
                          json={"amount": booked.json()["total_price"]})
    # The host's own price; the long-stay discount won (the code was not kept).
    assert (made[0]["total_price"], made[1]["promo_kind"]) == (50000, None)
    assert (await _referral(client, aida))["available"] == 2


@pytest.mark.integration
async def test_a_refund_after_the_reward_came_takes_it_away(flat):  # noqa: F811
    client, _, _ = flat
    aida = await _account()
    [stay] = await _friends(aida.id, [YESTERDAY])
    assert await _available(client, aida) == 1
    await _refund(stay, 1)
    got = await _referral(client, aida)
    assert (got["friends_came"], got["available"], got["burns_at"]) == (0, 0, None)


@pytest.mark.integration
async def test_a_refund_after_the_reward_was_spent_keeps_the_discount_and_leaves_no_debt(  # noqa: F811
    flat, monkeypatch  # noqa: F811
):
    client, _, _ = flat
    aida, host = await _account(), await _host("20000")
    [stay] = await _friends(aida.id, [YESTERDAY - timedelta(days=5)])
    _, (booking_id, _, used, discount, *_) = await _accepted(client, host, aida, 6)
    assert (used, discount) == (1, 10000)

    _as_user(host.company)
    confirmed = await client.post(f"/api/v1/bookings/{booking_id}/status", json={"status": "confirmed"})
    assert confirmed.status_code == 200, confirmed.text

    await _refund(stay, 20000)
    assert await _available(client, aida) == 0
    assert (await _made(host))[3] == 10000
    # A friend who leaves after it is a reward of its own: the spend found none to take, it owes none.
    import app.application.promo.rewards as rewards

    monkeypatch.setattr(rewards, "_clock", lambda: datetime.utcnow() + timedelta(days=2))
    await _friends(aida.id, [ALMATY_TODAY + timedelta(days=1)])
    assert await _available(client, aida) == 1


# ---------- Spending ----------


@pytest.mark.integration
async def test_a_cancelled_booking_gives_its_rewards_back(flat):  # noqa: F811
    client, _, _ = flat
    aida, host = await _account(), await _host("15000")
    await _friends(aida.id, [YESTERDAY, YESTERDAY])
    _, (booking_id, *_) = await _accepted(client, host, aida, 2)
    assert await _available(client, aida) == 0

    _as_user(host.company)
    cancelled = await client.post(f"/api/v1/bookings/{booking_id}/status", json={"status": "cancelled"})
    assert cancelled.status_code == 200, cancelled.text
    assert await _available(client, aida) == 2


@pytest.mark.integration
async def test_an_expired_hold_gives_its_reward_back_before_the_sweep(flat):  # noqa: F811
    from app.infrastructure.models.booking import BookingModel

    client, _, _ = flat
    aida, host, other = await _account(), await _host("20000"), await _host("20000")
    await _friends(aida.id, [YESTERDAY])
    _, (booking_id, *_) = await _accepted(client, host, aida, 6)
    assert await _available(client, aida) == 0

    await _db_run(update(BookingModel).where(BookingModel.id == booking_id)
                  .values(expires_at=datetime.utcnow() - timedelta(minutes=1)))
    assert (await _read(select(BookingModel.status).where(BookingModel.id == booking_id)))[0] == "pending"
    assert await _available(client, aida) == 1
    _, (_, _, used, *_) = await _accepted(client, other, aida, 6)
    assert used == 1


async def _db_run(stmt) -> None:
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.config import settings

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine)() as session:
            await session.execute(stmt)
            await session.commit()
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.parametrize(("rewards", "outcomes"), [(1, ["none_left", 1]), (2, [1, 1])])
async def test_two_bookings_at_once_spend_one_reward_once(flat, rewards, outcomes):  # noqa: F811
    # Two hosts, so the one-hold-per-number rule of a host's site does not decide it: the lock does.
    client, _, _ = flat
    aida, hosts = await _account(), [await _host("20000"), await _host("20000")]
    await _friends(aida.id, [YESTERDAY] * rewards)

    answers = await asyncio.gather(*(_book(client, h, aida, 6) for h in hosts))
    got = []
    for answer, host in zip(answers, hosts):
        if answer.status_code == 201:
            got.append((await _made(host))[2])
        else:
            assert answer.json()["detail"] == {"code": "rewards_refused", "reason": "none_left"}, answer.text
            got.append("none_left")
    assert sorted(got, key=str) == sorted(outcomes, key=str)
    assert await _available(client, aida) == 0


@pytest.mark.integration
async def test_new_dates_there_and_back_with_the_reward_spent_elsewhere_between(flat):  # noqa: F811
    client, _, _ = flat
    aida, first, second = await _account(), await _host("20000"), await _host("20000")
    await _friends(aida.id, [YESTERDAY])
    await _long_stay_rule(first.prop, 10, "15")
    _, (booking_id, _, used, discount, *_) = await _accepted(client, first, aida, 6)
    assert (used, discount) == (1, 10000)

    _as_user(first.company)
    longer = await client.patch(f"/api/v1/bookings/{booking_id}", json=_times(PAGE_DAY, 10))
    assert longer.status_code == 200, longer.text
    # 200 000: the long stay's 30 000 beats the reward's 10 000, which is free again.
    assert (longer.json()["promo_discount"], longer.json()["total_price"], longer.json()["promo_kind"]) == (
        0, 170000, "reward",
    )
    assert longer.json()["promo_code"] is None
    assert await _available(client, aida) == 1

    _, (_, _, used_elsewhere, discount_elsewhere, *_) = await _accepted(client, second, aida, 6)
    assert (used_elsewhere, discount_elsewhere) == (1, 10000)
    assert await _available(client, aida) == 0

    _as_user(first.company)
    back = await client.patch(f"/api/v1/bookings/{booking_id}", json=_times(PAGE_DAY, 6))
    assert (back.json()["promo_discount"], back.json()["total_price"]) == (10000, 110000)
    # Never below zero, and both discounts already given stay.
    assert await _available(client, aida) == 0
    assert (await _made(second))[3] == 10000


@pytest.mark.integration
async def test_rewards_and_a_promo_code_together_are_refused(flat):  # noqa: F811
    client, _, _ = flat
    aida, host = await _account(), await _host("20000")
    await _friends(aida.id, [YESTERDAY])
    _as_user(host.company)
    assert (await client.post("/api/v1/promo-codes", json={"code": "LETO", "discount_fixed": 1000})).status_code == 201

    booked = await _book(client, host, aida, 2, promo="LETO")
    quote = await client.get(f"/api/v1/public/stays/{host.public}/quote",
                             params={**_nights(PAGE_DAY, 2), "guests": 1, "rewards": "true", "promo": "LETO"},
                             headers=aida.headers)
    for answer in (booked, quote):
        assert answer.status_code == 422, answer.text
        assert answer.json() == {"detail": {"code": "rewards_with_promo"}}
    assert await _available(client, aida) == 1


@pytest.mark.integration
async def test_each_refusal_books_nothing(flat):  # noqa: F811
    client, _, _ = flat
    aida, nobody, host, closed = await _account(), await _account(), await _host(), await _host(accepts=False)
    await _friends(aida.id, [YESTERDAY])
    hours = await _host(mode="hourly")
    staff = {"Authorization": f"Bearer {create_access_token(aida.id, host.company, 'owner')}"}

    _refusal(await _book(client, host, aida, 2, headers={}), "sign_in")
    # A host's token, even one whose subject is the account's id.
    _refusal(await _book(client, host, aida, 2, headers=staff), "sign_in")
    _refusal(await _book(client, host, aida, 2, phone=_phone()), "other_number")
    _refusal(await _book(client, closed, aida, 2), "not_accepted")
    _refusal(await _book(client, host, nobody, 2), "none_left")
    by_hour = await _book(client, hours, aida, 2)
    assert by_hour.status_code == 422 and "by the hour" in by_hour.json()["detail"], by_hour.text
    assert [await _count(place) for place in (host, closed, hours)] == [0, 0, 0]
    assert await _available(client, aida) == 1


@pytest.mark.integration
async def test_the_same_number_typed_another_way_is_the_accounts_own(flat):  # noqa: F811
    client, _, _ = flat
    aida, host = await _account(), await _host()
    await _friends(aida.id, [YESTERDAY])
    typed = f"8 {aida.phone[2:5]} {aida.phone[5:8]} {aida.phone[8:]}"
    _, (_, _, used, *_) = await _accepted(client, host, aida, 6, phone=typed)
    assert used == 1


@pytest.mark.integration
async def test_the_hand_made_and_the_crm_booking_cannot_spend(flat):  # noqa: F811
    client, _, _ = flat
    aida, host = await _account(), await _host()
    await _friends(aida.id, [YESTERDAY])
    _as_user(host.company)
    for headers, first in (({}, 2), ({"Idempotency-Key": uuid.uuid4().hex}, 6)):
        booked = await client.post("/api/v1/bookings", headers=headers, json={
            "property_id": str(host.prop), "guest_name": "Айда", "guest_phone": aida.phone, "use_rewards": True,
            "rewards_account_id": str(aida.id), "rewards_used": 2,
            "check_in": f"{PAGE_DAY + timedelta(days=first)}T14:00:00",
            "check_out": f"{PAGE_DAY + timedelta(days=first + 3)}T12:00:00",
        })
        assert booked.status_code == 201, booked.text
        assert (booked.json()["promo_kind"], booked.json()["promo_discount"], booked.json()["total_price"]) == (
            None, 0, 60000,
        )
        made = await _made(host)
        assert (made[1], made[2]) == (None, 0)
    assert await _available(client, aida) == 1


@pytest.mark.integration
async def test_a_friends_own_discount_is_as_before(flat):  # noqa: F811
    # The friend books from the cabinet with Айда's code and no rewards: PR 12's 10 %, Айда invited.
    client, _, _ = flat
    aida, friend, host = await _account(), await _account(), await _host()
    booked, (_, account_id, used, discount, terms, invited_by, total) = await _accepted(
        client, host, friend, 3, use_rewards=False, promo=aida.code,
    )
    assert (account_id, used, discount, terms["kind"], invited_by, total) == (None, 0, 6000, "friend", aida.id, 54000)


# ---------- How long a reward lives, and the limit ----------


@pytest.mark.integration
@pytest.mark.parametrize(
    ("utc", "checked_out", "available"),
    [
        # 23:59:59 in Almaty: still day 365 of a stay that left a year before, a stay that left
        # today does not count yet.
        (datetime(2027, 6, 1, 18, 59, 59), date(2026, 6, 1), 1),
        (datetime(2027, 6, 1, 18, 59, 59), date(2027, 6, 1), 0),
        # 00:00 in Almaty, still 1 June by UTC: day 366, and the stay of 1 June counts.
        (datetime(2027, 6, 1, 19, 0), date(2026, 6, 1), 0),
        (datetime(2027, 6, 1, 19, 0), date(2027, 6, 1), 1),
        (datetime(2027, 6, 1, 19, 0), date(2026, 6, 2), 1),
    ],
)
async def test_day_365_and_366_by_the_hosts_date_on_both_sides_of_midnight(  # noqa: F811
    flat, monkeypatch, utc, checked_out, available  # noqa: F811
):
    import app.application.promo.rewards as rewards

    monkeypatch.setattr(rewards, "_clock", lambda: utc)
    client, _, _ = flat
    aida, host = await _account(), await _host()
    await _friends(aida.id, [checked_out])

    quote = (await client.get(f"/api/v1/public/stays/{host.public}/quote",
                              params={**_nights(PAGE_DAY, 2), "guests": 1}, headers=aida.headers)).json()
    assert (quote["rewards_available"], await _available(client, aida)) == (available, available)


@pytest.mark.integration
async def test_the_eleventh_friend_brings_nothing_then_or_later(flat):  # noqa: F811
    client, _, _ = flat
    aida = await _account()
    first = ALMATY_TODAY - timedelta(days=370)
    # The ten burnt out; the eleventh's own year (day 365 today) would still be running.
    await _friends(aida.id, [first] * 10 + [ALMATY_TODAY - timedelta(days=365)])
    got = await _referral(client, aida)
    assert (got["friends_came"], got["available"], got["limit_reached"]) == (11, 0, False)


@pytest.mark.integration
async def test_ten_friends_in_each_of_two_years_give_twenty(flat):  # noqa: F811
    client, _, _ = flat
    aida, host = await _account(), await _host("15000")
    await _friends(aida.id, [ALMATY_TODAY - timedelta(days=400)] * 10 + [YESTERDAY] * 10)
    got = await _referral(client, aida)
    assert (got["friends_came"], got["available"], got["limit_reached"]) == (20, 10, True)
    _, (_, _, used, *_) = await _accepted(client, host, aida, 2)
    assert used == 2
    assert await _available(client, aida) == 8


@pytest.mark.integration
async def test_an_earlier_spend_took_the_oldest_reward(flat):  # noqa: F811
    client, _, _ = flat
    aida = await _account()
    old, new = ALMATY_TODAY - timedelta(days=300), ALMATY_TODAY - timedelta(days=30)
    await _friends(aida.id, [old, new])
    await _spent_before(aida.id, datetime.combine(ALMATY_TODAY - timedelta(days=10), datetime.min.time()), 1)
    got = await _referral(client, aida)
    assert (got["available"], got["burns_at"]) == (1, (new + timedelta(days=REWARD_DAYS)).isoformat())


# ---------- What the pages read ----------


@pytest.mark.integration
async def test_the_quote_without_a_token_is_as_before_and_with_one_tells_the_rewards(flat):  # noqa: F811
    client, _, _ = flat
    aida, host, closed = await _account(), await _host(), await _host(accepts=False)
    await _friends(aida.id, [YESTERDAY])
    two = {**_nights(PAGE_DAY, 2), "guests": 1}
    before = {"nights": 2, "total": 40000.0, "extra_guests": 0.0, "discount": 0.0, "promo_code": None,
              "promo_kind": None, "promo_discount": 0.0, "promo_refusal": None, "promo_min_nights": None}
    staff = {"Authorization": f"Bearer {create_access_token(aida.id, host.company, 'owner')}"}

    url = f"/api/v1/public/stays/{host.public}/quote"
    for headers in ({}, staff, {"Authorization": "Bearer made-up"}):
        assert (await client.get(url, params={**two, "rewards": "true"}, headers=headers)).json() == before
    signed = (await client.get(url, params=two, headers=aida.headers)).json()
    assert signed == {**before, "rewards_available": 1, "rewards_used": 0}
    used = (await client.get(url, params={**two, "rewards": "true"}, headers=aida.headers)).json()
    assert used == {**before, "total": 36000.0, "discount": 4000.0, "promo_kind": "reward",
                    "promo_discount": 4000.0, "rewards_available": 1, "rewards_used": 1}
    elsewhere = await client.get(f"/api/v1/public/stays/{closed.public}/quote", params={**two, "rewards": "true"},
                                 headers=aida.headers)
    assert elsewhere.json() == {**before, "rewards_available": None, "rewards_used": 0}


@pytest.mark.integration
async def test_the_referral_answer_says_nothing_of_the_friends(flat):  # noqa: F811
    client, _, _ = flat
    aida, nobody = await _account(), await _account()
    [stay] = await _friends(aida.id, [YESTERDAY])

    answer = await client.get("/api/v1/guest-app/referral", headers=aida.headers)
    assert set(answer.json()) == {
        "code", "link", "friends_came", "available", "percent", "burns_at", "limit_reached",
    }
    assert str(stay) not in answer.text and "+7" not in answer.text and "Бек" not in answer.text
    assert await _referral(client, nobody) == {
        "code": nobody.code, "link": _link(nobody.code), "friends_came": 0, "available": 0, "percent": 0,
        "burns_at": None, "limit_reached": False,
    }
    assert (await client.get("/api/v1/guest-app/referral")).status_code == 401


@pytest.mark.integration
async def test_the_referral_answer_makes_three_queries(flat):  # noqa: F811
    from sqlalchemy import event
    from sqlalchemy.engine import Engine

    client, _, _ = flat
    aida = await _account()
    await _friends(aida.id, [YESTERDAY])
    statements: list[str] = []

    def count(conn, cursor, statement, *args):
        statements.append(statement)

    # The account by its token, the friends' stays, the spends.
    event.listen(Engine, "before_cursor_execute", count)
    try:
        await _referral(client, aida)
    finally:
        event.remove(Engine, "before_cursor_execute", count)
    assert len(statements) == 3, statements


# ---------- Without the database ----------


def test_the_host_reads_a_discount_for_friends():
    payload = {"property_name": "Студия", "guest_name": "Айда", "phone": "+77012345678", "total_price": "79200",
               "promo_code": None, "promo_discount": "8800", "promo_kind": "reward", "source": "site"}
    text = render(NotificationEvent.GUEST_HOLD, payload)
    assert "За ночи при заселении: 79 200 ₸ (скидка за приглашённых друзей −8 800 ₸)" in text


D = date(2027, 3, 1)


def _days(*offsets: int) -> list[date]:
    return [D + timedelta(days=o) for o in offsets]


@pytest.mark.parametrize(
    ("earned", "spent", "today", "expected"),
    [
        ([], [], D, RewardBalance(0, None, False)),
        # From the day after the check-out through day 365.
        (_days(0), [], D, RewardBalance(0, None, False)),
        (_days(0), [], D + timedelta(days=1), RewardBalance(1, D + timedelta(days=365), False)),
        (_days(0), [], D + timedelta(days=365), RewardBalance(1, D + timedelta(days=365), False)),
        (_days(0), [], D + timedelta(days=366), RewardBalance(0, None, False)),
        # A spend takes the oldest alive on its own date.
        (_days(0, 100), [(D + timedelta(days=200), 1)], D + timedelta(days=201),
         RewardBalance(1, D + timedelta(days=465), False)),
        # Before the reward came, a spend takes nothing of it.
        (_days(100), [(D + timedelta(days=50), 1)], D + timedelta(days=201),
         RewardBalance(1, D + timedelta(days=465), False)),
        # A spend that finds fewer than it used leaves no debt.
        (_days(0), [(D + timedelta(days=5), 2), (D + timedelta(days=6), 2)], D + timedelta(days=7),
         RewardBalance(0, None, False)),
        (_days(0, 10), [(D + timedelta(days=5), 2)], D + timedelta(days=11),
         RewardBalance(1, D + timedelta(days=375), False)),
        # Twelve on one day: ten.
        (_days(*[0] * 12), [], D + timedelta(days=1), RewardBalance(10, D + timedelta(days=365), True)),
        # The eleventh on day 365 after the ten is in their window, on day 366 it is not.
        (_days(*[0] * 10, 365), [], D + timedelta(days=366), RewardBalance(0, None, False)),
        (_days(*[0] * 10, 366), [], D + timedelta(days=367), RewardBalance(1, D + timedelta(days=731), False)),
        # Nothing later either: when the ten are gone, the eleventh stays given none.
        (_days(*[0] * 10, 200), [], D + timedelta(days=400), RewardBalance(0, None, False)),
    ],
)
def test_reward_balance(earned, spent, today, expected):
    assert reward_balance(earned, spent, today) == expected


def _slow_balance(earned: list[date], spent: list[tuple[date, int]], today: date) -> RewardBalance:
    """Day by day: each morning the rewards whose year is over go; then the day's spends take the
    oldest; at the day's end the friends who left that day are given a reward, ten a year at most."""
    days = [*earned, *(d for d, _ in spent), today]
    wallet: list[date] = []
    given: list[date] = []
    day = min(days)
    while day <= today:
        wallet = [d for d in wallet if day <= d + timedelta(days=365)]
        for made, used in spent:
            if made == day:
                del wallet[:used]
        for check_out in earned:
            if check_out == day and len([g for g in given if (day - g).days <= 365]) < 10:
                given.append(check_out)
                wallet.append(check_out)
        if day == today:
            alive = [d for d in wallet if d < today]
            return RewardBalance(
                len(alive), alive[0] + timedelta(days=365) if alive else None,
                len([g for g in given if (today - g).days <= 365]) >= 10,
            )
        day += timedelta(days=1)
    raise AssertionError("today is the last day")


def test_reward_balance_matches_a_day_by_day_model():
    rng = random.Random(14)
    for _ in range(300):
        start = date(2026, 1, 1)
        earned = [start + timedelta(days=rng.randrange(900)) for _ in range(rng.randrange(25))]
        spent = [(start + timedelta(days=rng.randrange(900)), rng.choice((1, 2))) for _ in range(rng.randrange(8))]
        today = start + timedelta(days=rng.randrange(900, 1000))
        assert reward_balance(earned, spent, today) == _slow_balance(earned, spent, today), (earned, spent, today)


def test_the_limit_constants_are_the_plans():
    assert (REWARD_DAYS, REWARD_LIMIT) == (365, 10)
