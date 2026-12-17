"""Which list a guest's stay is in, and what state it shows: by each host's own clock."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from app.application.guest_app.stays import PAST_LIMIT, ListGuestStaysService
from app.domain.guest_app.entities import GuestStay

PHONE = "+77011234567"
# 23:30 in Almaty (UTC+5) on 17 December is 18:30 UTC.
NOW = datetime(2026, 12, 17, 18, 30, tzinfo=timezone.utc)


def _stay(check_in: datetime, check_out: datetime, **kw) -> GuestStay:
    defaults = dict(
        booking_id=uuid.uuid4(),
        property_id=uuid.uuid4(),
        guest_code="A" * 16,
        rental_mode="daily",
        status="confirmed",
        expires_at=None,
        total_price=Decimal("40000"),
        flat_name="Студия у Арбата",
        complex_name="Нурлы Тау",
        host="Munar",
        host_slug="munar",
        time_zone="Asia/Almaty",
    )
    return GuestStay(check_in=check_in, check_out=check_out, **{**defaults, **kw})


class FakeStays:
    def __init__(self, rows: list[GuestStay], covers: dict | None = None) -> None:
        self.rows = rows
        self._covers = covers or {}
        self.asked: list = []

    async def list_for_phone(self, phone, now):
        self.asked.append((phone, now))
        return sorted(self.rows, key=lambda s: s.check_out, reverse=True)

    async def covers(self, property_ids):
        return {p: u for p, u in self._covers.items() if p in property_ids}


class FakePayments:
    def __init__(self, paid: dict | None = None) -> None:
        self.paid = paid or {}

    async def sum_paid_by_bookings(self, booking_ids):
        return {b: v for b, v in self.paid.items() if b in booking_ids}


async def _list(rows, paid=None, covers=None, now=NOW):
    return await ListGuestStaysService(FakeStays(rows, covers), FakePayments(paid)).execute(PHONE, now)


class TestLists:
    async def test_a_stay_ending_at_midnight_is_past_by_the_hosts_clock_not_by_utc(self):
        # In UTC it is still 18:30 of the 17th; in Almaty the 17th is nearly over.
        ending = _stay(datetime(2026, 12, 16, 14), datetime(2026, 12, 17, 23, 0))
        starting = _stay(datetime(2026, 12, 17, 23, 0), datetime(2026, 12, 18, 12))
        stays = await _list([ending, starting])
        assert [i.stay for i in stays.past] == [ending]
        assert [i.stay for i in stays.current] == [starting]
        assert stays.upcoming == []

    async def test_two_hosts_two_clocks(self):
        # The same wall times: past in Almaty (UTC+5), still ahead in Moscow (UTC+3, 21:30 now).
        almaty = _stay(datetime(2026, 12, 17, 22), datetime(2026, 12, 17, 23), rental_mode="hourly")
        moscow = _stay(
            datetime(2026, 12, 17, 22), datetime(2026, 12, 17, 23), rental_mode="hourly", time_zone="Europe/Moscow"
        )
        stays = await _list([almaty, moscow])
        assert [i.stay for i in stays.past] == [almaty]
        assert [i.stay for i in stays.upcoming] == [moscow]

    async def test_a_guest_who_left_early_is_past(self):
        left = _stay(datetime(2026, 12, 16, 14), datetime(2026, 12, 19, 12), status="checked_out")
        assert [i.stay for i in (await _list([left])).past] == [left]

    async def test_the_lists_are_in_order_and_the_past_is_cut_at_fifty(self):
        old = [
            _stay(datetime(2026, 1, 1) + timedelta(days=3 * n), datetime(2026, 1, 2) + timedelta(days=3 * n))
            for n in range(PAST_LIMIT + 5)
        ]
        later, sooner = (
            _stay(datetime(2027, 2, 1, 14), datetime(2027, 2, 3, 12)),
            _stay(datetime(2027, 1, 1, 14), datetime(2027, 1, 3, 12)),
        )
        paid = {s.booking_id: Decimal("1") for s in old}
        stays = await _list([*old, later, sooner], paid=paid)
        assert [i.stay for i in stays.upcoming] == [sooner, later]
        assert len(stays.past) == PAST_LIMIT
        assert stays.past[0].stay == old[-1], "newest first"
        assert all(i.state == "past" and i.pay_until is None for i in stays.past)


class TestState:
    async def test_a_hold_waits_for_the_deposit_until_the_hosts_time(self):
        hold = _stay(
            datetime(2026, 12, 20, 14), datetime(2026, 12, 22, 12), status="pending",
            expires_at=datetime(2026, 12, 17, 19, 0),  # UTC
        )
        (item,) = (await _list([hold])).upcoming
        assert (item.state, item.pay_until) == ("waiting_deposit", datetime(2026, 12, 18, 0, 0))

    async def test_confirmed_until_paid_in_full_and_a_refund_counts_against(self):
        part = _stay(datetime(2026, 12, 20, 14), datetime(2026, 12, 22, 12))
        full = _stay(datetime(2026, 12, 23, 14), datetime(2026, 12, 25, 12))
        stays = await _list([part, full], paid={part.booking_id: Decimal("10000"), full.booking_id: Decimal("40000")})
        by_id = {i.stay.booking_id: i for i in stays.upcoming}
        assert (by_id[part.booking_id].state, by_id[part.booking_id].left_to_pay) == ("confirmed", Decimal("30000"))
        assert (by_id[full.booking_id].state, by_id[full.booking_id].left_to_pay) == ("paid", Decimal("0"))
        assert by_id[full.booking_id].pay_until is None

    async def test_nights_or_hours(self):
        nightly = _stay(datetime(2026, 12, 20, 14), datetime(2026, 12, 23, 12))
        hourly = _stay(datetime(2026, 12, 20, 14), datetime(2026, 12, 20, 17), rental_mode="hourly")
        stays = await _list([nightly, hourly])
        by_id = {i.stay.booking_id: i for i in stays.upcoming}
        assert (by_id[nightly.booking_id].nights, by_id[nightly.booking_id].hours) == (3, None)
        assert (by_id[hourly.booking_id].nights, by_id[hourly.booking_id].hours) == (None, 3)

    async def test_each_flat_gets_its_cover(self):
        stay = _stay(datetime(2026, 12, 20, 14), datetime(2026, 12, 22, 12))
        (item,) = (await _list([stay], covers={stay.property_id: "https://cdn/x.jpg"})).upcoming
        assert item.photo_url == "https://cdn/x.jpg"

    async def test_the_repository_is_asked_by_utc(self):
        repo = FakeStays([])
        await ListGuestStaysService(repo, FakePayments()).execute(PHONE, NOW)
        assert repo.asked == [(PHONE, datetime(2026, 12, 17, 18, 30))]
