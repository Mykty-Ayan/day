"""The accounts' table: the unique values, and a clash that leaves the session usable."""

from __future__ import annotations

import uuid
from datetime import datetime

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.domain.guest_app.entities import GuestAccount
from app.domain.guest_app.repositories import AccountClash
from app.infrastructure.messaging.factory import build_guest_app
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
            winner = build_guest_app(first)
            await winner._bind(tg, phone, "Aida", "ru")
            await first.commit()

            loser = build_guest_app(second)
            account, linked = await loser._bind(tg + 1, phone, "Other", "ru")
            await second.commit()

        assert account.telegram_id == tg + 1, "the number moved to the later Telegram"
        assert account.name == "Aida"
        assert account.token_version == 1
        assert linked
