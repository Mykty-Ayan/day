"""Day's announcements: news written by the staff, sent once to the guests who agreed to news.

A new table, and the key that `guest_messages.announcement_id` waited for (migration 078).
No announcement exists yet, so nothing is filled in.

Revision ID: 080_announcements
Revises: 079_day_admin
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "080_announcements"
down_revision: Union[str, None] = "079_day_admin"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "announcements",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("photo_key", sa.String(255), nullable=True),
        sa.Column("photo_file_id", sa.String(255), nullable=True),
        sa.Column("button_kind", sa.String(10), nullable=False, server_default="none"),
        sa.Column("button_label", sa.String(40), nullable=True),
        sa.Column("host_company_id", sa.Uuid(), sa.ForeignKey("companies.id", ondelete="SET NULL"), nullable=True),
        sa.Column("promo_code_id", sa.Uuid(), sa.ForeignKey("promo_codes.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.String(10), nullable=False, server_default="draft"),
        sa.Column("tested_at", sa.DateTime(), nullable=True),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("sent_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.CheckConstraint("status IN ('draft', 'sending', 'sent')", name="ck_announcements_status"),
        sa.CheckConstraint("button_kind IN ('none', 'catalog', 'host')", name="ck_announcements_button_kind"),
    )
    op.create_foreign_key(
        "fk_guest_messages_announcement_id",
        "guest_messages",
        "announcements",
        ["announcement_id"],
        ["id"],
        ondelete="CASCADE",
    )


def downgrade() -> None:
    op.drop_constraint("fk_guest_messages_announcement_id", "guest_messages", type_="foreignkey")
    op.drop_table("announcements")
