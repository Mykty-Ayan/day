"""A guest's own account: one per phone number, shared by every host.

No `company_id`: the guest is the same person at every host. Telegram is one way in.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime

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
