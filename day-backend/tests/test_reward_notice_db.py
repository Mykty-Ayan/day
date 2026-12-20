"""The message «your friend came» on a real database: the examples of section 7а of the 0.15.0 plan, two
companies, and the queue's safety. Times are fixed in December 2030, on the clock of the friend's host."""

from __future__ import annotations

import itertools
import logging
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select
from sqlalchemy import text as sql_text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.application.promo.rewards import RewardsService
from app.config import settings
from app.domain.booking.value_objects import PaymentType
from app.domain.messaging.services import SentMessage
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.infrastructure import guest_message_worker
from app.infrastructure.messaging.factory import build_guest_app, build_guest_messages
from app.infrastructure.models.booking import BookingModel, GuestModel
from app.infrastructure.models.guest_app import GuestAccountModel, GuestMessageModel
from app.infrastructure.repositories.promo import SqlRewardRepository
from tests.test_guest_app_api import World, _phone, _tg
from tests.test_guest_app_service import contact_update

pytestmark = pytest.mark.integration

ALMATY = ZoneInfo("Asia/Almaty")
MOSCOW = ZoneInfo("Europe/Moscow")
REWARD = "reward_earned"
_ids = itertools.count(7_000_000)


@pytest.fixture
async def maker():
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


def at(month: int, day: int, hour: int, minute: int = 0, zone: ZoneInfo = ALMATY) -> datetime:
    return datetime(2030, month, day, hour, minute, tzinfo=zone)


def utc(moment: datetime) -> datetime:
    return moment.astimezone(timezone.utc).replace(tzinfo=None)


class Chat:
    """Telegram, as far as the bot's calls go."""

    def __init__(self) -> None:
        self.is_configured = True
        self.sent: list[tuple[str, str, dict | None, int]] = []
        self.deleted: list[tuple[str, int]] = []
        self.edited: list[tuple[str, int, str, dict]] = []

    async def send_message(self, to, text, *, reply_markup=None):
        message_id = next(_ids)
        self.sent.append((to, text, reply_markup, message_id))
        return SentMessage(provider_message_id=str(message_id))

    async def delete_message(self, chat_id, message_id):
        self.deleted.append((chat_id, message_id))
        return True

    async def edit_message_text(self, chat_id, message_id, text, *, reply_markup):
        self.edited.append((chat_id, message_id, text, reply_markup))

    def edits(self, tg: int) -> list[tuple[str, int, str, dict]]:
        return [e for e in self.edited if e[0] == str(tg)]

    def to(self, tg: int) -> list[tuple[str, dict | None, int]]:
        return [(text, markup, message_id) for to, text, markup, message_id in self.sent if to == str(tg)]


async def _round(maker, chat: Chat, now: datetime) -> None:
    for _ in range(2):
        await guest_message_worker.run_once(maker, chat, now)


async def _host(maker, zone: str | None = None):
    async with maker() as s:
        flat = await World(s).host(zone=zone)
        await s.commit()
    return flat


async def _inviter(maker, *, name: str = "Айгерим", linked: bool = True, **kw) -> tuple[GuestAccountModel, int]:
    phone, tg = _phone(), _tg()
    async with maker() as s:
        account = await World(s).account(phone, tg, name=name, **kw)
        if not linked:
            account.telegram_id = None
        await s.commit()
    return account, tg


async def _friend(
    maker, flat, inviter, check_out: datetime, *, total: str = "40000", paid: str | None = "40000",
    status: str = "completed", expires_at: datetime | None = None, entered: datetime | None = None,
) -> BookingModel:
    """A friend's stay of two nights ending at `check_out` (the host's wall clock), invited by `inviter`."""
    async with maker() as s:
        world = World(s)
        booking = await world.stay(
            flat, _phone(), start=check_out - timedelta(hours=46), hours=46, status=status, total=total,
            expires_at=expires_at,
        )
        booking.invited_by = inviter.id
        if entered is not None:
            booking.created_at = entered
        (await s.get(GuestModel, booking.guest_id)).name = "Бек Секретов"
        if paid:
            await world.pay(booking, paid)
        await s.commit()
    return booking


async def _spend(maker, flat, inviter, used: int, made: datetime) -> None:
    """A booking of the inviter's own that spends `used` rewards, made at `made` (aware)."""
    async with maker() as s:
        booking = await World(s).stay(flat, _phone(), start=made.replace(tzinfo=None) + timedelta(days=30))
        booking.rewards_account_id, booking.rewards_used = inviter.id, used
        booking.promo_discount, booking.created_at = Decimal("1000"), utc(made)
        await s.commit()


async def _reward_row(maker, booking_id):
    async with maker() as s:
        return (
            await s.execute(
                select(GuestMessageModel.status, GuestMessageModel.telegram_message_id, GuestMessageModel.attempts,
                       GuestMessageModel.error)
                .where(GuestMessageModel.booking_id == booking_id, GuestMessageModel.kind == REWARD)
            )
        ).first()


async def _change(maker, booking_id, **values) -> None:
    async with maker() as s:
        row = await s.get(BookingModel, booking_id)
        for name, value in values.items():
            setattr(row, name, value)
        await s.commit()


async def _available(maker, account_id, now: datetime) -> int:
    async with maker() as s:
        rewards = RewardsService(SqlRewardRepository(s), now=lambda: utc(now))
        return (await rewards.rewards(account_id, DEFAULT_TIME_ZONE)).balance.available


BEK_TEXT = (
    "<b>Скидка за друзей</b>\n\n"
    "Здравствуйте, Айгерим! Ваш друг приехал по вашему приглашению.\n\n"
    "Ваша скидка теперь 10 %. Она включится сама, когда вы забронируете "
    "в приложении Day квартиру, где она действует.\n\n"
    "Скидка действует до 5 декабря 2031."
)


class TestWhoAndWhen:
    async def test_bek_left_on_the_5th_aigerim_hears_on_the_6th_from_10(self, maker):
        """Examples 1 and 11: the whole text, so no friend's name, flat, host, dates of the stay or sum is in it."""
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0))
        chat = Chat()

        await _round(maker, chat, at(12, 6, 9, 59))
        assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None

        await _round(maker, chat, at(12, 6, 10, 0))
        ((text, markup, message_id),) = chat.to(tg)
        assert text == BEK_TEXT
        assert markup == {
            "inline_keyboard": [[{"text": "Выбрать квартиру", "web_app": {"url": f"{settings.guest_app_url}?go=%2F"}}]]
        }
        status, kept, _, _ = await _reward_row(maker, bek.id)
        assert (status, kept) == ("sent", message_id)

    async def test_chingiz_makes_it_20_the_old_one_shortens_and_one_inside_48_hours_goes(self, maker):
        """Example 2, at two companies: the older message becomes its title alone, no date and no button."""
        aigerim, tg = await _inviter(maker)
        first_host, second_host = await _host(maker), await _host(maker)
        await _friend(maker, first_host, aigerim, datetime(2030, 12, 5, 12, 0))
        chingiz = await _friend(maker, second_host, aigerim, datetime(2030, 12, 12, 12, 0))
        await _friend(maker, first_host, aigerim, datetime(2030, 12, 13, 12, 0))
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))
        await _round(maker, chat, at(12, 13, 10, 0))
        (_, (text, _, second_id)) = chat.to(tg)
        first_id = chat.to(tg)[0][2]
        assert "Ваша скидка теперь 20 %." in text
        assert text.endswith("Ближайшая из скидок действует до 5 декабря 2031.")
        assert chat.edits(tg) == [(str(tg), first_id, "Скидка за друзей", {"inline_keyboard": []})]
        assert (str(tg), first_id) not in chat.deleted

        await _round(maker, chat, at(12, 14, 10, 0))
        assert len(chat.to(tg)) == 3 and "20 %" in chat.to(tg)[2][0]
        assert (str(tg), second_id) in chat.deleted, "sent 24 hours ago: deleted, not shortened"
        assert len(chat.edits(tg)) == 1
        _, kept, _, _ = await _reward_row(maker, chingiz.id)
        assert kept is None, "cleaned once: the id is forgotten"

    async def test_two_friends_on_one_day_two_rows_and_the_second_replaces_the_first(self, maker):
        aigerim, tg = await _inviter(maker)
        flat = await _host(maker)
        one = await _friend(maker, flat, aigerim, datetime(2030, 12, 5, 12, 0))
        two = await _friend(maker, flat, aigerim, datetime(2030, 12, 5, 11, 0))
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))

        sent = chat.to(tg)
        assert len(sent) == 2 and "20 %" in sent[1][0]
        assert [d for d in chat.deleted if d[0] == str(tg)] == [(str(tg), sent[0][2])]
        assert {(await _reward_row(maker, b.id))[0] for b in (one, two)} == {"sent"}

    async def test_the_edges_of_the_hours_and_the_days_and_a_host_in_another_zone(self, maker):
        """Example 9."""
        flat = await _host(maker)
        late, late_tg = await _inviter(maker)
        await _friend(maker, flat, late, datetime(2030, 12, 5, 12, 0))
        chat = Chat()
        await _round(maker, chat, at(12, 6, 21, 0))
        assert chat.to(late_tg) == []
        await _round(maker, chat, at(12, 12, 10, 0))
        assert len(chat.to(late_tg)) == 1, "the seventh day"

        eighth, eighth_tg = await _inviter(maker)
        await _friend(maker, flat, eighth, datetime(2030, 12, 5, 12, 0))
        await _round(maker, chat, at(12, 13, 10, 0))
        assert chat.to(eighth_tg) == []

        moscow, moscow_tg = await _inviter(maker)
        await _friend(maker, await _host(maker, "Europe/Moscow"), moscow, datetime(2030, 12, 20, 12, 0))
        await _round(maker, chat, at(12, 21, 9, 59, MOSCOW))  # 11:59 in Almaty
        assert chat.to(moscow_tg) == []
        await _round(maker, chat, at(12, 21, 10, 0, MOSCOW))
        assert len(chat.to(moscow_tg)) == 1


class TestNoMessage:
    async def test_cancelled_or_not_paid_in_full(self, maker):
        """Example 3."""
        flat = await _host(maker)
        cancelled_by, cancelled_tg = await _inviter(maker)
        cancelled = await _friend(maker, flat, cancelled_by, datetime(2030, 12, 5, 12, 0), status="cancelled")
        short_by, short_tg = await _inviter(maker)
        short = await _friend(maker, flat, short_by, datetime(2030, 12, 5, 12, 0), paid="39999")
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))

        assert chat.to(cancelled_tg) == chat.to(short_tg) == []
        assert await _reward_row(maker, cancelled.id) is None and await _reward_row(maker, short.id) is None

    async def test_paid_on_the_ninth_day_no_message_but_the_discount(self, maker):
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0), paid=None)
        chat = Chat()
        await _round(maker, chat, at(12, 6, 10, 0))

        async with maker() as s:
            await World(s).pay(await s.get(BookingModel, bek.id), "40000")
            await s.commit()
        await _round(maker, chat, at(12, 14, 10, 0))

        assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None
        assert await _available(maker, aigerim.id, at(12, 14, 10, 0)) == 1

    async def test_stop_and_blocked_get_none_never_answered_gets_it(self, maker):
        """Example 4."""
        flat = await _host(maker)
        stopped, stopped_tg = await _inviter(maker, wants_news=False)
        blocked, blocked_tg = await _inviter(maker, blocked_at=datetime(2030, 12, 1))
        silent, silent_tg = await _inviter(maker)
        for inviter in (stopped, blocked, silent):
            await _friend(maker, flat, inviter, datetime(2030, 12, 5, 12, 0))
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))

        assert chat.to(stopped_tg) == chat.to(blocked_tg) == []
        assert len(chat.to(silent_tg)) == 1

    @pytest.mark.parametrize("spent, left", [(10, 0), (7, 3)])
    async def test_the_eleventh_friend_in_365_days_brings_no_message(self, maker, spent, left):
        """Example 5: with no discount now, and with three older rewards still alive."""
        flat = await _host(maker)
        aigerim, tg = await _inviter(maker)
        for day in range(10, 20):
            await _friend(maker, flat, aigerim, datetime(2030, 1, day, 12, 0))
        for used in [2] * (spent // 2) + [1] * (spent % 2):
            await _spend(maker, flat, aigerim, used, at(2, 1, 12, 0))
        eleventh = await _friend(maker, flat, aigerim, datetime(2030, 12, 5, 12, 0))
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))

        assert chat.to(tg) == [] and await _reward_row(maker, eleventh.id) is None
        assert await _available(maker, aigerim.id, at(12, 6, 10, 0)) == left

    async def test_a_stay_entered_after_its_check_out(self, maker):
        """Example 6."""
        aigerim, tg = await _inviter(maker)
        bek = await _friend(
            maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0), entered=utc(at(12, 5, 13, 0))
        )
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))

        assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None

    async def test_a_free_stay_none_a_pending_one_as_friend_stays_counts_it(self, maker):
        """Example 8: a pending booking without an expiry counts, a hold with one does not."""
        flat = await _host(maker)
        free_by, free_tg = await _inviter(maker)
        await _friend(maker, flat, free_by, datetime(2030, 12, 5, 12, 0), total="0", paid=None)
        pending_by, pending_tg = await _inviter(maker)
        await _friend(maker, flat, pending_by, datetime(2030, 12, 5, 12, 0), status="pending")
        hold_by, hold_tg = await _inviter(maker)
        await _friend(
            maker, flat, hold_by, datetime(2030, 12, 5, 12, 0), status="pending", expires_at=datetime(2031, 1, 1)
        )
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))

        assert chat.to(free_tg) == chat.to(hold_tg) == []
        assert len(chat.to(pending_tg)) == 1


class TestLinkingAgain:
    @pytest.mark.parametrize("hour", [9, 15])
    async def test_telegram_back_on_the_third_day_hears_nothing_of_bek(self, maker, hour):
        """Example 7: the Telegram moved to another number, then came back."""
        aigerim, _ = await _inviter(maker, linked=False)
        tg = _tg()
        bek = await _friend(maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0))
        chat = Chat()
        await _round(maker, chat, at(12, 6, 10, 0))
        assert await _reward_row(maker, bek.id) is None, "not linked: nothing planned"

        async with maker() as s:
            guest_app = build_guest_app(s)
            guest_app._now = lambda: utc(at(12, 8, hour))
            await guest_app.handle_update(contact_update(tg, aigerim.phone[1:]))
            await s.commit()
        assert (await _reward_row(maker, bek.id))[0] == "skipped"

        await _round(maker, chat, at(12, 8, max(hour, 10), 30))
        assert chat.to(tg) == []


class TestLookedAtAgain:
    async def _planned(self, maker, now: datetime):
        async with maker() as s:
            await build_guest_messages(s).plan_rewards(now)
            await s.commit()

    async def test_a_refund_deletes_the_row_and_paying_again_brings_it_back(self, maker):
        """Example 10."""
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0))
        await self._planned(maker, at(12, 6, 10, 0))
        assert (await _reward_row(maker, bek.id))[0] == "pending"

        async with maker() as s:
            await World(s).pay(await s.get(BookingModel, bek.id), "40000", kind=PaymentType.REFUND.value)
            await s.commit()
        chat = Chat()
        await _round(maker, chat, at(12, 6, 10, 1))
        assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None

        async with maker() as s:
            await World(s).pay(await s.get(BookingModel, bek.id), "40000")
            await s.commit()
        await _round(maker, chat, at(12, 7, 11, 0))
        assert len(chat.to(tg)) == 1 and (await _reward_row(maker, bek.id))[0] == "sent"

    async def test_a_cancellation_deletes_the_row(self, maker):
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0))
        await self._planned(maker, at(12, 6, 10, 0))
        await _change(maker, bek.id, status="cancelled")
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 1))

        assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None

    async def test_a_later_check_out_deletes_the_row_and_it_comes_after_the_new_one(self, maker):
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0))
        await self._planned(maker, at(12, 6, 10, 0))
        await _change(maker, bek.id, check_out=datetime(2030, 12, 20, 12, 0))
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 1))
        assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None

        await _round(maker, chat, at(12, 21, 10, 0))
        assert len(chat.to(tg)) == 1

    async def test_the_discount_spent_at_9_the_next_day_no_message(self, maker):
        flat = await _host(maker)
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, flat, aigerim, datetime(2030, 12, 5, 12, 0))
        await _spend(maker, flat, aigerim, 1, at(12, 6, 9, 0))
        chat = Chat()

        await _round(maker, chat, at(12, 6, 10, 0))

        assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None


class TestTheFriendsOwnMessages:
    async def test_the_friends_thanks_goes_as_before_and_leaves_the_inviters_message(self, maker):
        """Example 11: the friend's older() reads the friend's own rows only."""
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, await _host(maker), aigerim, datetime(2030, 12, 5, 12, 0))
        chat = Chat()
        await _round(maker, chat, at(12, 6, 10, 0))
        reward_id = chat.to(tg)[0][2]

        bek_tg = _tg()
        async with maker() as s:
            phone = (await s.get(GuestModel, bek.guest_id)).phone
            await World(s).account(phone, bek_tg, name="Бек")
            await s.commit()
        await _round(maker, chat, at(12, 6, 10, 30))

        ((thanks, _, _),) = chat.to(bek_tg)
        assert thanks.startswith("<b>Спасибо</b>")
        assert all(message_id != reward_id for _, message_id in chat.deleted)
        assert all(message_id != reward_id for _, message_id, _, _ in chat.edited)
        assert (await _reward_row(maker, bek.id))[1] == reward_id


class TestQueueSafety:
    async def test_one_broken_reward_row_does_not_stop_the_queue(self, maker, monkeypatch):
        flat = await _host(maker)
        broken_by, broken_tg = await _inviter(maker)
        broken = await _friend(maker, flat, broken_by, datetime(2030, 12, 5, 12, 0))
        good_by, good_tg = await _inviter(maker)
        await _friend(maker, flat, good_by, datetime(2030, 12, 5, 12, 0))
        async with maker() as s:
            await build_guest_messages(s).plan_rewards(at(12, 6, 10, 0))
            await s.commit()
        real = SqlRewardRepository.stays_to_notice

        async def stays_to_notice(self, since, booking_id=None):
            if booking_id == broken.id:
                # A real database error: the transaction is aborted, not only the Python call.
                await self._session.execute(sql_text("SELECT 1 / 0"))
            return await real(self, since, booking_id)

        monkeypatch.setattr(SqlRewardRepository, "stays_to_notice", stays_to_notice)
        chat = Chat()

        await guest_message_worker.run_once(maker, chat, at(12, 6, 10, 1))

        assert chat.to(broken_tg) == [] and len(chat.to(good_tg)) == 1
        status, _, attempts, error = await _reward_row(maker, broken.id)
        assert (status, attempts, error) == ("pending", 1, "DataError")

    async def test_a_failure_of_the_rewards_planning_keeps_the_booking_rows(self, maker, monkeypatch):
        guest_phone, guest_tg = _phone(), _tg()
        async with maker() as s:
            world = World(s)
            await world.stay(await world.host(), guest_phone, start=datetime(2030, 12, 20, 14, 0))
            await world.account(guest_phone, guest_tg)
            await s.commit()

        async def stays_to_notice(self, since, booking_id=None):
            await self._session.execute(sql_text("SELECT 1 / 0"))

        monkeypatch.setattr(SqlRewardRepository, "stays_to_notice", stays_to_notice)
        chat = Chat()

        await guest_message_worker.run_once(maker, chat, at(12, 6, 10, 0))

        ((text, _, _),) = chat.to(guest_tg)
        assert text.startswith("<b>Бронь подтверждена</b>")

    async def test_a_friends_host_with_a_broken_zone_holds_no_other_guests_message(self, maker, caplog):
        aigerim, tg = await _inviter(maker)
        bek = await _friend(maker, await _host(maker, "Nowhere/Atlantis"), aigerim, datetime(2030, 12, 5, 12, 0))
        guest_phone, guest_tg = _phone(), _tg()
        async with maker() as s:
            world = World(s)
            await world.stay(await world.host(), guest_phone, start=datetime(2030, 12, 20, 14, 0))
            await world.account(guest_phone, guest_tg)
            await s.commit()
        caplog.set_level(logging.ERROR)
        chat = Chat()

        try:
            await guest_message_worker.run_once(maker, chat, at(12, 6, 10, 0))

            ((text, _, _),) = chat.to(guest_tg)
            assert text.startswith("<b>Бронь подтверждена</b>")
            assert chat.to(tg) == [] and await _reward_row(maker, bek.id) is None
            errors = [r.getMessage() for r in caplog.records if str(bek.id) in r.getMessage()]
            assert errors and all("ZoneInfoNotFoundError" in e for e in errors)
        finally:
            # Out of every later round's way: the zone stays broken in the shared database.
            await _change(maker, bek.id, status="cancelled")
