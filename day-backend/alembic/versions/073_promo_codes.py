"""Promo codes a host creates: the codes only; no price uses them yet.

A new table; nothing existing changes. A company holds a code once, in the upper case it is stored in.

Revision ID: 073_promo_codes
Revises: 072_property_sales_start
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "073_promo_codes"
down_revision: Union[str, None] = "072_property_sales_start"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "promo_codes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("company_id", sa.Uuid(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code", sa.String(32), nullable=False),
        sa.Column("discount_percent", sa.Numeric(5, 2), nullable=True),
        sa.Column("discount_fixed", sa.Numeric(12, 2), nullable=True),
        sa.Column("book_until", sa.Date(), nullable=True),
        sa.Column("stay_from", sa.Date(), nullable=True),
        sa.Column("stay_until", sa.Date(), nullable=True),
        sa.Column("min_nights", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("max_uses", sa.Integer(), nullable=True),
        sa.Column("once_per_guest", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("company_id", "code", name="uq_promo_codes_company_code"),
        sa.CheckConstraint("num_nonnulls(discount_percent, discount_fixed) = 1", name="ck_promo_codes_one_discount"),
    )
    op.create_index("ix_promo_codes_company_id", "promo_codes", ["company_id"])


def downgrade() -> None:
    op.drop_index("ix_promo_codes_company_id", table_name="promo_codes")
    op.drop_table("promo_codes")
