"""Every saved phone number in one form, E.164: "+77472455215", "+998901234567".

Numbers were kept as typed ("87472455215", "7747…", "+7 747 245 52 15"); from 0.12.0
Day stores them as E.164 and spaces them only on screen. This brings the numbers
saved before to that form: guests, guests' personal links, agents, team members.
The blacklist and recent chats were E.164 already; a site's WhatsApp stays digits.

A text that is no number (too short, letters) is left as it is. The digits guests
are matched on (phone_key) do not change, so every guest is found as before.

Revision ID: 071_phones_e164
Revises: 070_site_in_catalog
"""

import logging
import re
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "071_phones_e164"
down_revision: Union[str, None] = "070_site_in_catalog"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

log = logging.getLogger("alembic.runtime.migration")

# (table, column): every column that keeps a phone a person typed.
COLUMNS = [("guests", "phone"), ("guest_offers", "guest_phone"), ("agents", "phone"), ("users", "phone")]


def e164(raw: str) -> str:
    """app.domain.phone.phone_e164 as of this revision, copied so that a later
    change there does not change what this migration did."""
    text = raw.strip()
    digits = re.sub(r"\D", "", text)
    if not text.startswith("+"):
        if len(digits) == 11 and digits.startswith("8"):
            digits = "7" + digits[1:]
        elif len(digits) == 10 and digits.startswith("7"):
            digits = "7" + digits
    return f"+{digits}" if 10 <= len(digits) <= 15 else text


def upgrade() -> None:
    bind = op.get_bind()
    for table, column in COLUMNS:
        rows = bind.execute(sa.text(f"SELECT id, {column} FROM {table} WHERE {column} IS NOT NULL")).all()
        changed = [(row_id, e164(phone)) for row_id, phone in rows if e164(phone) != phone]
        update = sa.text(f"UPDATE {table} SET {column} = :phone WHERE id = :id")
        for row_id, phone in changed:
            bind.execute(update, {"phone": phone, "id": row_id})
        left = sum(1 for _, phone in rows if not e164(phone).startswith("+"))
        log.info(
            "071: %s.%s — %d of %d brought to E.164, %d left as typed", table, column, len(changed), len(rows), left
        )


def downgrade() -> None:
    # The way each number was typed is not kept: the dump taken before the release
    # holds it. The schema is unchanged, so going down needs nothing.
    pass
