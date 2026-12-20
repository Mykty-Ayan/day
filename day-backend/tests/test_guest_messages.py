"""The guests' bot's booking messages: who gets one and when, the texts, and the sending round.

Over in-memory fakes; the SQL side (ownership, unique keys, two workers) is in test_guest_messages_db.py.
Times are written on the host's wall clock and turned into the real moment with the host's zone.
"""

from __future__ import annotations

import dataclasses
import logging
import re
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest

import app.application.guest_app.messages as guest_messages
from app.application.guest_app import texts
from app.application.guest_app.messages import GuestMessagesService, Outgoing, markup, open_in_app, render
from app.application.guest_app.texts import MESSAGES, TEXTS
from app.domain.guest_app.entities import BOOKING_KINDS, GuestMessage, MessageKind, MessageStatus, MessageStay
from app.domain.guest_app.repositories import GuestMessageRepository
from app.domain.messaging.services import SentMessage
from app.domain.settings.entities import CompanySettings
from app.infrastructure import guest_message_worker
from app.infrastructure.messaging.providers import ProviderBlocked, ProviderError, ProviderRetryAfter

ALMATY = ZoneInfo("Asia/Almaty")
MOSCOW = ZoneInfo("Europe/Moscow")
APP_URL = "https://day.example.com/me"
CODE = "AbCdEfGh23456789"
COMPANY = uuid.uuid4()
ACCOUNT = uuid.uuid4()
PHONE = "+77471234567"
OTHER_ACCOUNT = uuid.uuid4()
OTHER_PHONE = "+77019998877"

CONFIRMED, ACCESS, THANKS = MessageKind.BOOKING_CONFIRMED, MessageKind.BOOKING_ACCESS, MessageKind.BOOKING_THANKS


def at(local: datetime, zone: ZoneInfo = ALMATY) -> datetime:
    """The real moment a host's wall clock shows `local`."""
    return local.replace(tzinfo=zone)


def entered(local: datetime, zone: ZoneInfo = ALMATY) -> datetime:
    """`created_at` as stored: naive UTC."""
    return at(local, zone).astimezone(timezone.utc).replace(tzinfo=None)


def stay(**changes) -> MessageStay:
    base = dict(
        booking_id=uuid.uuid4(),
        company_id=COMPANY,
        account_id=ACCOUNT,
        telegram_id=10,
        language="ru",
        guest_code=CODE,
        check_in=datetime(2027, 1, 24, 14, 0),
        check_out=datetime(2027, 1, 27, 12, 0),
        rental_mode="daily",
        status="confirmed",
        source="direct",
        created_at=entered(datetime(2027, 1, 20, 12, 0)),
        total_price=Decimal("60000"),
        has_door_code=False,
        flat_name="2-комнатная у парка",
        complex_name="ЖК «Есентай Сити»",
        host="Сарыарка Стей",
    )
    return MessageStay(**{**base, **changes})


class World(GuestMessageRepository):
    """Stays, payments, settings and the queue, with the rules the SQL keeps."""

    def __init__(self) -> None:
        self.stays: dict[uuid.UUID, MessageStay] = {}
        self.paid: dict[uuid.UUID, Decimal] = {}
        self.settings: dict[uuid.UUID, CompanySettings | None] = {}
        self.rows: list[GuestMessage] = []
        self.blocked: dict[uuid.UUID, datetime] = {}
        self.phones = {ACCOUNT: PHONE, OTHER_ACCOUNT: OTHER_PHONE}

    def add(self, s: MessageStay, paid: Decimal | int = 0) -> MessageStay:
        self.stays[s.booking_id] = s
        self.paid[s.booking_id] = Decimal(paid)
        return s

    def change(self, s: MessageStay, **changes) -> MessageStay:
        self.stays[s.booking_id] = dataclasses.replace(self.stays[s.booking_id], **changes)
        return self.stays[s.booking_id]

    def kinds(self, status: MessageStatus | None = None) -> list[MessageKind]:
        return [r.kind for r in self.rows if status is None or r.status == status]

    # GuestMessageRepository
    async def stays_to_plan(self, now, phone=None):
        return [
            s
            for s in self.stays.values()
            if s.account_id not in self.blocked
            and s.status in ("confirmed", "checked_in", "checked_out", "completed")
            and s.check_out > now - timedelta(days=2)
            and (phone is None or self.phones[s.account_id] == phone)
        ]

    async def stay(self, booking_id, account_id):
        s = self.stays.get(booking_id)
        return s if s and s.account_id == account_id and account_id not in self.blocked else None

    async def planned(self, booking_ids):
        return {(r.booking_id, r.kind) for r in self.rows if r.booking_id in booking_ids}

    async def add_many(self, messages):
        for m in messages:
            if not any((r.booking_id, r.kind) == (m.booking_id, m.kind) for r in self.rows):
                self.rows.append(m)

    async def claim_next(self, now):
        due = [
            r
            for r in self.rows
            if r.status == MessageStatus.PENDING and (r.next_attempt_at is None or r.next_attempt_at <= now)
        ]
        return dataclasses.replace(min(due, key=lambda r: r.created_at)) if due else None

    async def update(self, message):
        self.rows = [message if r.id == message.id else r for r in self.rows]

    async def delete(self, message_id):
        self.rows = [r for r in self.rows if r.id != message_id]

    async def live(self, booking_id, kinds):
        return [
            dataclasses.replace(r)
            for r in self.rows
            if r.booking_id == booking_id and r.kind in kinds and r.telegram_message_id is not None
        ]

    async def account_live(self, account_id, kind, but):
        return [
            dataclasses.replace(r)
            for r in self.rows
            if r.account_id == account_id and r.kind == kind and r.id != but and r.telegram_message_id is not None
        ]

    async def forget_chat(self, account_id):
        for r in self.rows:
            if r.account_id == account_id:
                r.telegram_message_id = None

    # the other ports
    async def block(self, account_id, now):
        self.blocked[account_id] = now

    async def sum_paid_by_bookings(self, booking_ids):
        return {b: self.paid[b] for b in booking_ids if b in self.paid}

    async def get_by_company(self, company_id):
        return self.settings.get(company_id)


@pytest.fixture
def world() -> World:
    return World()


def service(world: World) -> GuestMessagesService:
    return GuestMessagesService(world, world, world, world, app_url=APP_URL)


async def next_to_send(world: World, moment: datetime) -> Outgoing:
    """The worker's two steps for the next row: claim it, then look at it again."""
    return await service(world).prepare(await service(world).claim(moment), moment)


async def plan(world: World, moment: datetime) -> list[MessageKind]:
    await service(world).plan(moment)
    return world.kinds()


def hourly(start: datetime, hours: int) -> dict:
    return {"rental_mode": "hourly", "check_in": start, "check_out": start + timedelta(hours=hours)}


class TestEnteredLate:
    async def test_a_stay_entered_after_check_out_sends_nothing_at_all(self, world):
        """133 of 172 bookings in production: typed in after the guest left."""
        s = world.add(stay(created_at=entered(datetime(2027, 1, 28, 9, 0)), status="completed"), paid=60000)

        moment = at(datetime(2027, 1, 28, 9, 0))
        while moment < at(datetime(2027, 1, 30, 9, 0)):
            assert await plan(world, moment) == [], moment
            moment += timedelta(minutes=30)
        assert s.booking_id not in {r.booking_id for r in world.rows}

    async def test_a_stay_entered_during_the_stay_gets_only_the_thanks(self, world):
        world.add(stay(created_at=entered(datetime(2027, 1, 25, 18, 0))), paid=60000)

        assert await plan(world, at(datetime(2027, 1, 25, 18, 1))) == []
        assert await plan(world, at(datetime(2027, 1, 27, 12, 30))) == [THANKS]

    async def test_a_stay_entered_a_minute_before_check_in_is_news(self, world):
        world.add(stay(created_at=entered(datetime(2027, 1, 24, 13, 59))), paid=60000)

        assert sorted(await plan(world, at(datetime(2027, 1, 24, 13, 59, 30)))) == sorted([CONFIRMED, ACCESS])


class TestConfirmed:
    @pytest.mark.parametrize(
        "source",
        [
            "direct",  # by hand, or by the deposit's payment: both end confirmed
            "crm",  # through the CRM's API
            "booking",  # by Channex, from Booking.com
            "airbnb",  # by Channex, from Airbnb
        ],
    )
    async def test_every_way_of_confirming_gives_one_message(self, world, source):
        world.add(stay(source=source))

        for minutes in range(0, 120, 30):
            await plan(world, at(datetime(2027, 1, 20, 12, 5)) + timedelta(minutes=minutes))

        assert world.kinds() == [CONFIRMED]

    async def test_a_hold_gets_nothing_until_the_payment_confirms_it(self, world):
        s = world.add(stay(status="pending"))
        assert await plan(world, at(datetime(2027, 1, 20, 12, 5))) == []

        world.change(s, status="confirmed")
        world.paid[s.booking_id] = Decimal("20000")  # the deposit
        assert await plan(world, at(datetime(2027, 1, 20, 12, 10))) == [CONFIRMED]

    async def test_not_after_check_in(self, world):
        world.add(stay(created_at=entered(datetime(2027, 1, 20, 12, 0))))

        assert await plan(world, at(datetime(2027, 1, 24, 14, 0))) == []

    async def test_cancelled_gets_nothing(self, world):
        world.add(stay(status="cancelled"), paid=60000)

        assert await plan(world, at(datetime(2027, 1, 24, 10, 0))) == []


class TestAccess:
    async def test_by_the_night_24_hours_before_check_in(self, world):
        world.add(stay(), paid=60000)

        assert ACCESS not in await plan(world, at(datetime(2027, 1, 23, 13, 59)))
        assert ACCESS in await plan(world, at(datetime(2027, 1, 23, 14, 0)))

    async def test_by_the_hour_1_hour_before(self, world):
        world.add(stay(**hourly(datetime(2027, 1, 24, 15, 0), 3)), paid=60000)

        assert ACCESS not in await plan(world, at(datetime(2027, 1, 24, 13, 59)))
        assert ACCESS in await plan(world, at(datetime(2027, 1, 24, 14, 0)))

    async def test_the_hosts_own_lead_time(self, world):
        world.settings[COMPANY] = CompanySettings(company_id=COMPANY, secrets_lead_hours_daily=48)
        world.add(stay(), paid=60000)

        assert ACCESS in await plan(world, at(datetime(2027, 1, 22, 14, 0)))

    async def test_not_paid_in_full(self, world):
        s = world.add(stay(), paid=59999)

        assert ACCESS not in await plan(world, at(datetime(2027, 1, 24, 10, 0)))
        world.paid[s.booking_id] = Decimal("60000")
        assert ACCESS in await plan(world, at(datetime(2027, 1, 24, 10, 1)))

    async def test_not_after_check_out(self, world):
        world.add(stay(), paid=60000)

        assert ACCESS not in await plan(world, at(datetime(2027, 1, 27, 12, 0)))


class TestThanks:
    @pytest.mark.parametrize(
        "check_out, too_early, first",
        [
            # 03:00: the same morning at 10:00.
            (datetime(2027, 1, 27, 3, 0), datetime(2027, 1, 27, 9, 59), datetime(2027, 1, 27, 10, 0)),
            # 23:00: the next morning at 10:00, 11 hours later.
            (datetime(2027, 1, 27, 23, 0), datetime(2027, 1, 28, 9, 59), datetime(2027, 1, 28, 10, 0)),
        ],
    )
    async def test_in_the_hosts_daytime_within_a_day(self, world, check_out, too_early, first):
        world.add(stay(check_out=check_out), paid=60000)

        assert THANKS not in await plan(world, at(too_early))
        assert THANKS in await plan(world, at(first))

    async def test_not_at_night_and_not_a_day_later(self, world):
        world.add(stay(check_out=datetime(2027, 1, 27, 12, 0)), paid=60000)

        assert THANKS not in await plan(world, at(datetime(2027, 1, 27, 21, 0)))
        assert THANKS not in await plan(world, at(datetime(2027, 1, 28, 12, 0)))

    @pytest.mark.parametrize("source", ["airbnb", "booking"])
    async def test_listing_sites_get_no_thanks_but_the_other_two(self, world, source):
        world.add(stay(source=source), paid=60000)

        await plan(world, at(datetime(2027, 1, 20, 12, 5)))
        await plan(world, at(datetime(2027, 1, 23, 14, 0)))
        await plan(world, at(datetime(2027, 1, 27, 12, 0)))

        assert world.kinds() == [CONFIRMED, ACCESS]

    async def test_cancelled_gets_no_thanks(self, world):
        world.add(stay(status="cancelled"))

        assert await plan(world, at(datetime(2027, 1, 27, 12, 0))) == []


class TestHostsClock:
    async def test_almaty_past_midnight_while_utc_is_still_yesterday(self, world):
        # An hourly stay from 00:30: confirmed news until 00:30 Almaty, while UTC is still the 23rd.
        world.add(stay(**hourly(datetime(2027, 1, 24, 0, 30), 2), created_at=entered(datetime(2027, 1, 23, 20, 0))))

        late = at(datetime(2027, 1, 24, 0, 31))
        assert late.astimezone(timezone.utc).day == 23
        assert await plan(world, late) == []
        assert await plan(world, at(datetime(2027, 1, 24, 0, 29))) == [CONFIRMED]

    async def test_the_thanks_wait_for_10_almaty_not_10_utc(self, world):
        world.add(stay(check_out=datetime(2027, 1, 27, 23, 0)), paid=60000)

        # 00:30 UTC is early morning in Almaty.
        assert THANKS not in await plan(world, datetime(2027, 1, 28, 0, 30, tzinfo=timezone.utc))
        assert THANKS in await plan(world, at(datetime(2027, 1, 28, 10, 0)))

    async def test_a_host_in_another_zone_by_its_own_clock(self, world):
        world.settings[COMPANY] = CompanySettings(company_id=COMPANY, time_zone="Europe/Moscow")
        world.add(stay(check_out=datetime(2027, 1, 27, 23, 0)), paid=60000)

        assert THANKS not in await plan(world, at(datetime(2027, 1, 28, 9, 59), MOSCOW))
        assert THANKS in await plan(world, at(datetime(2027, 1, 28, 10, 0), MOSCOW))

    def test_today_and_tomorrow_follow_the_hosts_date(self):
        s = stay()
        # 00:10 in Almaty on the 24th is the 23rd in UTC: the check-in is today.
        assert "Сегодня с 14:00 вас ждёт" in render(ACCESS, s, datetime(2027, 1, 24, 0, 10))
        assert "Завтра, 24 января, с 14:00 вас ждёт" in render(ACCESS, s, datetime(2027, 1, 23, 23, 50))


class TestSending:
    @pytest.mark.parametrize("accepts, invited", [(True, True), (False, False), (None, False)])
    async def test_the_thanks_invite_only_where_the_host_accepts_invited_guests_now(self, world, accepts, invited):
        s = world.add(stay())
        await plan(world, at(datetime(2027, 1, 28, 10, 0)))
        world.rows = [r for r in world.rows if r.kind == THANKS]
        # Planned with the host not accepting; read again at the send.
        if accepts is not None:
            world.settings[COMPANY] = CompanySettings(company_id=COMPANY, accepts_referrals=accepts)

        outgoing = await next_to_send(world, at(datetime(2027, 1, 28, 10, 1)))

        assert ("Пригласите друга" in outgoing.text) is invited
        assert (outgoing.markup is not None) is invited
        assert s.booking_id == outgoing.message.booking_id

    async def test_cancelled_between_planning_and_sending_is_deleted(self, world):
        s = world.add(stay())
        await plan(world, at(datetime(2027, 1, 20, 12, 5)))
        world.change(s, status="cancelled")

        outgoing = await next_to_send(world, at(datetime(2027, 1, 20, 12, 6)))

        assert outgoing.text == "" and world.rows == []

    async def test_refunded_between_planning_and_sending_is_deleted(self, world):
        s = world.add(stay(created_at=entered(datetime(2027, 1, 23, 12, 0))), paid=60000)
        await plan(world, at(datetime(2027, 1, 23, 14, 0)))
        world.rows = [r for r in world.rows if r.kind == ACCESS]
        world.paid[s.booking_id] = Decimal("0")

        outgoing = await next_to_send(world, at(datetime(2027, 1, 23, 14, 1)))

        assert outgoing.text == "" and world.rows == []

    async def test_dates_moved_after_confirmed_the_next_message_has_the_new_ones(self, world):
        s = world.add(stay(), paid=60000)
        await plan(world, at(datetime(2027, 1, 20, 12, 5)))
        first = at(datetime(2027, 1, 20, 12, 5))
        await service(world).sent((await next_to_send(world, first)).message, first)

        world.change(s, check_in=datetime(2027, 2, 3, 14, 0), check_out=datetime(2027, 2, 5, 12, 0))
        assert await plan(world, at(datetime(2027, 1, 21, 12, 0))) == [CONFIRMED], "no second «confirmed»"
        await plan(world, at(datetime(2027, 1, 23, 14, 0)))
        assert ACCESS not in world.kinds(), "not on the old dates"

        await plan(world, at(datetime(2027, 2, 2, 14, 0)))
        outgoing = await next_to_send(world, at(datetime(2027, 2, 2, 14, 0)))
        assert outgoing.message.kind == ACCESS and "Завтра, 3 февраля, с 14:00 вас ждёт" in outgoing.text

    async def test_dates_moved_between_planning_and_sending_use_the_fresh_ones(self, world):
        s = world.add(stay())
        await plan(world, at(datetime(2027, 1, 20, 12, 5)))
        world.change(s, check_in=datetime(2027, 2, 3, 14, 0), check_out=datetime(2027, 2, 5, 12, 0))

        outgoing = await next_to_send(world, at(datetime(2027, 1, 20, 12, 6)))

        assert "3–5 февраля, 2 ночи" in outgoing.text

    async def test_a_blocked_or_moved_account_is_deleted(self, world):
        world.add(stay())
        await plan(world, at(datetime(2027, 1, 20, 12, 5)))
        world.blocked[ACCOUNT] = datetime(2027, 1, 20, 7, 0)  # the fresh read finds no linked account

        outgoing = await next_to_send(world, at(datetime(2027, 1, 20, 12, 6)))

        assert outgoing.text == "" and world.rows == []


class TestLinking:
    async def test_what_is_due_at_linking_is_skipped_and_the_next_event_comes(self, world):
        s = world.add(stay())

        await service(world).skip_due(PHONE, at(datetime(2027, 1, 21, 9, 0)))
        assert world.kinds(MessageStatus.SKIPPED) == [CONFIRMED]

        world.paid[s.booking_id] = Decimal("60000")
        await plan(world, at(datetime(2027, 1, 23, 14, 0)))
        assert world.kinds(MessageStatus.PENDING) == [ACCESS]

    async def test_another_number_is_not_touched(self, world):
        world.add(stay())

        await service(world).skip_due("+77001112233", at(datetime(2027, 1, 21, 9, 0)))

        assert world.rows == []


class FakeSession:
    def __init__(self, log: list[str]) -> None:
        self._log = log

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def commit(self):
        self._log.append("commit")

    async def rollback(self):
        self._log.append("rollback")

    def begin_nested(self):
        return FakeSavepoint(self._log)


class FakeSavepoint:
    def __init__(self, log: list[str]) -> None:
        self._log = log

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, *exc):
        if exc_type is not None:
            self._log.append("rollback to savepoint")
        return False


class FakeBot:
    """Telegram's chat: what is in it now (`chat`), and every call made (`calls`)."""

    def __init__(self, *errors: Exception, configured: bool = True, clean_errors: list | None = None) -> None:
        self.errors = list(errors)
        self.clean_errors = list(clean_errors or [])
        self.sent: list[tuple[str, str, dict | None]] = []
        self.is_configured = configured
        self.chat: dict[int, str] = {}
        self.calls: list[tuple] = []
        self.sent_at: dict[int, datetime] = {}
        self.now: datetime | None = None

    async def send_message(self, to, text, *, reply_markup=None):
        if self.errors:
            raise self.errors.pop(0)
        self.sent.append((to, text, reply_markup))
        message_id = 100 + len(self.sent)
        self.chat[message_id] = text
        self.sent_at[message_id] = self.now
        self.calls.append(("send", text.split("\n")[0]))
        return SentMessage(provider_message_id=str(message_id))

    async def delete_message(self, chat_id, message_id):
        self.calls.append(("delete", message_id))
        if self.clean_errors:
            raise self.clean_errors.pop(0)
        if self.now and self.sent_at.get(message_id) and self.now - self.sent_at[message_id] >= timedelta(hours=48):
            return False
        self.chat.pop(message_id, None)
        return True

    async def edit_message_text(self, chat_id, message_id, text, *, reply_markup):
        self.calls.append(("edit", message_id))
        if self.clean_errors:
            raise self.clean_errors.pop(0)
        assert reply_markup == {"inline_keyboard": []}, "the shortened message keeps no button"
        self.chat[message_id] = text


@pytest.fixture
def round_(world, monkeypatch):
    log: list[str] = []
    monkeypatch.setattr(guest_message_worker, "build_guest_messages", lambda _session: service(world))

    async def run(bot: FakeBot, moment: datetime):
        bot.now = moment
        return await guest_message_worker.run_once(lambda: FakeSession(log), bot, moment)

    run.log = log
    return run


class TestRound:
    async def test_plans_and_sends_with_the_button_to_the_booking(self, world, round_):
        world.add(stay())
        bot = FakeBot()

        await round_(bot, at(datetime(2027, 1, 20, 12, 5)))

        (chat, text, keyboard), = bot.sent
        assert chat == "10" and text.startswith("<b>Бронь подтверждена</b>")
        assert keyboard["inline_keyboard"][0][0]["web_app"]["url"] == f"{APP_URL}?go=%2Fg%2F{CODE}"
        assert world.rows[0].status == MessageStatus.SENT and world.rows[0].sent_at is not None

    async def test_sent_once_over_many_rounds(self, world, round_):
        world.add(stay())
        bot = FakeBot()

        for minutes in range(5):
            await round_(bot, at(datetime(2027, 1, 20, 12, 5 + minutes)))

        assert len(bot.sent) == 1

    async def test_the_bot_off_does_nothing(self, world, round_):
        world.add(stay())

        assert await round_(FakeBot(configured=False), at(datetime(2027, 1, 20, 12, 5))) is None

        assert world.rows == [] and round_.log == []

    async def test_429_stops_the_round_and_leaves_the_row(self, world, round_):
        world.add(stay())
        world.add(stay(account_id=ACCOUNT))
        bot = FakeBot(ProviderRetryAfter("429", 17))

        assert await round_(bot, at(datetime(2027, 1, 20, 12, 5))) == 17

        assert bot.sent == [], "the second row waits too"
        assert [(r.status, r.attempts) for r in world.rows] == [(MessageStatus.PENDING, 0)] * 2
        assert round_.log[-1] == "rollback"

    async def test_403_fails_the_row_blocks_the_account_and_its_other_rows_are_not_sent(self, world, round_):
        world.add(stay())
        world.add(stay())
        bot = FakeBot(ProviderBlocked("403"))

        await round_(bot, at(datetime(2027, 1, 20, 12, 5)))

        assert bot.sent == []
        assert ACCOUNT in world.blocked
        assert [r.status for r in world.rows] == [MessageStatus.FAILED], "the other row is gone, not sent"
        await round_(FakeBot(), at(datetime(2027, 1, 20, 12, 10)))
        assert len(world.rows) == 1, "a blocked account is not planned again"

    async def test_six_failures_give_up_with_the_outbox_backoff(self, world, round_, caplog):
        world.add(stay())
        bot = FakeBot(*[ProviderError("Telegram returned 502: bad gateway")] * 6)
        caplog.set_level(logging.DEBUG)

        moment = at(datetime(2027, 1, 20, 12, 5))
        waits = []
        for _ in range(6):
            await round_(bot, moment)
            row = world.rows[0]
            if row.next_attempt_at:
                waits.append(row.next_attempt_at - moment.astimezone(timezone.utc).replace(tzinfo=None))
                moment = row.next_attempt_at.replace(tzinfo=timezone.utc)

        row = world.rows[0]
        assert (row.status, row.attempts) == (MessageStatus.FAILED, 6)
        assert waits == [timedelta(minutes=m) for m in (1, 2, 4, 8, 16)]
        assert bot.sent == []
        assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []
        logged = " ".join(r.getMessage() for r in caplog.records)
        assert PHONE not in logged and "Бронь" not in logged and "Есентай" not in logged

    async def test_a_retry_whose_event_ended_meanwhile_is_deleted(self, world, round_):
        s = world.add(stay())
        await round_(FakeBot(ProviderError("Telegram returned 500: oops")), at(datetime(2027, 1, 20, 12, 5)))
        world.change(s, status="cancelled")

        bot = FakeBot()
        await round_(bot, at(datetime(2027, 1, 20, 12, 7)))

        assert bot.sent == [] and world.rows == []

    async def test_refunded_between_planning_and_sending_then_paid_again_gives_one_access(self, world, round_):
        s = world.add(stay(created_at=entered(datetime(2027, 1, 23, 12, 0))), paid=60000)
        await service(world).plan(at(datetime(2027, 1, 23, 14, 0)))
        world.rows = [r for r in world.rows if r.kind == ACCESS]
        world.paid[s.booking_id] = Decimal("0")
        bot = FakeBot()

        await round_(bot, at(datetime(2027, 1, 23, 14, 1)))
        assert ACCESS not in world.kinds(), "deleted, nothing sent"
        assert not any(text.startswith("<b>Адрес и вход</b>") for _, text, _ in bot.sent)

        world.paid[s.booking_id] = Decimal("60000")
        for minute in (30, 31, 32):
            await round_(bot, at(datetime(2027, 1, 23, 18, minute)))

        access = [text for _, text, _ in bot.sent if text.startswith("<b>Адрес и вход</b>")]
        assert len(access) == 1

    async def test_a_thanks_planned_at_20_59_and_looked_at_after_21_comes_at_10_once(self, world, round_):
        world.add(stay(check_out=datetime(2027, 1, 27, 12, 0)), paid=60000)
        await service(world).plan(at(datetime(2027, 1, 27, 20, 59)))
        world.rows = [r for r in world.rows if r.kind == THANKS]
        bot = FakeBot()

        for local in (datetime(2027, 1, 27, 21, 0), datetime(2027, 1, 28, 3, 0), datetime(2027, 1, 28, 9, 59)):
            await round_(bot, at(local))
        assert bot.sent == []

        for minute in (0, 1, 2):
            await round_(bot, at(datetime(2027, 1, 28, 10, minute)))
        assert len(bot.sent) == 1 and bot.sent[0][1].startswith("<b>Спасибо</b>")

    async def test_the_number_changed_to_another_linked_guest_the_second_gets_it(self, world, round_):
        s = world.add(stay())
        await service(world).plan(at(datetime(2027, 1, 20, 12, 5)))
        world.change(s, account_id=OTHER_ACCOUNT, telegram_id=20)
        bot = FakeBot()

        for minute in (6, 7, 8):
            await round_(bot, at(datetime(2027, 1, 20, 12, minute)))

        assert [chat for chat, _, _ in bot.sent] == ["20"]
        assert [(r.account_id, r.status) for r in world.rows] == [(OTHER_ACCOUNT, MessageStatus.SENT)]

    async def test_an_event_due_at_linking_never_comes(self, world, round_):
        world.add(stay())
        await service(world).skip_due(PHONE, at(datetime(2027, 1, 21, 9, 0)))
        bot = FakeBot()

        for hour in (9, 10, 11):
            await round_(bot, at(datetime(2027, 1, 21, hour, 1)))

        assert bot.sent == [] and world.kinds(MessageStatus.SKIPPED) == [CONFIRMED]

    async def test_an_unknown_error_keeps_only_its_type(self, world, round_):
        world.add(stay())

        bot = FakeBot(RuntimeError("https://api.telegram.org/bot123:SECRET/sendMessage"))
        await round_(bot, at(datetime(2027, 1, 20, 12, 5)))

        assert world.rows[0].error == "RuntimeError"

    async def test_a_row_that_cannot_be_prepared_backs_off_and_the_others_still_go(
        self, world, round_, monkeypatch, caplog
    ):
        broken = world.add(stay())
        world.add(stay(account_id=OTHER_ACCOUNT, telegram_id=20))
        later = dict(check_in=datetime(2027, 2, 3, 14, 0), check_out=datetime(2027, 2, 5, 12, 0))
        world.add(stay(account_id=OTHER_ACCOUNT, telegram_id=20, **later))
        real_render = guest_messages.render

        def render(kind, s, *args):
            if s.booking_id == broken.booking_id:
                raise KeyError(PHONE)  # its words never reach the row nor the log
            return real_render(kind, s, *args)

        monkeypatch.setattr(guest_messages, "render", render)
        caplog.set_level(logging.DEBUG)
        bot = FakeBot()

        moment = at(datetime(2027, 1, 20, 12, 5))
        await round_(bot, moment)

        assert [chat for chat, _, _ in bot.sent] == ["20", "20"], "the two good rows go in the same round"
        (row,) = [r for r in world.rows if r.booking_id == broken.booking_id]
        assert (row.status, row.attempts, row.error) == (MessageStatus.PENDING, 1, "KeyError"), "claimed once"
        assert "rollback to savepoint" in round_.log

        for _ in range(5):
            moment = row.next_attempt_at.replace(tzinfo=timezone.utc)
            await round_(bot, moment)
            (row,) = [r for r in world.rows if r.booking_id == broken.booking_id]
        assert (row.status, row.attempts) == (MessageStatus.FAILED, 6)
        await round_(bot, moment + timedelta(hours=1))

        errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert len(errors) == 6, "one line per attempt, none after the last"
        assert all(str(row.id) in e and "KeyError" in e and PHONE not in e for e in errors)
        assert len(bot.sent) == 2

    async def test_a_planning_failure_still_sends_what_was_queued(self, world, round_, monkeypatch, caplog):
        world.add(stay())
        await service(world).plan(at(datetime(2027, 1, 20, 12, 5)))

        async def broken(now, phone=None):
            raise RuntimeError(PHONE)

        monkeypatch.setattr(world, "stays_to_plan", broken)
        bot = FakeBot()

        await round_(bot, at(datetime(2027, 1, 20, 12, 6)))

        assert [chat for chat, _, _ in bot.sent] == ["10"]
        assert round_.log[0] == "rollback"
        errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert errors == ["Guest messages: planning failed: RuntimeError"]

    async def test_one_stay_that_breaks_planning_does_not_hold_the_others(self, world, caplog):
        elsewhere = uuid.uuid4()
        world.settings[elsewhere] = CompanySettings(company_id=elsewhere, time_zone="Nowhere/Atlantis")
        bad = world.add(stay(company_id=elsewhere))
        good = world.add(stay())

        await plan(world, at(datetime(2027, 1, 20, 12, 5)))

        assert [r.booking_id for r in world.rows] == [good.booking_id]
        (error,) = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert str(bad.booking_id) in error and "ZoneInfoNotFoundError" in error


class Crash(BaseException):
    """The process dies: nothing after it runs."""


class OneAnnouncement:
    """The sending side of an announcement row, without the announcements' tables."""

    def __init__(self) -> None:
        kind = MessageKind.ANNOUNCEMENT
        row = GuestMessage(account_id=ACCOUNT, booking_id=None, kind=kind, announcement_id=uuid.uuid4())
        self.queue = [Outgoing(row, chat_id="10", text="<b>Новость</b>")]
        self.marked: list = []

    async def plan(self, now): ...

    async def finish_announcements(self): ...

    async def remember_photo(self, photo, file_id): ...

    async def claim(self, now):
        return self.queue[0].message if self.queue else None

    async def prepare(self, message, now):
        return self.queue.pop(0)

    async def sent(self, message, now, telegram_message_id=None):
        self.marked.append(telegram_message_id)


class TestOneLiveMessagePerBooking:
    """A booking's message comes as a new one; the booking's older one then leaves the chat."""

    async def test_within_two_days_each_older_one_is_deleted(self, world, round_):
        short = hourly(datetime(2027, 1, 24, 14, 0), 3)
        world.add(stay(**short, created_at=entered(datetime(2027, 1, 23, 12, 0))), paid=60000)
        bot = FakeBot()

        await round_(bot, at(datetime(2027, 1, 23, 12, 5)))
        assert [t.split("\n")[0] for t in bot.chat.values()] == ["<b>Бронь подтверждена</b>"]
        await round_(bot, at(datetime(2027, 1, 24, 13, 0)))
        assert [t.split("\n")[0] for t in bot.chat.values()] == ["<b>Адрес и вход</b>"]
        await round_(bot, at(datetime(2027, 1, 24, 17, 30)))

        assert [t.split("\n")[0] for t in bot.chat.values()] == ["<b>Спасибо</b>"]
        assert bot.calls == [
            ("send", "<b>Бронь подтверждена</b>"),
            ("send", "<b>Адрес и вход</b>"),
            ("delete", 101),
            ("send", "<b>Спасибо</b>"),
            ("delete", 102),
        ], "the new one first, the old one after; each cleaned once"
        ids = {r.kind: r.telegram_message_id for r in world.rows}
        assert ids == {CONFIRMED: None, ACCESS: None, THANKS: 103}

    async def test_over_ten_days_the_older_ones_become_one_short_line(self, world, round_):
        long = dict(check_in=datetime(2027, 1, 24, 14, 0), check_out=datetime(2027, 2, 3, 12, 0))
        world.add(stay(**long, created_at=entered(datetime(2027, 1, 10, 12, 0))), paid=60000)
        bot = FakeBot()

        await round_(bot, at(datetime(2027, 1, 10, 12, 5)))
        await round_(bot, at(datetime(2027, 1, 23, 14, 30)))
        await round_(bot, at(datetime(2027, 2, 3, 12, 30)))

        assert list(bot.chat.values())[:2] == [
            "Бронь подтверждена · 24 января – 3 февраля",
            "Адрес и вход · 24 января – 3 февраля",
        ]
        assert bot.chat[103].startswith("<b>Спасибо</b>")
        assert [c for c in bot.calls if c[0] != "send"] == [("edit", 101), ("edit", 102)], "too old to delete"

    async def test_telegram_refusing_the_delete_shortens_it_instead(self, world, round_):
        world.add(stay(created_at=entered(datetime(2027, 1, 22, 15, 0))), paid=60000)
        bot = FakeBot()
        await round_(bot, at(datetime(2027, 1, 22, 15, 5)))
        bot.sent_at[101] -= timedelta(days=3)  # Telegram's clock says it is older than ours does

        await round_(bot, at(datetime(2027, 1, 23, 14, 30)))

        assert bot.calls[-2:] == [("delete", 101), ("edit", 101)]
        assert bot.chat[101] == "Бронь подтверждена · 24–27 января"

    async def test_two_bookings_do_not_touch_each_others_messages(self, world, round_):
        first = world.add(stay(created_at=entered(datetime(2027, 1, 22, 15, 0))))
        world.add(stay(created_at=entered(datetime(2027, 1, 22, 15, 0))), paid=60000)
        bot = FakeBot()

        await round_(bot, at(datetime(2027, 1, 22, 15, 5)))
        await round_(bot, at(datetime(2027, 1, 23, 14, 30)))

        titles = sorted(t.split("\n")[0] for t in bot.chat.values())
        assert titles == ["<b>Адрес и вход</b>", "<b>Бронь подтверждена</b>"]
        kept = [r for r in world.rows if r.booking_id == first.booking_id]
        assert [(r.kind, r.telegram_message_id is not None) for r in kept] == [(CONFIRMED, True)]

    async def test_another_accounts_row_of_the_booking_is_left_in_its_chat(self, world, round_):
        s = world.add(stay(created_at=entered(datetime(2027, 1, 22, 15, 0))), paid=60000)
        bot = FakeBot()
        await round_(bot, at(datetime(2027, 1, 22, 15, 5)))
        world.change(s, account_id=OTHER_ACCOUNT, telegram_id=20)

        await round_(bot, at(datetime(2027, 1, 23, 14, 30)))

        assert [c for c in bot.calls if c[0] != "send"] == []

    async def test_a_failed_cleaning_is_logged_at_info_and_the_round_goes_on(self, world, round_, caplog):
        world.add(stay(created_at=entered(datetime(2027, 1, 22, 15, 0))), paid=60000)
        world.add(stay(account_id=OTHER_ACCOUNT, telegram_id=20, created_at=entered(datetime(2027, 1, 23, 14, 0))))
        bot = FakeBot(clean_errors=[ProviderError("Telegram returned 502: bad gateway")])
        await round_(bot, at(datetime(2027, 1, 22, 15, 5)))
        caplog.set_level(logging.DEBUG)

        for minute in (30, 31, 32):
            await round_(bot, at(datetime(2027, 1, 23, 14, minute)))

        texts_sent = [text.split("\n")[0] for _, text, _ in bot.sent]
        assert texts_sent.count("<b>Адрес и вход</b>") == 1, "never sent again"
        assert ("20", "<b>Бронь подтверждена</b>") in [(to, t.split("\n")[0]) for to, t, _ in bot.sent]
        assert 101 in bot.chat, "one message too many, never none"
        assert [r for r in caplog.records if r.levelno >= logging.WARNING] == []
        assert any("stays in the chat" in r.getMessage() for r in caplog.records)

    async def test_a_crash_between_sending_and_cleaning_keeps_both(self, world, round_, monkeypatch):
        world.add(stay(created_at=entered(datetime(2027, 1, 22, 15, 0))), paid=60000)
        bot = FakeBot()
        await round_(bot, at(datetime(2027, 1, 22, 15, 5)))

        async def crash(*args, **kwargs):
            raise Crash

        with monkeypatch.context() as m:
            m.setattr(guest_message_worker, "_clean_older", crash)
            with pytest.raises(Crash):
                await round_(bot, at(datetime(2027, 1, 23, 14, 30)))
        for minute in (31, 32):
            await round_(bot, at(datetime(2027, 1, 23, 14, minute)))

        assert [t.split("\n")[0] for t in bot.chat.values()] == ["<b>Бронь подтверждена</b>", "<b>Адрес и вход</b>"]
        assert len(bot.sent) == 2

    async def test_an_announcement_is_neither_merged_nor_cleaned(self, monkeypatch):
        announcement = OneAnnouncement()
        monkeypatch.setattr(guest_message_worker, "build_guest_messages", lambda _session: announcement)
        bot = FakeBot()

        await guest_message_worker.run_once(lambda: FakeSession([]), bot, at(datetime(2027, 1, 22, 15, 5)))

        assert bot.calls == [("send", "<b>Новость</b>")]
        assert announcement.marked == [None], "no id kept: nothing will ever clean it"

    async def test_a_new_link_forgets_the_old_chats_ids(self, world):
        row = GuestMessage(account_id=ACCOUNT, booking_id=uuid.uuid4(), kind=CONFIRMED, telegram_message_id=7)
        world.rows.append(row)

        await service(world).forget_chat(ACCOUNT)

        assert world.rows[0].telegram_message_id is None


FLAT = "Уютная студия на Достык с балконом и тихим двором"


def cozy(**changes) -> MessageStay:
    base = dict(flat_name=FLAT, complex_name=None, host="Алтын Хоум", guest_name="Иосиф", has_door_code=True)
    return stay(**{**base, **changes})


class TestTexts:
    def test_confirmed_as_the_owner_approved(self):
        s = cozy(check_in=datetime(2026, 12, 26, 14, 0), check_out=datetime(2026, 12, 28, 12, 0))

        assert render(CONFIRMED, s, datetime(2026, 12, 18, 12, 0)) == (
            "<b>Бронь подтверждена</b>\n\n"
            "Здравствуйте, Иосиф! Вас ждёт «Уютная студия на Достык с балконом и тихим двором».\n\n"
            "26–28 декабря, 2 ночи\n"
            "Заезд с 14:00, выезд до 12:00\n\n"
            "Адрес и код двери появятся на странице брони после полной оплаты, ближе к заезду. "
            "Я напишу, когда они откроются.\n\n"
            "Вас принимает Алтын Хоум."
        )

    def test_access_as_the_owner_approved(self):
        assert render(ACCESS, cozy(check_in=datetime(2026, 12, 19, 14, 0)), datetime(2026, 12, 18, 12, 0)) == (
            "<b>Адрес и вход</b>\n\n"
            "Завтра, 19 декабря, с 14:00 вас ждёт «Уютная студия на Достык с балконом и тихим двором».\n\n"
            "Адрес, код двери и как заселиться — на странице брони. "
            "Откройте её заранее, чтобы спокойно найти дом и подъезд.\n\n"
            "Не получится войти — напишите со страницы брони, Алтын Хоум поможет."
        )

    def test_thanks_as_the_owner_approved(self):
        text = render(THANKS, cozy(), datetime(2027, 1, 28, 10, 0), invite=True)

        assert text == (
            "<b>Спасибо</b>\n\n"
            "Спасибо, что остановились в «Уютная студия на Достык с балконом и тихим двором». "
            "Алтын Хоум ждёт вас снова.\n\n"
            "Пригласите друга: ему\u00a0— 10\u00a0% на первую бронь в Day, "
            "вам\u00a0— 10\u00a0% за каждого, кто приедет."
        )

    def test_confirmed_without_a_name_has_no_greeting(self):
        for name in ("", "   "):
            text = render(CONFIRMED, cozy(guest_name=name), datetime(2027, 1, 20, 12, 0))
            assert "Здравствуйте" not in text
            assert text.startswith("<b>Бронь подтверждена</b>\n\nВас ждёт «Уютная студия")

    def test_confirmed_without_a_door_code_and_paid_in_full(self):
        text = render(CONFIRMED, cozy(has_door_code=False), datetime(2027, 1, 20, 12, 0), paid_in_full=True)

        assert "Адрес и как заселиться появятся на странице брони ближе к заезду. Я напишу" in text
        assert "после полной оплаты" not in text

    def test_confirmed_with_a_complex_in_the_sentence(self):
        text = render(CONFIRMED, stay(guest_name="Иосиф"), datetime(2027, 1, 20, 12, 0))

        assert "Вас ждёт «2-комнатная у парка», ЖК «Есентай Сити»." in text

    def test_a_flat_name_that_already_has_quotes_is_not_quoted_again(self):
        text = render(CONFIRMED, cozy(flat_name="Студия «Нурлы»"), datetime(2027, 1, 20, 12, 0))

        assert "Вас ждёт Студия «Нурлы»." in text

    def test_confirmed_by_the_hour(self):
        s = cozy(**hourly(datetime(2027, 1, 24, 14, 0), 3))

        assert render(CONFIRMED, s, datetime(2027, 1, 20)) == (
            "<b>Бронь подтверждена</b>\n\n"
            "Здравствуйте, Иосиф! Вас ждёт «Уютная студия на Достык с балконом и тихим двором».\n\n"
            "24 января, 14:00–17:00, 3 часа\n\n"
            "Адрес и код двери появятся на странице брони после полной оплаты, ближе к заезду. "
            "Я напишу, когда они откроются.\n\n"
            "Вас принимает Алтын Хоум."
        )

    def test_confirmed_across_months_and_years(self):
        long = stay(check_in=datetime(2026, 12, 30, 14, 0), check_out=datetime(2027, 1, 2, 12, 0))
        assert "30 декабря – 2 января 2027, 3 ночи" in render(CONFIRMED, long, datetime(2026, 12, 17))
        one = stay(check_out=datetime(2027, 1, 25, 12, 0))
        assert "24–25 января, 1 ночь" in render(CONFIRMED, one, datetime(2027, 1, 20))

    def test_a_name_and_a_host_are_escaped(self):
        s = cozy(guest_name="Тим <b>&", host="Дом <i> & Ко")
        for kind in (CONFIRMED, ACCESS, THANKS):
            text = render(kind, s, datetime(2027, 1, 23, 12, 0))
            assert "<i>" not in text and "Дом &lt;i&gt; &amp; Ко" in text
        assert "Здравствуйте, Тим &lt;b&gt;&amp;!" in render(CONFIRMED, s, datetime(2027, 1, 23, 12, 0))

    def test_access_with_and_without_a_door_code(self):
        tomorrow = datetime(2027, 1, 23, 14, 0)

        assert "Адрес, код двери и как заселиться — на странице брони." in render(ACCESS, cozy(), tomorrow)
        plain = render(ACCESS, cozy(has_door_code=False), tomorrow)
        assert "Адрес и как заселиться — на странице брони. Откройте её заранее" in plain
        assert "код двери" not in plain

    def test_access_today_tomorrow_and_in_several_days(self):
        s = cozy()

        assert "Сегодня с 14:00 вас ждёт «Уютная" in render(ACCESS, s, datetime(2027, 1, 24, 9, 0))
        assert "Завтра, 24 января, с 14:00 вас ждёт «Уютная" in render(ACCESS, s, datetime(2027, 1, 23, 9, 0))
        assert "\n\n24 января с 14:00 вас ждёт «Уютная" in render(ACCESS, s, datetime(2027, 1, 20, 9, 0))

    def test_access_with_a_complex_names_it_after_the_flat(self):
        text = render(ACCESS, stay(), datetime(2027, 1, 23, 9, 0))

        assert "вас ждёт «2-комнатная у парка», ЖК «Есентай Сити»." in text

    def test_access_paid_during_the_stay_has_no_arrival_paragraph_and_no_look_ahead(self):
        text = render(ACCESS, cozy(has_door_code=False), datetime(2027, 1, 25, 10, 0))

        assert text == (
            "<b>Адрес и вход</b>\n\n"
            "Адрес и как заселиться — на странице брони.\n\n"
            "Не получится войти — напишите со страницы брони, Алтын Хоум поможет."
        )
        assert "Откройте её заранее" not in text

    def test_thanks_has_no_invitation_and_no_button_without_invite(self):
        s = stay()

        text = render(THANKS, s, datetime(2027, 1, 28, 10, 0))
        assert text == (
            "<b>Спасибо</b>\n\nСпасибо, что остановились в ЖК «Есентай Сити». Сарыарка Стей ждёт вас снова."
        )
        assert "«2-комнатная у парка»" in render(THANKS, stay(complex_name=None), datetime(2027, 1, 28, 10, 0))
        assert markup(THANKS, s, APP_URL) is None

    @pytest.mark.parametrize("lang", ["ru", "kz", "en"])
    @pytest.mark.parametrize("kind", [CONFIRMED, ACCESS, THANKS])
    @pytest.mark.parametrize("paid", [False, True])
    def test_every_language_fills_every_placeholder(self, lang, kind, paid):
        for s in (stay(language=lang, guest_name="Иосиф", has_door_code=True), stay(language=lang)):
            text = render(kind, s, datetime(2027, 1, 20, 12, 0), invite=True, paid_in_full=paid)
            assert not re.search(r"\{\w*\}", text), text

    def test_the_languages_have_the_same_keys(self):
        for table in (MESSAGES, TEXTS):
            assert set(table["ru"]) == set(table["kz"]) == set(table["en"])

    def test_no_word_for_a_host_the_owner_dislikes(self):
        assert not [v for v in TEXTS["ru"].values() if "хозя" in v.lower()]
        assert not [v for v in MESSAGES["ru"].values() if "хозя" in v.lower()]
        for table in (TEXTS["kz"], MESSAGES["kz"]):
            assert not [v for v in table.values() if "үй иес" in v.lower() or "үй иел" in v.lower()]

    @pytest.mark.parametrize(
        "lang, button, word",
        [
            ("ru", "Пригласить друга", "Пригласите друга"),
            ("kz", "Досты шақыру", "Досыңызды шақырыңыз"),
            ("en", "Invite a friend", "Invite a friend:"),
        ],
    )
    def test_thanks_for_a_host_that_accepts_invited_guests_invites_a_friend(self, lang, button, word):
        s = stay(language=lang)

        text = render(THANKS, s, datetime(2027, 1, 28, 10, 0), invite=True)
        keyboard = markup(THANKS, s, APP_URL, invite=True)

        assert text.count("\n\n") == 2 and word in text.split("\n\n")[2]
        [[only]] = keyboard["inline_keyboard"]
        assert only == {"text": button, "web_app": {"url": f"{APP_URL}?go=%2Fme%2Ffriends"}}

    def test_names_are_html_escaped(self):
        s = stay(flat_name="Loft <b>&", complex_name=None, host="A&B <i>")

        text = render(CONFIRMED, s, datetime(2027, 1, 20))

        assert "Loft &lt;b&gt;&amp;" in text and "A&amp;B &lt;i&gt;" in text

    @pytest.mark.parametrize("lang, word", [("kz", "Бронь расталды"), ("en", "Booking confirmed")])
    def test_the_accounts_language(self, lang, word):
        assert word in render(CONFIRMED, stay(language=lang), datetime(2027, 1, 20))
        assert markup(CONFIRMED, stay(language=lang), APP_URL)["inline_keyboard"][0][0]["text"] == (
            texts.MESSAGES[lang]["open_booking"]
        )

    def test_counted_forms(self):
        assert [texts.counted(n, texts.NIGHTS, "ru") for n in (1, 2, 5, 11, 21, 22)] == [
            "1 ночь", "2 ночи", "5 ночей", "11 ночей", "21 ночь", "22 ночи",
        ]
        assert [texts.counted(n, texts.NIGHTS, "en") for n in (1, 21)] == ["1 night", "21 nights"]

    def test_the_button_opens_the_booking_inside_the_app(self):
        assert open_in_app(APP_URL, f"/g/{CODE}") == f"{APP_URL}?go=%2Fg%2F{CODE}"
        assert open_in_app(APP_URL, None) == APP_URL
        assert open_in_app(APP_URL, "/h?promo=A%20B") == f"{APP_URL}?go=%2Fh%3Fpromo%3DA%2520B"


class TestNothingPrivate:
    """A chat is easy to forward: the code, the address and any phone never go into it."""

    PRIVATE = re.compile(r"\+?\d[\d ()-]{8,}\d|\{(door_code|address|phone|code)\}", re.IGNORECASE)

    def test_no_string_of_the_bot_holds_a_phone_or_a_private_placeholder(self):
        for table in (texts.TEXTS, texts.MESSAGES):
            for lang, words in table.items():
                for key, value in words.items():
                    assert not self.PRIVATE.search(value), (lang, key)

    @pytest.mark.parametrize("lang", texts.LANGUAGES)
    @pytest.mark.parametrize("kind", list(BOOKING_KINDS))
    @pytest.mark.parametrize("door", [True, False])
    def test_no_message_holds_one(self, lang, kind, door):
        s = stay(language=lang, has_door_code=door)
        days = [(20, 0), (23, 14), (24, 13), (28, 10)]
        moments = [datetime(2027, 1, day, hour) for day, hour in days]
        for moment in moments:
            text = render(kind, s, moment)
            assert not self.PRIVATE.search(text)
            assert PHONE not in text and "4821" not in text
