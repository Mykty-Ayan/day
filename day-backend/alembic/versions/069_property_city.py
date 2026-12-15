"""The city a flat is in, for the search across companies.

properties gets city, empty for every flat: the owner names it in the flat's address.

Revision ID: 069_property_city
Revises: 068_recent_chats
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "069_property_city"
down_revision: Union[str, None] = "068_recent_chats"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("properties", sa.Column("city", sa.String(100), nullable=True))


def downgrade() -> None:
    op.drop_column("properties", "city")
