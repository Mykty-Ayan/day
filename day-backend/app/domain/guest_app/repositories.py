from __future__ import annotations

import uuid
from abc import ABC, abstractmethod
from collections.abc import Sequence
from datetime import datetime

from app.domain.guest_app.entities import (
    Announcement,
    AnnouncementCounts,
    GuestAccount,
    GuestMessage,
    GuestStay,
    HostTarget,
    MessageKind,
    MessageStay,
    PromoOption,
)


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
        """Lock one due pending message for this transaction, skipping rows another transaction
        holds: a booking's first, an announcement's only when no booking's is due."""

    @abstractmethod
    async def update(self, message: GuestMessage) -> None: ...

    @abstractmethod
    async def delete(self, message_id: uuid.UUID) -> None: ...

    @abstractmethod
    async def live(self, booking_id: uuid.UUID, kinds: Sequence[MessageKind]) -> list[GuestMessage]:
        """The booking's messages of these kinds that are still in the chat (a Telegram id is kept)."""

    @abstractmethod
    async def account_live(
        self, account_id: uuid.UUID, kind: MessageKind, but: uuid.UUID
    ) -> list[GuestMessage]:
        """The account's messages of this kind still in its chat (a Telegram id is kept), except `but`."""

    @abstractmethod
    async def forget_chat(self, account_id: uuid.UUID) -> None:
        """Forget the Telegram ids of every message of the account."""


class ChatMemory(ABC):
    """The guests' bot's messages in one chat that are still to be cleaned: its card, its greeting, and the
    guest's own messages on the way to the card. Kept 48 hours, as long as Telegram lets a bot delete a
    message. A memory that is down or has forgotten answers None and nothing: the bot then sends a fresh
    card and leaves the old messages where they are."""

    @abstractmethod
    async def card(self, chat_id: str) -> int | None: ...

    @abstractmethod
    async def greeting(self, chat_id: str) -> int | None: ...

    @abstractmethod
    async def trail(self, chat_id: str) -> list[int]: ...

    @abstractmethod
    async def add_trail(self, chat_id: str, message_id: int) -> None: ...

    @abstractmethod
    async def remember(self, chat_id: str, role: str, message_id: int) -> None:
        """A message the bot has just sent. A new card ends the way to it: the greeting and the trail are
        forgotten (the reply that deletes them already holds their ids)."""


class AudienceChanged(Exception):
    """The guests who would get an announcement are not the number the staff member saw."""

    def __init__(self, audience: int) -> None:
        self.audience = audience
        super().__init__(f"The audience is {audience}")


class AnnouncementRepository(ABC):
    # No company_id: an announcement is Day's own, written by its staff for every host's guests.
    # Where a host is named, the query is scoped by that host's company_id.

    @abstractmethod
    async def get(self, announcement_id: uuid.UUID) -> Announcement | None: ...

    @abstractmethod
    async def list(self) -> list[Announcement]:
        """Newest first."""

    @abstractmethod
    async def counts(self, ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, AnnouncementCounts]: ...

    @abstractmethod
    async def add(self, announcement: Announcement) -> None: ...

    @abstractmethod
    async def update_draft(self, announcement: Announcement) -> bool:
        """Write the text, the button and the photo, and clear `tested_at`, only while it is a draft.
        False when it is not (sending began first)."""

    @abstractmethod
    async def delete_draft(self, announcement_id: uuid.UUID) -> bool: ...

    @abstractmethod
    async def mark_tested(self, announcement: Announcement, now: datetime) -> bool:
        """Set `tested_at` only if the draft still holds what was sent as the test."""

    @abstractmethod
    async def set_photo_file_id(self, announcement_id: uuid.UUID, photo_key: str, file_id: str | None) -> None:
        """Keep (or, with None, forget) Telegram's name for the photo stored under `photo_key`."""

    @abstractmethod
    async def audience(self) -> int:
        """Guests who would get an announcement now: agreed to news, linked, not blocked."""

    @abstractmethod
    async def start_sending(self, announcement_id: uuid.UUID, user_id: uuid.UUID, expected: int, now: datetime) -> int:
        """Draft to sending and one row per guest of the audience, as one step. Returns the number of
        rows. Raises AudienceChanged (and leaves nothing) when it is not `expected`, and LookupError
        when the announcement is not a tested draft any more."""

    @abstractmethod
    async def finish_done(self) -> None:
        """Mark `sent` every sending announcement with no row left to send."""

    @abstractmethod
    async def hosts(self) -> list[HostTarget]:
        """Hosts in the catalogue (ticked and approved) with their promo codes that are on."""

    @abstractmethod
    async def host_slug(self, company_id: uuid.UUID, *, lock: bool = False) -> str | None:
        """The site's address of a host that is in the catalogue (ticked and approved), else None.
        With `lock`, the row is held against a change until the transaction ends."""

    @abstractmethod
    async def promo_code(self, company_id: uuid.UUID, promo_id: uuid.UUID, *, lock: bool = False) -> str | None:
        """The text of the promo code, only if it is this host's own and switched on, else None."""

    @abstractmethod
    async def day_promo_code(self, promo_id: uuid.UUID, *, lock: bool = False) -> str | None:
        """The text of a Day code (it belongs to no company), only if it is switched on and not past its
        last day, else None. With `lock`, the row is held against a change until the transaction ends."""

    @abstractmethod
    async def day_promo_options(self) -> list[PromoOption]:
        """The Day codes a catalogue button may carry: switched on and not past their last day."""
