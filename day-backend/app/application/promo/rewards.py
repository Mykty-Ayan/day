"""A guest account's rewards for invited friends: what is left, and how many a stay takes."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from app.application.booking.price_calculator import PriceBreakdown
from app.domain.promo.entities import PromoTerms
from app.domain.promo.repositories import RewardRepository
from app.domain.promo.rewards import (
    REWARDS_PER_BOOKING,
    RewardBalance,
    reward_balance,
    reward_given,
    reward_terms,
)


def local_date(utc: datetime, zone: str) -> date:
    """The date a host's clock shows at this naive-UTC moment."""
    return utc.replace(tzinfo=timezone.utc).astimezone(ZoneInfo(zone)).date()


@dataclass(frozen=True)
class Rewards:
    balance: RewardBalance
    # Every friend's stay that counts, those past the limit of ten included.
    friends_came: int


def _clock() -> datetime:
    # Read at every call, so a test can move the day.
    return datetime.utcnow()


class RewardsService:
    def __init__(self, repo: RewardRepository, *, now: Callable[[], datetime] | None = None) -> None:
        self._repo = repo
        self._now = now or _clock

    async def rewards(self, account_id: uuid.UUID, zone: str, *, lock: bool = False) -> Rewards:
        """The account's rewards on today's date in this zone: the host's where they are spent.
        lock: in the transaction of a booking that spends them, so two such bookings count
        one after the other."""
        if lock:
            await self._repo.lock_account(account_id)
        now = self._now()
        earned = await self._earned(account_id, now)
        spent = [(local_date(s.created_at, s.time_zone), s.used) for s in await self._repo.spends(account_id, now)]
        return Rewards(reward_balance(earned, spent, local_date(now, zone)), len(earned))

    async def gave_for(self, account_id: uuid.UUID, check_out: date) -> bool:
        """Whether a friend's stay ending on this day brought the account a reward."""
        return reward_given(await self._earned(account_id, self._now()), check_out)

    async def _earned(self, account_id: uuid.UUID, now: datetime) -> list[date]:
        # A friend's stay counts from the day after the check-out by its own host's clock.
        return [
            s.check_out.date() for s in await self._repo.friend_stays(account_id)
            if local_date(now, s.time_zone) > s.check_out.date()
        ]


async def price_with_rewards(
    calculate: Callable[[PromoTerms | None], Awaitable[PriceBreakdown]], available: int
) -> tuple[PriceBreakdown, int]:
    """The stay's price with the fewest rewards that give the most after the 10 000 cap, and how
    many that is: 0 when there are none, or when the long-stay discount is as big (it then wins)."""
    most = min(available, REWARDS_PER_BOOKING)
    if most == 0:
        return await calculate(None), 0
    price = await calculate(reward_terms(most))
    if price.promo_refusal is not None:
        return price, 0
    for fewer in range(1, most):
        cheaper = await calculate(reward_terms(fewer))
        if cheaper.promo_refusal is None and cheaper.promo_discount == price.promo_discount:
            return cheaper, fewer
    return price, most
