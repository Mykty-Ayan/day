"""A guest's own account: one per phone number, shared by every host.

No `company_id`: the guest is the same person at every host. Telegram is one way in.
"""

from __future__ import annotations

import enum
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal

from app.domain.messaging.entities import MAX_SEND_ATTEMPTS, retry_delay

# No 0, 1, I, L, O, U: a code read aloud or typed from a screenshot stays unambiguous.
REFERRAL_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
REFERRAL_CODE_LENGTH = 7


@dataclass
class GuestAccount:
    phone: str  # E.164
    referral_code: str
    telegram_id: int | None = None
    name: str = ""
    language: str = "ru"
    # None: the guest has not answered the question yet.
    wants_news: bool | None = None
    blocked_at: datetime | None = None
    # Raised when the account moves to another Telegram or number: the old sessions die.
    token_version: int = 0
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    created_at: datetime = field(default_factory=datetime.utcnow)
    last_seen_at: datetime | None = None


@dataclass(frozen=True)
class GuestStay:
    """One of a guest's own stays at some host, as their cabinet lists it: nothing of the
    address, the codes, the notes or anyone's phone is read."""

    booking_id: uuid.UUID
    property_id: uuid.UUID
    # The /g/ page's code.
    guest_code: str | None
    # The host's local times, as everywhere in Day.
    check_in: datetime
    check_out: datetime
    rental_mode: str
    status: str
    # Naive UTC: when an unpaid hold lets the dates go.
    expires_at: datetime | None
    total_price: Decimal
    flat_name: str
    complex_name: str | None
    # The company site's title, else the company's name; the site's address, if it has one.
    host: str
    host_slug: str | None
    time_zone: str


class MessageKind(str, enum.Enum):
    BOOKING_CONFIRMED = "booking_confirmed"
    BOOKING_ACCESS = "booking_access"
    BOOKING_THANKS = "booking_thanks"
    ANNOUNCEMENT = "announcement"
    # To the guest who invited a friend, about the friend's booking: the friend came, the discount now.
    REWARD_EARNED = "reward_earned"


# What the planner looks at for a guest's own stay; an announcement's rows are made by its own send,
# a reward's are planned apart, from the friends' stays.
BOOKING_KINDS = (MessageKind.BOOKING_CONFIRMED, MessageKind.BOOKING_ACCESS, MessageKind.BOOKING_THANKS)


class MessageStatus(str, enum.Enum):
    PENDING = "pending"
    SENT = "sent"
    # Given up: the guest blocked the bot, or every try failed.
    FAILED = "failed"
    # Never to be sent: it was already due when the guest linked the number. (A row whose event
    # is no longer due when it is looked at is deleted, so it can come again.)
    SKIPPED = "skipped"


@dataclass
class GuestMessage:
    """One message of the guests' bot to one account: about a booking, or one announcement."""

    account_id: uuid.UUID
    booking_id: uuid.UUID | None
    kind: MessageKind
    status: MessageStatus = MessageStatus.PENDING
    announcement_id: uuid.UUID | None = None
    attempts: int = 0
    next_attempt_at: datetime | None = None
    sent_at: datetime | None = None
    error: str | None = None
    # The bot's message in the chat, kept until the booking's next message cleans it.
    telegram_message_id: int | None = None
    id: uuid.UUID = field(default_factory=uuid.uuid4)
    created_at: datetime = field(default_factory=datetime.utcnow)

    def fail_once(self, error: str, now: datetime) -> None:
        """The staff outbox's backoff and limit: a guest's message is no more urgent than a host's."""
        self.attempts += 1
        self.error = error[:500]
        if self.attempts >= MAX_SEND_ATTEMPTS:
            self.status = MessageStatus.FAILED
            self.next_attempt_at = None
        else:
            self.next_attempt_at = now + retry_delay(self.attempts)


@dataclass(frozen=True)
class MessageStay:
    """A stay of a linked guest, as the bot's booking messages see it: what decides whether a
    message is due and what its text names. No address, code, notes or phone is read; only
    whether the booking has a door code, for the wording. The only name is the account's own
    (`guest_name`, for the greeting): a name a host typed into a booking is never read."""

    booking_id: uuid.UUID
    company_id: uuid.UUID
    account_id: uuid.UUID
    telegram_id: int
    language: str
    # The /g/ page's code.
    guest_code: str | None
    # The host's local times, as everywhere in Day.
    check_in: datetime
    check_out: datetime
    rental_mode: str
    status: str
    source: str
    # Naive UTC: when the booking was entered into Day.
    created_at: datetime
    total_price: Decimal
    has_door_code: bool
    flat_name: str
    complex_name: str | None
    # The company site's title, else the company's name.
    host: str
    # The name in the guest's own Day account (from their Telegram first name; they can edit it).
    guest_name: str = ""


class AnnouncementStatus(str, enum.Enum):
    DRAFT = "draft"
    SENDING = "sending"
    SENT = "sent"


class ButtonKind(str, enum.Enum):
    NONE = "none"
    # The common catalogue.
    CATALOG = "catalog"
    # One host's own flats, with one of that host's promo codes if chosen.
    HOST = "host"


@dataclass
class Announcement:
    """News that Day's staff write once and send to every guest who agreed to news."""

    text: str
    button_kind: ButtonKind = ButtonKind.NONE
    button_label: str | None = None
    host_company_id: uuid.UUID | None = None
    promo_code_id: uuid.UUID | None = None
    photo_key: str | None = None
    # Telegram's name for the uploaded photo: after the first upload it is sent by this.
    photo_file_id: str | None = None
    status: AnnouncementStatus = AnnouncementStatus.DRAFT
    tested_at: datetime | None = None
    created_by: uuid.UUID | None = None
    created_at: datetime = field(default_factory=datetime.utcnow)
    sent_by: uuid.UUID | None = None
    sent_at: datetime | None = None
    id: uuid.UUID = field(default_factory=uuid.uuid4)


@dataclass(frozen=True)
class AnnouncementCounts:
    """Rows of one announcement by outcome. `failed` is failed plus skipped, so that
    sent + waiting + failed = recipients."""

    recipients: int = 0
    sent: int = 0
    waiting: int = 0
    failed: int = 0


@dataclass(frozen=True)
class HostTarget:
    """A host in the catalogue that a button may lead to, with its promo codes that are on."""

    company_id: uuid.UUID
    title: str
    slug: str
    promo_codes: tuple["PromoOption", ...] = ()


@dataclass(frozen=True)
class PromoOption:
    id: uuid.UUID
    code: str
    discount_percent: Decimal | None
    discount_fixed: Decimal | None

