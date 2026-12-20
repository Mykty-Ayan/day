from __future__ import annotations

import enum


class Channel(str, enum.Enum):
    TELEGRAM = "telegram"
    WHATSAPP = "whatsapp"


class MessageDirection(str, enum.Enum):
    INBOUND = "inbound"
    OUTBOUND = "outbound"


class MessageStatus(str, enum.Enum):
    RECEIVED = "received"
    SENT = "sent"
    FAILED = "failed"


class ConversationState(str, enum.Enum):
    """Where a guest conversation stands.

    Only the WhatsApp guest flow is stateful; the host's Telegram chat answers
    each command independently and stays IDLE.
    """

    IDLE = "idle"
    AWAITING_DATES = "awaiting_dates"
    AWAITING_PROPERTY_CHOICE = "awaiting_property_choice"
    AWAITING_GUEST_NAME = "awaiting_guest_name"
    AWAITING_CONFIRMATION = "awaiting_confirmation"
    HANDED_TO_HUMAN = "handed_to_human"


class NotificationStatus(str, enum.Enum):
    PENDING = "pending"
    SENT = "sent"
    FAILED = "failed"


class NotificationEvent(str, enum.Enum):
    """What happened, not what to say — wording lives in the templates."""

    BOOKING_CREATED = "booking_created"
    BOOKING_CANCELLED = "booking_cancelled"
    GUEST_INQUIRY = "guest_inquiry"
    GUEST_HANDOFF = "guest_handoff"
    # A platform calendar closed nights a Day booking holds: a double sale.
    CALENDAR_CLASH = "calendar_clash"
    # A guest booked by a personal link: the host sends the Kaspi invoice by hand.
    GUEST_HOLD = "guest_hold"
    # The guest marked on their page that they left: the host checks the flat.
    GUEST_CHECKED_OUT = "guest_checked_out"
    # A guest ordered from the minibar on their page: the host delivers it.
    GUEST_ORDER = "guest_order"
    # The guest called off their minibar order before it was paid.
    GUEST_ORDER_CANCELLED = "guest_order_cancelled"
    # A cleaning was given to a cleaner: told to that cleaner alone.
    CLEANING_ASSIGNED = "cleaning_assigned"
    # A stay's end moved, and the cleaning with it: told to its cleaner alone.
    CLEANING_MOVED = "cleaning_moved"
    # A company ticked the catalogue box: Day's staff look at it.
    CATALOG_REQUESTED = "catalog_requested"
    # Day's staff approved or refused a company's flats: told to that company's owners.
    CATALOG_DECIDED = "catalog_decided"
    # Day's staff made a promo code: told to the owners of the companies in the catalogue.
    DAY_PROMO_CREATED = "day_promo_created"
