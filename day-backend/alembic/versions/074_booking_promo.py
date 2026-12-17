"""A booking's promo code: the code, its terms as they were, and what it took off.

Three nullable or defaulted columns on bookings; nothing existing changes. A code's uses
are counted from its bookings, hence the partial index.

Revision ID: 074_booking_promo
Revises: 073_promo_codes
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "074_booking_promo"
down_revision: Union[str, None] = "073_promo_codes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "bookings",
        sa.Column(
            "promo_code_id",
            sa.Uuid(),
            sa.ForeignKey("promo_codes.id", name="fk_bookings_promo_code_id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("bookings", sa.Column("promo_terms", sa.JSON(), nullable=True))
    op.add_column("bookings", sa.Column("promo_discount", sa.Numeric(12, 2), nullable=False, server_default="0"))
    op.create_index(
        "ix_bookings_promo_code_id",
        "bookings",
        ["promo_code_id"],
        postgresql_where=sa.text("promo_code_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_bookings_promo_code_id", table_name="bookings")
    op.drop_column("bookings", "promo_discount")
    op.drop_column("bookings", "promo_terms")
    op.drop_column("bookings", "promo_code_id")
