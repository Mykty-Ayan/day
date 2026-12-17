"""Referral: who invited a booking's guest, the rewards a booking spends, and the host's consent.

All the referral's columns at once. `rewards_account_id` and `rewards_used` stay unused until
the rewards come. `accepts_referrals` is off, so no host pays a friend's discount it did not agree to.

Revision ID: 081_referral
Revises: 080_announcements
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "081_referral"
down_revision: Union[str, None] = "080_announcements"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "bookings",
        sa.Column(
            "invited_by",
            sa.Uuid(),
            sa.ForeignKey("guest_accounts.id", name="fk_bookings_invited_by", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "bookings",
        sa.Column(
            "rewards_account_id",
            sa.Uuid(),
            sa.ForeignKey("guest_accounts.id", name="fk_bookings_rewards_account_id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("bookings", sa.Column("rewards_used", sa.SmallInteger(), nullable=False, server_default="0"))
    op.create_check_constraint("ck_bookings_rewards_used", "bookings", "rewards_used BETWEEN 0 AND 2")
    op.create_index(
        "ix_bookings_invited_by", "bookings", ["invited_by"], postgresql_where=sa.text("invited_by IS NOT NULL")
    )
    op.create_index(
        "ix_bookings_rewards_account_id",
        "bookings",
        ["rewards_account_id"],
        postgresql_where=sa.text("rewards_account_id IS NOT NULL"),
    )
    op.add_column(
        "company_settings",
        sa.Column("accepts_referrals", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("company_settings", "accepts_referrals")
    op.drop_index("ix_bookings_rewards_account_id", table_name="bookings")
    op.drop_index("ix_bookings_invited_by", table_name="bookings")
    op.drop_constraint("ck_bookings_rewards_used", "bookings", type_="check")
    op.drop_column("bookings", "rewards_used")
    op.drop_column("bookings", "rewards_account_id")
    op.drop_column("bookings", "invited_by")
