from __future__ import annotations

import uuid
from abc import ABC, abstractmethod
from collections.abc import Sequence
from datetime import datetime

from app.domain.guest_app.entities import GuestAccount, GuestStay


class AccountClash(Exception):
    """Another request took the phone, the Telegram or the referral code a moment ago."""


class GuestAccountRepository(ABC):
    # None of these takes a company_id: an account belongs to a phone number, not to a host.

    @abstractmethod
    async def get_by_id(self, account_id: uuid.UUID) -> GuestAccount | None: ...

    @abstractmethod
    async def get_by_phone(self, phone: str) -> GuestAccount | None: ...

    @abstractmethod
    async def get_by_telegram_id(self, telegram_id: int) -> GuestAccount | None: ...

    @abstractmethod
    async def add(self, account: GuestAccount) -> None:
        """Raises AccountClash when a unique value is taken."""

    @abstractmethod
    async def save(self, account: GuestAccount) -> None:
        """Raises AccountClash when a unique value is taken."""

    @abstractmethod
    async def count_upcoming_bookings(self, phone: str, now: datetime) -> int:
        """Not-cancelled stays of this exact phone, at any host, that end after `now`."""


class GuestStayRepository(ABC):
    @abstractmethod
    async def list_for_phone(self, phone: str, now: datetime) -> list[GuestStay]:
        """Stays booked on this exact phone at any host, newest check-out first. Cancelled ones
        and holds whose expiry (naive UTC) is not after `now` are left out."""

    @abstractmethod
    async def covers(self, property_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, str]:
        """Each flat's listing cover, as its pages show it; a flat without one is missing."""
