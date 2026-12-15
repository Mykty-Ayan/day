"""Who wrote to the company's WhatsApp lately: one row per guest, the last message cut
to 100 characters, as the CRM reports it. Rows older than 30 days are dropped by the
app on the next report. Nothing else changes.

Revision ID: 068_recent_chats
Revises: 067_property_parking
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "068_recent_chats"
down_revision: Union[str, None] = "067_property_parking"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "recent_chats",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("phone", sa.String(20), nullable=False),
        sa.Column("name", sa.String(255), nullable=True),
        sa.Column("last_message", sa.String(100), nullable=True),
        sa.Column("last_message_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source", sa.String(20), nullable=False, server_default="whatsapp"),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_recent_chats_company_phone", "recent_chats", ["company_id", "phone"], unique=True)
    op.create_index("ix_recent_chats_company_at", "recent_chats", ["company_id", "last_message_at"])


def downgrade() -> None:
    op.drop_index("ix_recent_chats_company_at", table_name="recent_chats")
    op.drop_index("ix_recent_chats_company_phone", table_name="recent_chats")
    op.drop_table("recent_chats")
