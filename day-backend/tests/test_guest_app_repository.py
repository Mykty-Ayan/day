"""The accounts' table: the unique values, a clash that leaves the session usable, and the stays count."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.application.guest_app.service import GuestAppService
from app.config import settings
from app.domain.guest_app.entities import GuestAccount
from app.domain.guest_app.repositories import AccountClash
from app.infrastructure.models import agents, promo  # noqa: F401  (booking rows point at their tables)
from app.infrastructure.models.auth import CompanyModel
from app.infrastructure.models.booking import BookingModel, GuestModel
from app.infrastructure.models.property import PropertyModel
from app.infrastructure.repositories.guest_app import SqlGuestAccountRepository

pytestmark = pytest.mark.integration


def _phone() -> str:
    return f"+7{uuid.uuid4().int % 10**10:010d}"


@pytest.fixture
async def maker():
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


class TestUniqueValues:
    async def test_the_same_phone_twice_is_a_clash_and_the_session_survives(self, maker):
        phone = _phone()
        async with maker() as session:
            repo = SqlGuestAccountRepository(session)
            await repo.add(GuestAccount(phone=phone, referral_code="BBBBBBB"))
            with pytest.raises(AccountClash) as clash:
                await repo.add(GuestAccount(phone=phone, referral_code="CCCCCCC"))
            assert phone not in str(clash.value) and phone[1:] not in str(clash.value)
            assert clash.value.__cause__ is None and clash.value.__suppress_context__

            # The first row survived the savepoint, and the session still works.
            assert (await repo.get_by_phone(phone)) is not None
            await repo.add(GuestAccount(phone=_phone(), referral_code="DDDDDDD"))
            await session.rollback()

    async def test_the_same_telegram_twice_is_a_clash(self, maker):
        tg = uuid.uuid4().int % 10**12
        async with maker() as session:
            repo = SqlGuestAccountRepository(session)
            await repo.add(GuestAccount(phone=_phone(), referral_code="EEEEEEE", telegram_id=tg))
            with pytest.raises(AccountClash):
                await repo.add(GuestAccount(phone=_phone(), referral_code="FFFFFFF", telegram_id=tg))
            await session.rollback()

    async def test_two_accounts_may_both_have_no_telegram(self, maker):
        async with maker() as session:
            repo = SqlGuestAccountRepository(session)
            await repo.add(GuestAccount(phone=_phone(), referral_code="GGGGGGG"))
            await repo.add(GuestAccount(phone=_phone(), referral_code="HHHHHHH"))
            await session.rollback()

    async def test_a_round_trip_keeps_every_field(self, maker):
        phone, when = _phone(), datetime(2026, 12, 17, 10, 0)
        async with maker() as session:
            repo = SqlGuestAccountRepository(session)
            account = GuestAccount(
                phone=phone, referral_code="JJJJJJJ", telegram_id=uuid.uuid4().int % 10**12, name="Aida",
                language="kz", wants_news=False, blocked_at=when, token_version=3, last_seen_at=when,
            )
            await repo.add(account)
            account.token_version = 4
            await repo.save(account)

            assert await repo.get_by_phone(phone) == account
            assert await repo.get_by_telegram_id(account.telegram_id) == account
            await session.rollback()


class TestParallelUpdates:
    async def test_two_updates_about_one_number_end_in_one_row(self, maker):
        """Both look, both find nothing, both insert: the loser reads the winner's row."""
        phone, tg = _phone(), uuid.uuid4().int % 10**12
        async with maker() as first, maker() as second:
            winner = GuestAppService(SqlGuestAccountRepository(first), app_url="https://x/me")
            await winner._bind(tg, phone, "Aida", "ru")
            await first.commit()

            loser = GuestAppService(SqlGuestAccountRepository(second), app_url="https://x/me")
            account = await loser._bind(tg + 1, phone, "Other", "ru")
            await second.commit()

        assert account.telegram_id == tg + 1, "the number moved to the later Telegram"
        assert account.name == "Aida"
        assert account.token_version == 1


class TestUpcomingBookings:
    async def test_counts_this_exact_phone_over_every_company_and_only_stays_ahead(self, maker):
        phone, other_phone = _phone(), _phone()
        now = datetime(2026, 12, 17, 12, 0)
        async with maker() as session:
            props = []
            for _ in range(2):  # two hosts
                company = CompanyModel(id=uuid.uuid4(), name=f"Guest app {uuid.uuid4().hex[:6]}")
                session.add(company)
                await session.flush()
                prop = PropertyModel(
                    id=uuid.uuid4(), company_id=company.id, name="Т1", internal_name="t1",
                    type="apartment", status="active", rental_mode="daily",
                )
                session.add(prop)
                await session.flush()
                props.append(prop)

            async def stay(prop, guest_phone, *, days_from_now, status="confirmed", nights=2):
                guest = GuestModel(id=uuid.uuid4(), company_id=prop.company_id, name="G", phone=guest_phone)
                session.add(guest)
                await session.flush()
                start = now + timedelta(days=days_from_now)
                session.add(
                    BookingModel(
                        id=uuid.uuid4(), company_id=prop.company_id, property_id=prop.id, guest_id=guest.id,
                        check_in=start, check_out=start + timedelta(days=nights), status=status,
                        overbooking=True,
                    )
                )

            await stay(props[0], phone, days_from_now=5)  # counted
            await stay(props[1], phone, days_from_now=9)  # another host: counted
            await stay(props[0], phone, days_from_now=20, status="cancelled")  # cancelled
            await stay(props[0], phone, days_from_now=-10)  # over
            await stay(props[0], phone, days_from_now=-1, nights=2)  # staying now: ends ahead, counted
            await stay(props[0], other_phone, days_from_now=5)  # someone else
            await session.flush()

            assert await SqlGuestAccountRepository(session).count_upcoming_bookings(phone, now) == 3
            assert await SqlGuestAccountRepository(session).count_upcoming_bookings(other_phone, now) == 1
            await session.rollback()
