"""Day's promo codes: a code with no company, and the hosts that agreed to take it.

An empty company_id is a Day code. Its name is unique among Day codes by a partial index (NULLs
never clash in the plain (company_id, code) key). A host that takes part has a row in
promo_code_hosts: leaving sets left_at, joining again overwrites who and when.

Downgrade loses the count: the Day codes are deleted, so bookings keep their promo_terms but
their promo_code_id (and an announcement's) goes empty, and a later upgrade starts every count
from nothing.

Revision ID: 083_day_promo_codes
Revises: 082_guest_msg_tg_id
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "083_day_promo_codes"
down_revision: Union[str, None] = "082_guest_msg_tg_id"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column("promo_codes", "company_id", existing_type=sa.Uuid(), nullable=True)
    op.create_index(
        "uq_promo_codes_day_code", "promo_codes", ["code"], unique=True, postgresql_where=sa.text("company_id IS NULL")
    )
    op.create_table(
        "promo_code_hosts",
        sa.Column("promo_code_id", sa.Uuid(), sa.ForeignKey("promo_codes.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("joined_at", sa.DateTime(), nullable=False),
        sa.Column("joined_by", sa.Uuid(), nullable=False),
        sa.Column("left_at", sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("promo_code_hosts")
    op.execute("DELETE FROM promo_codes WHERE company_id IS NULL")
    op.drop_index("uq_promo_codes_day_code", table_name="promo_codes")
    op.alter_column("promo_codes", "company_id", existing_type=sa.Uuid(), nullable=False)
