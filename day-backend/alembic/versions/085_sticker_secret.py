"""A secret of each flat's own for the link on the sticker in it (an NFC tag, a QR code).

The flat's public code is in the catalogue, so it cannot tell a guest at the sticker from a
stranger. Existing flats get their secrets here, each its own: the default is counted anew
for every row. The «s» in front keeps the value a word: a router reads digits as a number.

Revision ID: 085_sticker_secret
Revises: 084_promo_calendar_nights
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "085_sticker_secret"
down_revision: Union[str, None] = "084_promo_calendar_nights"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # The default stays: during a deploy the old container still adds flats without a secret.
    op.add_column(
        "properties",
        sa.Column(
            "sticker_secret",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'s' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)"),
        ),
    )


def downgrade() -> None:
    op.drop_column("properties", "sticker_secret")
