"""A promo code may also cut the nights priced on the calendar.

Off for every code there is: a price a host set for a night stays whole, as before.

Revision ID: 084_promo_calendar_nights
Revises: 083_day_promo_codes
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "084_promo_calendar_nights"
down_revision: Union[str, None] = "083_day_promo_codes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "promo_codes", sa.Column("calendar_nights", sa.Boolean(), nullable=False, server_default=sa.text("false"))
    )


def downgrade() -> None:
    op.drop_column("promo_codes", "calendar_nights")
