from __future__ import annotations

import abc
import uuid
from collections.abc import Sequence
from datetime import datetime

from app.domain.guest_app.entities import GuestAccount
from app.domain.promo.entities import DayCodeHost, PromoCode
from app.domain.promo.rewards import FriendStay, InvitedStay, RewardSpend


class CodeTakenError(Exception):
    """The company already has this code, switched off or not, or a Day code has it; for a Day
    code, any host's code, another Day code or a guest's personal code has it."""


class PromoCodeRepository(abc.ABC):
    # The host's methods take a company_id and never see a Day code; the Day code's methods
    # (*_day*) see Day codes only, so either kind's id is "not found" in the other's.

    @abc.abstractmethod
    async def add(self, promo: PromoCode) -> PromoCode:
        """A host's code. Raises CodeTakenError, two writers racing for one code included; the
        caller then rolls back."""

    @abc.abstractmethod
    async def get(self, company_id: uuid.UUID, promo_id: uuid.UUID) -> PromoCode | None: ...

    @abc.abstractmethod
    async def list(self, company_id: uuid.UUID, *, include_inactive: bool = False) -> Sequence[PromoCode]:
        """Newest first."""

    @abc.abstractmethod
    async def update(self, promo: PromoCode) -> PromoCode: ...

    @abc.abstractmethod
    async def get_by_code(self, company_id: uuid.UUID, code: str, *, lock: bool = False) -> PromoCode | None:
        """By the normalised code. lock holds the row to the end of the transaction, so two bookings
        racing for the last use count one after the other."""

    @abc.abstractmethod
    async def count_uses(
        self, company_id: uuid.UUID, promo_id: uuid.UUID, *, guest_ids: Sequence[uuid.UUID] | None = None
    ) -> int:
        """Bookings with the code that are not cancelled; only these guests' when guest_ids is given."""

    @abc.abstractmethod
    async def uses_by_code(self, company_id: uuid.UUID) -> dict[uuid.UUID, int]:
        """count_uses for every code of the company that has any, in one query; Day codes left out."""

    @abc.abstractmethod
    async def add_day(self, promo: PromoCode) -> PromoCode:
        """A Day code. Raises CodeTakenError as add does; the caller then rolls back."""

    @abc.abstractmethod
    async def get_day(self, promo_id: uuid.UUID) -> PromoCode | None: ...

    @abc.abstractmethod
    async def list_day(self) -> Sequence[PromoCode]:
        """Every Day code, switched off ones included, newest first."""

    @abc.abstractmethod
    async def set_day_active(self, promo_id: uuid.UUID, is_active: bool) -> PromoCode | None:
        """Switch a Day code off or on: its terms never change after it is made. None: no such code."""

    @abc.abstractmethod
    async def get_day_by_code(self, code: str, *, lock: bool = False) -> PromoCode | None:
        """By the normalised code; lock as get_by_code."""

    @abc.abstractmethod
    async def day_name_taken(self, code: str) -> bool:
        """Whether a Day code has this name. Holds the name to the end of the transaction, so a
        Day code named at the same moment sees what the caller writes."""

    @abc.abstractmethod
    async def join_day(self, promo_id: uuid.UUID, company_id: uuid.UUID, user_id: uuid.UUID, now: datetime) -> bool:
        """The company takes part from `now` (naive UTC), agreed by this user; joining again after
        leaving overwrites who and when. False: no such Day code."""

    @abc.abstractmethod
    async def leave_day(self, promo_id: uuid.UUID, company_id: uuid.UUID, now: datetime) -> None:
        """The company no longer takes part from `now`; its bookings with the code stay."""

    @abc.abstractmethod
    async def day_hosts(self, promo_id: uuid.UUID) -> list[DayCodeHost]:
        """Every company that joined the code, those that left included, first joined first."""

    @abc.abstractmethod
    async def takes_part(self, promo_id: uuid.UUID, company_id: uuid.UUID, *, lock: bool = False) -> bool:
        """Joined and not left. lock reads the row FOR SHARE to the end of the transaction, so a
        booking with the code and the host's leaving go one after the other."""

    @abc.abstractmethod
    async def count_day_uses(self, promo_id: uuid.UUID, *, now: datetime, phone: str | None = None) -> int:
        """Bookings with the Day code at every host that are neither cancelled nor a hold whose
        expiry (naive UTC) is not after `now`; only this exact E.164 number's when phone is given."""

    @abc.abstractmethod
    async def day_uses_by_company(self, promo_id: uuid.UUID, *, now: datetime) -> dict[uuid.UUID, int]:
        """What count_day_uses counts, by the company the booking is at: the hosts' numbers add up to the total."""


class FriendCodeRepository(abc.ABC):
    """What a guest's personal code needs to know across every host: no company_id here, a guest
    account and a first booking in Day belong to a phone number, not to a host."""

    @abc.abstractmethod
    async def inviter(self, code: str) -> GuestAccount | None:
        """The account whose personal code this is (normalised)."""

    @abc.abstractmethod
    async def lock_phone(self, phone: str) -> None:
        """Hold the number to the end of the transaction, so two bookings with a friend's code
        on it check "first booking" one after the other."""

    @abc.abstractmethod
    async def has_booked(self, phone: str, now: datetime) -> bool:
        """Whether this exact E.164 number has a booking at any host, by the night or the hour,
        that is neither cancelled nor a hold whose expiry (naive UTC) is not after `now`."""


class RewardRepository(abc.ABC):
    """A guest's friends and spent rewards across every host: no company_id here, the rewards
    belong to the guest account, and any host that accepts invited guests may pay them."""

    @abc.abstractmethod
    async def lock_account(self, account_id: uuid.UUID) -> None:
        """Hold the account to the end of the transaction, so two bookings spending its rewards
        count them one after the other."""

    @abc.abstractmethod
    async def friend_stays(self, account_id: uuid.UUID) -> list[FriendStay]:
        """The stays the account invited that are neither cancelled nor a pending hold, priced
        above zero and paid in full (payments minus refunds), whenever they end."""

    @abc.abstractmethod
    async def stays_to_notice(self, since: datetime, booking_id: uuid.UUID | None = None) -> list[InvitedStay]:
        """Friends' stays that count as friend_stays does, ending after `since`, of accounts the bot may write
        to about their reward: linked, not blocked, not off the news. With `booking_id`, that stay only."""

    @abc.abstractmethod
    async def invited_stays(self, account_id: uuid.UUID, since: datetime) -> list[InvitedStay]:
        """Every stay the account invited that ends after `since`, counting or not."""

    @abc.abstractmethod
    async def spends(self, account_id: uuid.UUID, now: datetime) -> list[RewardSpend]:
        """The bookings that spend the account's rewards: rewards used, a discount above zero,
        neither cancelled nor a hold whose expiry (naive UTC) is not after `now`."""
