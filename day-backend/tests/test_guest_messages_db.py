"""The guests' bot's booking messages on a real database: whose stays are read, the unique key,
two workers at once, and linking in the webhook's own transaction."""

from __future__ import annotations

import asyncio
import dataclasses
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select, update
from sqlalchemy import text as sql_text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.application.guest_app.messages import render
from app.config import settings
from app.domain.guest_app.entities import BOOKING_KINDS
from app.domain.messaging.services import SentMessage
from app.infrastructure import guest_message_worker
from app.infrastructure.messaging.factory import build_guest_app, build_guest_messages
from app.infrastructure.models.booking import BookingModel
from app.infrastructure.models.guest_app import GuestAccountModel, GuestMessageModel
from app.infrastructure.repositories.guest_app import SqlGuestAccountRepository, SqlGuestMessageRepository
from tests.test_guest_app_api import World, _phone, _tg
from tests.test_guest_app_service import contact_update

pytestmark = pytest.mark.integration

ALMATY = ZoneInfo("Asia/Almaty")


@pytest.fixture
async def maker():
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _local(moment: datetime) -> datetime:
    return moment.astimezone(ALMATY).replace(tzinfo=None)


async def _rows(maker, booking_id) -> list[tuple[str, str]]:
    async with maker() as s:
        rows = await s.execute(
            select(GuestMessageModel.kind, GuestMessageModel.status).where(GuestMessageModel.booking_id == booking_id)
        )
        return sorted(rows.all())


async def _rounds(maker, bot, now, workers: int = 1) -> None:
    """Enough rounds to get past whatever other tests left due in the shared database."""
    for _ in range(10):
        await asyncio.gather(*(guest_message_worker.run_once(maker, bot, now) for _ in range(workers)))


class Bot:
    def __init__(self, delay: float = 0) -> None:
        self.is_configured = True
        self.sent: list[tuple[str, str]] = []
        self.deleted: list[tuple[str, int]] = []
        self._delay = delay

    async def send_message(self, to, text, *, reply_markup=None):
        await asyncio.sleep(self._delay)
        self.sent.append((to, text))
        return SentMessage(provider_message_id=str(len(self.sent)))

    async def delete_message(self, chat_id, message_id):
        self.deleted.append((chat_id, message_id))
        return True


async def _linked_stay(maker, *, start: datetime, hours: int = 48, **kw):
    """A host, a stay on a fresh number and that number's linked account; committed."""
    phone, tg = _phone(), _tg()
    async with maker() as s:
        world = World(s)
        flat = await world.host()
        booking = await world.stay(flat, phone, start=start, hours=hours, **kw)
        await world.account(phone, tg)
        await s.commit()
    return booking, phone, tg


class TestWhoseStays:
    async def test_only_the_exact_number_of_a_linked_unblocked_account_at_the_bookings_own_company(self, maker):
        phone, tg = _phone(), _tg()
        start = _local(_now()) + timedelta(days=10)
        async with maker() as s:
            world = World(s)
            flat, other = await world.host(), await world.host()
            own = await world.stay(flat, phone, start=start)
            # The guest row is another company's: someone else's guest who happens to share the number.
            stranger = await world.stay(flat, phone, start=start + timedelta(days=5), guest_company=other.company_id)
            await world.stay(flat, "8" + phone[2:], start=start)  # the same digits, not the same number
            await world.account(phone, tg)
            blocked_phone, unlinked_phone = _phone(), _phone()
            await world.stay(flat, blocked_phone, start=start)
            await world.account(blocked_phone, blocked_at=datetime(2026, 12, 1))
            await world.stay(flat, unlinked_phone, start=start)
            account = await world.account(unlinked_phone)
            account.telegram_id = None
            await s.flush()

            repo = SqlGuestMessageRepository(s)
            now = _now().replace(tzinfo=None)
            assert [x.booking_id for x in await repo.stays_to_plan(now, phone=phone)] == [own.id]
            assert await repo.stays_to_plan(now, phone=blocked_phone) == []
            assert await repo.stays_to_plan(now, phone=unlinked_phone) == []
            all_ids = {x.booking_id for x in await repo.stays_to_plan(now)}
            assert own.id in all_ids and stranger.id not in all_ids
            await s.rollback()

    async def test_the_name_is_the_accounts_own_not_the_one_a_host_typed(self, maker):
        phone, tg = _phone(), _tg()
        start = _local(_now()) + timedelta(days=10)
        async with maker() as s:
            world = World(s)
            flat = await world.host()
            await world.stay(flat, phone, start=start)  # the guest row is named «Айгерим»
            await world.account(phone, tg, name="Иосиф")
            await s.flush()
            stays = await SqlGuestMessageRepository(s).stays_to_plan(_now().replace(tzinfo=None), phone=phone)
            await s.rollback()

        assert [x.guest_name for x in stays] == ["Иосиф"]

    async def test_no_door_code_address_or_phone_reaches_the_text(self, maker):
        start = _local(_now()) + timedelta(hours=20)
        booking, phone, _ = await _linked_stay(maker, start=start)
        async with maker() as s:
            row = await s.get(BookingModel, booking.id)
            row.door_code = "4821"
            await s.flush()
            stay = (await SqlGuestMessageRepository(s).stays_to_plan(_now().replace(tzinfo=None), phone=phone))[0]
            await s.rollback()

        assert stay.has_door_code
        for kind in BOOKING_KINDS:
            for language in ("ru", "kz", "en"):
                text = render(kind, dataclasses.replace(stay, language=language), start)
                for private in ("4821", "Секретная", "WIFI-SECRET", "DOOR-4321", "NOTE-SECRET", "Айгерим", phone):
                    assert private not in text


class TestEnteredAfterCheckOut:
    async def test_sends_nothing_at_all(self, maker):
        """133 of 172 bookings in production were typed in after the guest left."""
        today = _local(_now()).date()
        check_in = datetime.combine(today - timedelta(days=3), datetime.min.time()).replace(hour=14)
        check_out = check_in + timedelta(days=2, hours=22)  # 12:00 today
        afternoon = datetime.combine(today, datetime.min.time()).replace(hour=15, tzinfo=ALMATY)

        def utc(local: datetime) -> datetime:
            return local.replace(tzinfo=ALMATY).astimezone(timezone.utc).replace(tzinfo=None)

        hours = int((check_out - check_in).total_seconds() // 3600)
        late, _, late_tg = await _linked_stay(maker, start=check_in, hours=hours, status="completed")
        # The same stay entered before check-in: the one that does get its thanks at 15:00.
        early, _, early_tg = await _linked_stay(maker, start=check_in, hours=hours, status="completed")
        async with maker() as s:
            for booking, entered in ((late, check_out + timedelta(hours=2)), (early, check_in - timedelta(days=5))):
                row = await s.get(BookingModel, booking.id)
                row.created_at = utc(entered)
                await World(s).pay(booking, "40000")
            await s.commit()

        bot = Bot()
        await _rounds(maker, bot, afternoon)

        assert await _rows(maker, late.id) == []
        assert [to for to, _ in bot.sent if to == str(late_tg)] == []
        assert await _rows(maker, early.id) == [("booking_thanks", "sent")]
        assert [to for to, _ in bot.sent].count(str(early_tg)) == 1


class TestUniqueAndLocks:
    async def test_two_planners_at_once_insert_one_row(self, maker):
        now = _now()
        booking, _, _ = await _linked_stay(maker, start=_local(now) + timedelta(days=10))

        async def plan():
            async with maker() as s:
                await build_guest_messages(s).plan(now)
                await s.commit()

        await asyncio.gather(plan(), plan())

        assert await _rows(maker, booking.id) == [("booking_confirmed", "pending")]

    async def test_a_locked_row_is_skipped_by_another_transaction(self, maker):
        now = _now()
        await _linked_stay(maker, start=_local(now) + timedelta(days=10))
        async with maker() as s:
            await build_guest_messages(s).plan(now)
            await s.commit()

        naive = now.replace(tzinfo=None)
        async with maker() as first, maker() as second:
            mine = await SqlGuestMessageRepository(first).claim_next(naive)
            theirs = await SqlGuestMessageRepository(second).claim_next(naive)
            assert mine is not None
            assert theirs is None or theirs.id != mine.id
            await first.rollback()
            await second.rollback()

    async def test_two_workers_at_once_send_once(self, maker):
        now = _now()
        booking, _, tg = await _linked_stay(maker, start=_local(now) + timedelta(days=10))
        bot = Bot(delay=0.05)

        await _rounds(maker, bot, now, workers=2)

        assert [to for to, _ in bot.sent].count(str(tg)) == 1
        assert await _rows(maker, booking.id) == [("booking_confirmed", "sent")]


class TestABrokenRow:
    async def test_a_database_error_while_preparing_marks_the_row_and_the_next_one_goes(self, maker, monkeypatch):
        now = _now()
        broken, _, broken_tg = await _linked_stay(maker, start=_local(now) + timedelta(days=10))
        good, _, good_tg = await _linked_stay(maker, start=_local(now) + timedelta(days=11))
        async with maker() as s:
            await build_guest_messages(s).plan(now)
            # The broken row stands first, as an old row would.
            await s.execute(
                update(GuestMessageModel)
                .where(GuestMessageModel.booking_id == broken.id)
                .values(created_at=GuestMessageModel.created_at - timedelta(days=1))
            )
            await s.commit()
        real_stay = SqlGuestMessageRepository.stay

        async def stay(self, booking_id, account_id):
            if booking_id == broken.id:
                # A real database error: the transaction is aborted, not only the Python call.
                await self._session.execute(sql_text("SELECT 1 / 0"))
            return await real_stay(self, booking_id, account_id)

        monkeypatch.setattr(SqlGuestMessageRepository, "stay", stay)
        bot = Bot()

        await guest_message_worker.run_once(maker, bot, now)

        chats = [to for to, _ in bot.sent]
        assert chats.count(str(good_tg)) == 1 and str(broken_tg) not in chats
        async with maker() as s:
            # NOWAIT raises if a lock of the round were still held.
            row = (
                await s.execute(
                    select(GuestMessageModel.status, GuestMessageModel.attempts, GuestMessageModel.error,
                           GuestMessageModel.next_attempt_at)
                    .where(GuestMessageModel.booking_id == broken.id)
                    .with_for_update(nowait=True)
                )
            ).one()
            await s.rollback()
        assert tuple(row[:3]) == ("pending", 1, "DataError"), "marked once, kept by the commit"
        assert row.next_attempt_at > now.replace(tzinfo=None)


class TestLinking:
    async def test_what_is_due_is_skipped_in_the_webhooks_transaction_and_the_next_one_comes(self, maker):
        now = _now()
        phone, tg = _phone(), _tg()
        start = _local(now) + timedelta(days=3)
        async with maker() as s:
            world = World(s)
            booking = await world.stay(await world.host(), phone, start=start)
            await s.commit()

        async with maker() as s:
            await build_guest_app(s).handle_update(contact_update(tg, phone[1:]))
            await s.rollback()
        assert await _rows(maker, booking.id) == [], "nothing is left of a rolled-back update"

        async with maker() as s:
            await build_guest_app(s).handle_update(contact_update(tg, phone[1:]))
            await s.commit()
        assert await _rows(maker, booking.id) == [("booking_confirmed", "skipped")]

        async with maker() as s:
            await World(s).pay(booking, "40000")
            await s.commit()
        opens = (start - timedelta(hours=23)).replace(tzinfo=ALMATY)
        bot = Bot()
        await _rounds(maker, bot, opens)

        assert await _rows(maker, booking.id) == [("booking_access", "sent"), ("booking_confirmed", "skipped")]
        assert [text for to, text in bot.sent if to == str(tg)][0].startswith("<b>Адрес и вход</b>")


class TestOneLiveMessage:
    async def test_the_access_deletes_the_confirmed_and_forgets_its_id(self, maker):
        now = _now()
        start = _local(now) + timedelta(hours=30)
        booking, _, tg = await _linked_stay(maker, start=start)
        bot = Bot()
        await _rounds(maker, bot, now)
        confirmed_id = next(i + 1 for i, (to, _) in enumerate(bot.sent) if to == str(tg))

        async with maker() as s:
            await World(s).pay(booking, "40000")
            await s.commit()
        await _rounds(maker, bot, (start - timedelta(hours=23)).replace(tzinfo=ALMATY))

        assert (str(tg), confirmed_id) in bot.deleted
        async with maker() as s:
            rows = await s.execute(
                select(GuestMessageModel.kind, GuestMessageModel.telegram_message_id)
                .where(GuestMessageModel.booking_id == booking.id)
                .order_by(GuestMessageModel.kind)
            )
            [(access, access_id), (confirmed, kept)] = rows.all()
        assert (access, confirmed, kept) == ("booking_access", "booking_confirmed", None)
        assert access_id is not None

    async def test_forget_chat_clears_only_that_accounts_ids(self, maker):
        now = _now()
        mine, phone, _ = await _linked_stay(maker, start=_local(now) + timedelta(days=10))
        theirs, _, _ = await _linked_stay(maker, start=_local(now) + timedelta(days=10))
        await _rounds(maker, Bot(), now)

        async with maker() as s:
            account = (await s.execute(select(GuestAccountModel).where(GuestAccountModel.phone == phone))).scalar_one()
            await SqlGuestMessageRepository(s).forget_chat(account.id)
            await s.commit()
            ids = dict(
                (
                    await s.execute(
                        select(GuestMessageModel.booking_id, GuestMessageModel.telegram_message_id).where(
                            GuestMessageModel.booking_id.in_([mine.id, theirs.id])
                        )
                    )
                ).all()
            )
        assert ids[mine.id] is None and ids[theirs.id] is not None


class TestBlock:
    async def test_block_is_its_own_update(self, maker):
        phone = _phone()
        async with maker() as s:
            account = await World(s).account(phone)
            await s.commit()
        when = datetime(2027, 1, 20, 12, 0)

        async with maker() as s:
            await SqlGuestAccountRepository(s).block(account.id, when)
            await s.commit()

        async with maker() as s:
            assert (await s.get(GuestAccountModel, account.id)).blocked_at == when
