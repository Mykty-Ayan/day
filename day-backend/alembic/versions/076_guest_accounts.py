"""Guests' own accounts, one per phone number, and an index to find a guest's stays by phone.

A new table; nothing existing changes except the index on `guests.phone`, which the guest
cabinet searches by exact number across every host.

Revision ID: 076_guest_accounts
Revises: 075_services
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "076_guest_accounts"
down_revision: Union[str, None] = "075_services"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "guest_accounts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("phone", sa.String(20), nullable=False),
        sa.Column("telegram_id", sa.BigInteger(), nullable=True),
        sa.Column("name", sa.String(255), nullable=False, server_default=""),
        sa.Column("language", sa.String(8), nullable=False, server_default="ru"),
        sa.Column("wants_news", sa.Boolean(), nullable=True),
        sa.Column("blocked_at", sa.DateTime(), nullable=True),
        sa.Column("referral_code", sa.String(7), nullable=False),
        sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("last_seen_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("phone", name="uq_guest_accounts_phone"),
        sa.UniqueConstraint("telegram_id", name="uq_guest_accounts_telegram_id"),
        sa.UniqueConstraint("referral_code", name="uq_guest_accounts_referral_code"),
    )
    op.create_index("ix_guests_phone", "guests", ["phone"])


def downgrade() -> None:
    op.drop_index("ix_guests_phone", table_name="guests")
    op.drop_table("guest_accounts")
