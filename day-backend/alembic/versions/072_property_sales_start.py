"""The day a flat went on sale: the reports count its nights on offer from it.

properties gets sales_start_date, empty for every flat. An empty one counts as before:
from the day the flat came into Day, or its first stay if that was earlier. The owner
fills it in; the reports then count from it (USALI, owner's decision 14 Dec 2026).

Revision ID: 072_property_sales_start
Revises: 071_phones_e164
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "072_property_sales_start"
down_revision: Union[str, None] = "071_phones_e164"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("properties", sa.Column("sales_start_date", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("properties", "sales_start_date")
