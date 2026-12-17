"""The guests' bot's message queue: booking messages now, announcements later.

A new table; nothing existing changes. No guest account exists in production yet,
so there is nothing to fill in.

Revision ID: 078_guest_messages
Revises: 077_booking_door_code
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "078_guest_messages"
down_revision: Union[str, None] = "077_booking_door_code"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "guest_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "account_id", sa.Uuid(), sa.ForeignKey("guest_accounts.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("booking_id", sa.Uuid(), sa.ForeignKey("bookings.id", ondelete="CASCADE"), nullable=True),
        # The announcements' table and this key come with their own migration.
        sa.Column("announcement_id", sa.Uuid(), nullable=True),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_attempt_at", sa.DateTime(), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("error", sa.String(500), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("booking_id", "kind", name="uq_guest_messages_booking_kind"),
        sa.UniqueConstraint("announcement_id", "account_id", name="uq_guest_messages_announcement_account"),
        sa.CheckConstraint("status IN ('pending', 'sent', 'failed', 'skipped')", name="ck_guest_messages_status"),
    )
    op.create_index("ix_guest_messages_account_id", "guest_messages", ["account_id"])
    op.create_index(
        "ix_guest_messages_pending",
        "guest_messages",
        ["next_attempt_at"],
        postgresql_where=sa.text("status = 'pending'"),
    )


def downgrade() -> None:
    op.drop_index("ix_guest_messages_pending", table_name="guest_messages")
    op.drop_index("ix_guest_messages_account_id", table_name="guest_messages")
    op.drop_table("guest_messages")
