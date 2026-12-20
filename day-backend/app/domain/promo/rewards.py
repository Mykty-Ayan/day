"""A guest's rewards for invited friends (the 0.14.0 plan's section 7). Never stored: counted
from the bookings every time, so a cancelled booking or a refund changes them by itself."""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal

from app.domain.promo.entities import PromoTerms

# 10 % for each friend who came, at most two on one booking, at most 10 000 off it.
REWARD_PERCENT = Decimal("10")
REWARD_MAX_DISCOUNT = Decimal("10000")
REWARDS_PER_BOOKING = 2
# A reward lives from the day after the friend's check-out through this many days after it.
REWARD_DAYS = 365
# A stay brings nothing when this many were already given for check-outs in the REWARD_DAYS before it.
REWARD_LIMIT = 10

_REFUSALS = {
    # No guest token: the rewards are an account's.
    "sign_in": "Sign in to use your discount",
    # The booking's number is not the account's.
    "other_number": "The discount is for a booking on your own number",
    # The host does not take invited guests, so it pays no rewards either.
    "not_accepted": "This host does not give the discount for friends",
    "none_left": "No discount for friends is left",
    # Rewards and a promo code on one booking.
    "with_promo": "The discount for friends does not go with a promo code",
}


class RewardsRefusedError(ValueError):
    """Rewards that cannot go on this booking: it is refused, never made without the discount."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(_REFUSALS[reason])


def reward_terms(used: int) -> PromoTerms:
    """What `used` rewards give a booking. No code: the guest named none."""
    return PromoTerms(
        code="", discount_percent=REWARD_PERCENT * used, kind="reward", max_discount=REWARD_MAX_DISCOUNT
    )


@dataclass(frozen=True)
class FriendStay:
    """A stay of an invited friend that counts so far, as the database tells it."""

    # The host's local time, as every stay's.
    check_out: datetime
    # The host's zone: the stay counts once the host's own date is past the check-out's.
    time_zone: str


@dataclass(frozen=True)
class InvitedStay:
    """A friend's stay, as the bot's message about the reward sees it: no name, flat or sum."""

    booking_id: uuid.UUID
    # The guest account that invited the friend.
    account_id: uuid.UUID
    # The host's local time.
    check_out: datetime
    # Naive UTC: when the booking was entered into Day.
    created_at: datetime
    time_zone: str


@dataclass(frozen=True)
class RewardSpend:
    """A booking that spends rewards, as the database tells it."""

    # Naive UTC: when the booking was made.
    created_at: datetime
    # The host's zone: the spend is dated by the host's own date.
    time_zone: str
    used: int


@dataclass(frozen=True)
class RewardBalance:
    available: int
    # The last day of the reward that burns out first; None without any.
    burns_at: date | None
    # Ten were given for check-outs in the REWARD_DAYS up to today: a friend leaving today brings nothing.
    limit_reached: bool


def _last_day(check_out: date) -> date:
    return check_out + timedelta(days=REWARD_DAYS)


def _alive(check_out: date, day: date) -> bool:
    return check_out < day <= _last_day(check_out)


def _in_window(earlier: date, check_out: date) -> bool:
    return check_out - timedelta(days=REWARD_DAYS) <= earlier <= check_out


def _given(earned: Iterable[date]) -> list[date]:
    """The check-outs that brought a reward: each one finding fewer than ten given in the REWARD_DAYS before it."""
    given: list[date] = []
    for check_out in sorted(earned):
        if sum(1 for g in given if _in_window(g, check_out)) < REWARD_LIMIT:
            given.append(check_out)
    return given


def reward_given(earned: Iterable[date], check_out: date) -> bool:
    """Whether a friend's stay ending on `check_out` (one of `earned`) brought a reward, spent or burnt since
    or not. Stays ending on one day are one date here: when only one of them fitted under the limit, both
    answer yes (the tenth and the eleventh friend leaving on the same day)."""
    return check_out in _given(earned)


def reward_balance(earned: Iterable[date], spent: Iterable[tuple[date, int]], today: date) -> RewardBalance:
    """earned: the check-out date of each friend's stay that counts. spent: the local date each
    booking that spends rewards was made on, and how many it used. Every spend takes the oldest
    rewards alive on its own date; one that finds fewer (a friend's money was returned after it)
    takes what there is and leaves no debt."""
    given = _given(earned)
    left = list(given)
    for made, used in sorted(spent):
        for check_out in [d for d in left if _alive(d, made)][:used]:
            left.remove(check_out)
    available = [d for d in left if _alive(d, today)]
    return RewardBalance(
        available=len(available),
        burns_at=_last_day(available[0]) if available else None,
        limit_reached=sum(1 for g in given if _in_window(g, today)) >= REWARD_LIMIT,
    )
