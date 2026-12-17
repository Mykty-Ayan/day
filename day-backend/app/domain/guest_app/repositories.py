from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime

from app.domain.guest_app.entities import GuestAccount


class AccountClash(Exception):
    """Another request took the phone, the Telegram or the referral code a moment ago."""


class GuestAccountRepository(ABC):
    # None of these takes a company_id: an account belongs to a phone number, not to a host.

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
