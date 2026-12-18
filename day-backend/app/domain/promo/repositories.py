from __future__ import annotations

import abc
import uuid
from collections.abc import Sequence
from datetime import datetime

from app.domain.guest_app.entities import GuestAccount
from app.domain.promo.entities import PromoCode
from app.domain.promo.rewards import FriendStay, RewardSpend


class CodeTakenError(Exception):
    """The company already has this code, switched off or not."""


class PromoCodeRepository(abc.ABC):
    @abc.abstractmethod
    async def add(self, promo: PromoCode) -> PromoCode:
        """Raises CodeTakenError, two writers racing for one code included; the caller then rolls back."""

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
        """count_uses for every code of the company that has any, in one query."""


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
    async def spends(self, account_id: uuid.UUID, now: datetime) -> list[RewardSpend]:
        """The bookings that spend the account's rewards: rewards used, a discount above zero,
        neither cancelled nor a hold whose expiry (naive UTC) is not after `now`."""
