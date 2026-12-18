"""A door code on a booking: the way in for this stay.

A nullable column; nothing existing changes.

Revision ID: 077_booking_door_code
Revises: 076_guest_accounts
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "077_booking_door_code"
down_revision: Union[str, None] = "076_guest_accounts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("bookings", sa.Column("door_code", sa.String(32), nullable=True))


def downgrade() -> None:
    op.drop_column("bookings", "door_code")
