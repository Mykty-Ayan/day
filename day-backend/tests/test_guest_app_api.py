"""The guests' app against the database: signing in by the guests' bot, the guest's details,
and their stays at every host. The list crosses companies: whose stay it is is the whole test."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.application.guest_app.service import GuestAppService
from app.config import settings
from app.infrastructure.database import get_session
from app.infrastructure.models.auth import CompanyModel
from app.infrastructure.models.booking import BookingModel, BookingPaymentModel, GuestModel
from app.infrastructure.models.guest_app import GuestAccountModel
from app.infrastructure.models.property import PropertyModel, PropertyPhotoModel
from app.infrastructure.models.settings import CompanySettingsModel
from app.infrastructure.models.site import CompanySiteModel
from app.infrastructure.repositories.guest_app import SqlGuestAccountRepository
from app.main import app
from tests.test_guest_app_service import contact_update
from tests.test_telegram_miniapp import _init_data

pytestmark = pytest.mark.integration

GUEST_BOT = "777:guest-bot-token"
ITEM_KEYS = {
    "code", "title", "complex_name", "photo_url", "check_in", "check_out", "rental_mode", "nights", "hours",
    "state", "pay_until", "total_price", "left_to_pay", "host", "host_slug",
}
# Written into every row the list reads from; none of it may come out.
SECRETS = (
    "Секретная", "WIFI-SECRET", "PASS-SECRET", "DOOR-4321", "NOTE-SECRET", "Айгерим", "internal-T1", "GUEST-PHOTO",
)


def _phone() -> str:
    return f"+7{uuid.uuid4().int % 10**10:010d}"


def _tg() -> int:
    return uuid.uuid4().int % 10**12


@pytest.fixture
async def maker():
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest.fixture
async def api(maker, monkeypatch):
    monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", GUEST_BOT)

    async def _session():
        async with maker() as session:
            yield session

    app.dependency_overrides[get_session] = _session
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client
    finally:
        app.dependency_overrides.pop(get_session, None)


def _local_now(zone: str = "Asia/Almaty") -> datetime:
    return datetime.now(timezone.utc).astimezone(ZoneInfo(zone)).replace(tzinfo=None, microsecond=0)


class World:
    """Hosts, flats, guests and stays, written once and committed: the API reads with its own sessions."""

    def __init__(self, session) -> None:
        self.s = session

    async def host(self, *, site: bool = True, zone: str | None = None, name: str = "ТОО Хозяин") -> PropertyModel:
        company = CompanyModel(id=uuid.uuid4(), name=name)
        self.s.add(company)
        await self.s.flush()
        if site:
            slug = f"h{uuid.uuid4().hex[:10]}"
            self.s.add(CompanySiteModel(company_id=company.id, slug=slug, title=f"Сайт {slug}"))
        if zone:
            self.s.add(CompanySettingsModel(id=uuid.uuid4(), company_id=company.id, time_zone=zone))
        flat = PropertyModel(
            id=uuid.uuid4(), company_id=company.id, name="Студия у парка", internal_name="internal-T1",
            type="apartment", status="active", rental_mode="daily", complex_name="Нурлы Тау",
            address_full="ул. Секретная 1", apartment_number="77", entrance="2", wifi_name="WIFI-SECRET",
            wifi_password="PASS-SECRET", check_in_instructions="DOOR-4321",
        )
        self.s.add(flat)
        await self.s.flush()
        self.s.add_all(
            [
                PropertyPhotoModel(property_id=flat.id, url="https://cdn/second.jpg", sort_order=0),
                PropertyPhotoModel(property_id=flat.id, url="https://cdn/cover.jpg", sort_order=5, is_cover=True),
                PropertyPhotoModel(
                    property_id=flat.id, url="https://cdn/GUEST-PHOTO.jpg", sort_order=-1, is_cover=True,
                    audience="guest",
                ),
            ]
        )
        return flat

    async def stay(
        self, flat: PropertyModel, phone: str, *, start: datetime, hours: int = 48, status: str = "confirmed",
        expires_at: datetime | None = None, total: str = "40000", rental_mode: str = "daily",
        guest_company=None,
    ) -> BookingModel:
        guest = GuestModel(
            id=uuid.uuid4(), company_id=guest_company or flat.company_id, name="Айгерим", phone=phone,
            notes="NOTE-SECRET",
        )
        self.s.add(guest)
        await self.s.flush()
        booking = BookingModel(
            id=uuid.uuid4(), company_id=flat.company_id, property_id=flat.id, guest_id=guest.id,
            check_in=start, check_out=start + timedelta(hours=hours), status=status, expires_at=expires_at,
            total_price=Decimal(total), rental_mode=rental_mode, notes="NOTE-SECRET", overbooking=True,
        )
        self.s.add(booking)
        await self.s.flush()
        return booking

    async def pay(self, booking: BookingModel, amount: str, kind: str = "payment", status: str = "completed"):
        self.s.add(BookingPaymentModel(booking_id=booking.id, amount=Decimal(amount), type=kind, status=status))

    async def account(self, phone: str, tg: int | None = None, **kw) -> GuestAccountModel:
        account = GuestAccountModel(
            id=uuid.uuid4(), phone=phone, telegram_id=tg if tg is not None else _tg(),
            referral_code=uuid.uuid4().hex[:7].upper(), **kw,
        )
        self.s.add(account)
        await self.s.flush()
        return account


async def _open(api, tg: int):
    return await api.post("/api/v1/guest-app/session", json={"init_data": _init_data(user_id=tg, token=GUEST_BOT)})


async def _sign_in(api, tg: int) -> str:
    response = await _open(api, tg)
    assert response.status_code == 200, response.text
    return response.json()["token"]


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def _stays(api, token: str) -> dict:
    response = await api.get("/api/v1/guest-app/bookings", headers=_bearer(token))
    assert response.status_code == 200, response.text
    return response.json()


def _codes(lists: dict, name: str) -> list[str]:
    return [item["code"] for item in lists[name]]


class TestSignIn:
    async def test_a_known_telegram_gets_a_token_and_its_details(self, api, maker):
        tg, phone = _tg(), _phone()
        async with maker() as s:
            account = await World(s).account(phone, tg, name="Aida", language="kz", wants_news=True)
            await s.commit()

        response = await _open(api, tg)
        assert response.status_code == 200
        body = response.json()
        assert body["me"] == {"name": "Aida", "phone": phone, "language": "kz", "wants_news": True}
        me = await api.get("/api/v1/guest-app/me", headers=_bearer(body["token"]))
        assert me.json() == body["me"]
        async with maker() as s:
            assert (await s.get(GuestAccountModel, account.id)).last_seen_at is not None

    async def test_a_telegram_without_a_number_is_asked_for_it(self, api):
        response = await _open(api, _tg())
        assert (response.status_code, response.json()) == (404, {"detail": {"code": "no_phone"}})

    async def test_after_the_number_moves_to_another_telegram_the_old_token_is_refused(self, api, maker):
        tg, phone = _tg(), _phone()
        async with maker() as s:
            await World(s).account(phone, tg)
            await s.commit()
        old = await _sign_in(api, tg)
        assert (await api.get("/api/v1/guest-app/me", headers=_bearer(old))).status_code == 200

        new_tg = _tg()
        async with maker() as s:
            bot = GuestAppService(SqlGuestAccountRepository(s), app_url="https://x/me")
            await bot.handle_update(contact_update(new_tg, phone))
            await s.commit()

        assert (await api.get("/api/v1/guest-app/me", headers=_bearer(old))).status_code == 401
        assert (await api.get("/api/v1/guest-app/bookings", headers=_bearer(old))).status_code == 401
        new = await _sign_in(api, new_tg)
        assert (await api.get("/api/v1/guest-app/me", headers=_bearer(new))).json()["phone"] == phone


class TestMe:
    async def test_name_language_and_news_change_and_the_phone_does_not(self, api, maker):
        tg, phone = _tg(), _phone()
        async with maker() as s:
            await World(s).account(phone, tg, name="Aida")
            await s.commit()
        token = await _sign_in(api, tg)

        response = await api.patch(
            "/api/v1/guest-app/me",
            headers=_bearer(token),
            json={"name": "  Айда  ", "language": "en", "wants_news": False, "phone": "+77000000000"},
        )
        assert response.status_code == 200
        assert response.json() == {"name": "Айда", "phone": phone, "language": "en", "wants_news": False}
        assert (await api.get("/api/v1/guest-app/me", headers=_bearer(token))).json()["name"] == "Айда"

    @pytest.mark.parametrize("body", [{"name": "   "}, {"name": "x" * 256}, {"language": "de"}])
    async def test_a_wrong_value_is_refused(self, api, maker, body):
        tg = _tg()
        async with maker() as s:
            await World(s).account(_phone(), tg)
            await s.commit()
        token = await _sign_in(api, tg)
        assert (await api.patch("/api/v1/guest-app/me", headers=_bearer(token), json=body)).status_code == 422


class TestWhoseStays:
    async def test_two_hosts_two_guests_and_numbers_that_only_look_alike(self, api, maker):
        aida_tg, aida, bek = _tg(), _phone(), _phone()
        start = _local_now() + timedelta(days=10)
        async with maker() as s:
            w = World(s)
            first, second = await w.host(), await w.host(site=False, name="ИП Второй хозяин")
            mine_1 = await w.stay(first, aida, start=start)
            mine_2 = await w.stay(second, aida, start=start + timedelta(days=5))
            await w.stay(first, bek, start=start)
            await w.stay(second, bek, start=start)
            # Numbers that only look like Aida's: ten digits, without the plus, with 8, another country.
            for look_alike in (aida[2:], aida[1:], "8" + aida[2:], "+380" + aida[2:], aida + "0"):
                await w.stay(first, look_alike, start=start)
            # Her number, but on a guest row of another company: not this booking's guest.
            await w.stay(second, aida, start=start, guest_company=first.company_id)
            await w.account(aida, aida_tg)
            await s.commit()

        lists = await _stays(api, await _sign_in(api, aida_tg))
        assert _codes(lists, "upcoming") == [mine_1.guest_code, mine_2.guest_code]
        assert lists["current"] == [] and lists["past"] == []
        by_code = {item["code"]: item for item in lists["upcoming"]}
        assert by_code[mine_2.guest_code]["host"] == "ИП Второй хозяин"
        assert by_code[mine_2.guest_code]["host_slug"] is None
        assert by_code[mine_1.guest_code]["host"].startswith("Сайт ")

    async def test_cancelled_and_run_out_holds_are_left_out_and_a_live_hold_waits(self, api, maker):
        tg, phone = _tg(), _phone()
        start = _local_now() + timedelta(days=3)
        utc = datetime.utcnow()
        async with maker() as s:
            w = World(s)
            flat = await w.host()
            await w.stay(flat, phone, start=start, status="cancelled")
            # Ran out a minute ago; the sweep has not cancelled it yet.
            await w.stay(flat, phone, start=start, status="pending", expires_at=utc - timedelta(minutes=1))
            live = await w.stay(flat, phone, start=start, status="pending", expires_at=utc + timedelta(minutes=20))
            await w.account(phone, tg)
            await s.commit()

        lists = await _stays(api, await _sign_in(api, tg))
        (item,) = lists["upcoming"]
        assert item["code"] == live.guest_code and item["state"] == "waiting_deposit"
        expected = (utc + timedelta(minutes=20)).replace(tzinfo=timezone.utc).astimezone(ZoneInfo("Asia/Almaty"))
        assert abs(datetime.fromisoformat(item["pay_until"]) - expected.replace(tzinfo=None)) < timedelta(seconds=1)

    async def test_money_a_refund_lowers_what_is_paid(self, api, maker):
        tg, phone = _tg(), _phone()
        start = _local_now() + timedelta(days=3)
        async with maker() as s:
            w = World(s)
            flat = await w.host()
            paid = await w.stay(flat, phone, start=start)
            refunded = await w.stay(flat, phone, start=start + timedelta(days=5))
            await w.pay(paid, "40000")
            await w.pay(refunded, "40000")
            await w.pay(refunded, "15000", kind="refund")
            await w.pay(refunded, "15000", status="pending")  # promised, not received
            await w.account(phone, tg)
            await s.commit()

        by_code = {i["code"]: i for i in (await _stays(api, await _sign_in(api, tg)))["upcoming"]}
        assert (by_code[paid.guest_code]["state"], by_code[paid.guest_code]["left_to_pay"]) == ("paid", 0)
        assert (by_code[refunded.guest_code]["state"], by_code[refunded.guest_code]["left_to_pay"]) == (
            "confirmed",
            15000,
        )

    async def test_by_the_hosts_clock_now_hourly_and_past(self, api, maker):
        tg, phone = _tg(), _phone()
        async with maker() as s:
            w = World(s)
            # Moscow is two hours behind Almaty: the same wall times fall into different lists.
            almaty, moscow = await w.host(zone="Asia/Almaty"), await w.host(zone="Europe/Moscow")
            here = _local_now("Asia/Almaty")
            ended = await w.stay(almaty, phone, start=here - timedelta(hours=3), hours=2, rental_mode="hourly")
            # By Moscow's clock it has not begun; by Almaty's it would be over.
            ahead = await w.stay(moscow, phone, start=here - timedelta(hours=1), hours=1, rental_mode="hourly")
            now_on = await w.stay(almaty, phone, start=here - timedelta(days=1), hours=48)
            await w.account(phone, tg)
            await s.commit()

        lists = await _stays(api, await _sign_in(api, tg))
        assert _codes(lists, "past") == [ended.guest_code]
        assert _codes(lists, "upcoming") == [ahead.guest_code]
        assert _codes(lists, "current") == [now_on.guest_code]
        (hourly,) = lists["upcoming"]
        assert (hourly["rental_mode"], hourly["hours"], hourly["nights"]) == ("hourly", 1, None)
        assert lists["past"][0]["state"] == "past"
        assert lists["current"][0]["nights"] == 2

    async def test_one_item_says_only_what_is_listed(self, api, maker):
        tg, phone = _tg(), _phone()
        start = (_local_now() + timedelta(days=4)).replace(hour=14, minute=0, second=0)
        async with maker() as s:
            w = World(s)
            flat = await w.host()
            booking = await w.stay(flat, phone, start=start, hours=46)
            await w.pay(booking, "10000")
            await w.account(phone, tg)
            await s.commit()
            site = await s.get(CompanySiteModel, flat.company_id)

        response = await api.get("/api/v1/guest-app/bookings", headers=_bearer(await _sign_in(api, tg)))
        lists = response.json()
        (item,) = lists["upcoming"]
        assert set(lists) == {"current", "upcoming", "past"}
        assert set(item) == ITEM_KEYS
        assert item == {
            "code": booking.guest_code,
            "title": "Студия у парка",
            "complex_name": "Нурлы Тау",
            "photo_url": "https://cdn/cover.jpg",
            "check_in": start.isoformat(),
            "check_out": (start + timedelta(hours=46)).isoformat(),
            "rental_mode": "daily",
            "nights": 2,
            "hours": None,
            "state": "confirmed",
            "pay_until": None,
            "total_price": 40000.0,
            "left_to_pay": 30000.0,
            "host": site.title,
            "host_slug": site.slug,
        }
        raw = response.text
        for secret in SECRETS + (phone, phone[1:], str(flat.id), str(booking.id), str(flat.company_id)):
            assert secret not in raw, secret
