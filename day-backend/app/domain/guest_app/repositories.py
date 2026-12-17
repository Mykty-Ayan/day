from __future__ import annotations

import uuid
from abc import ABC, abstractmethod
from collections.abc import Sequence
from datetime import datetime

from app.domain.guest_app.entities import GuestAccount, GuestMessage, GuestStay, MessageKind, MessageStay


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
    async def block(self, account_id: uuid.UUID, now: datetime) -> None:
        """Mark the account blocked by its own UPDATE, never by saving a whole entity that may be stale."""


class GuestStayRepository(ABC):
    @abstractmethod
    async def list_for_phone(self, phone: str, now: datetime) -> list[GuestStay]:
        """Stays booked on this exact phone at any host, newest check-out first. Cancelled ones
        and holds whose expiry (naive UTC) is not after `now` are left out."""

    @abstractmethod
    async def covers(self, property_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, str]:
        """Each flat's listing cover, as its pages show it; a flat without one is missing."""


class GuestMessageRepository(ABC):
    # No company_id: a guest's messages follow the phone across every host, as the cabinet does.

    @abstractmethod
    async def stays_to_plan(self, now: datetime, phone: str | None = None) -> list[MessageStay]:
        """Stays of linked, unblocked accounts that a booking message may still be due for:
        not cancelled, not a hold, check-out no earlier than two days before `now` (naive UTC).
        With `phone`, only that account's stays."""

    @abstractmethod
    async def stay(self, booking_id: uuid.UUID, account_id: uuid.UUID) -> MessageStay | None:
        """The stay read afresh for this account; None when the booking, the number on it or
        the account no longer match (moved, blocked, unlinked)."""

    @abstractmethod
    async def planned(self, booking_ids: Sequence[uuid.UUID]) -> set[tuple[uuid.UUID, MessageKind]]:
        """The (booking, kind) pairs that already have a row, in any status."""

    @abstractmethod
    async def add_many(self, messages: Sequence[GuestMessage]) -> None:
        """Insert; a row whose (booking, kind) exists already is left alone."""

    @abstractmethod
    async def claim_next(self, now: datetime) -> GuestMessage | None:
        """Lock one due pending booking message for this transaction, skipping rows another
        transaction holds."""

    @abstractmethod
    async def update(self, message: GuestMessage) -> None: ...

    @abstractmethod
    async def delete(self, message_id: uuid.UUID) -> None: ...
