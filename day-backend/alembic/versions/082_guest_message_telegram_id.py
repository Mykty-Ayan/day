"""The guests' bot's own message id on each booking message, so the older one can be cleaned.

One booking keeps at most one live message in the chat: when the next one goes, the older one
is deleted (or shortened, past Telegram's 48 hours). Empty for every row sent before.

Revision ID: 082_guest_msg_tg_id
Revises: 081_referral
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "082_guest_msg_tg_id"
down_revision: Union[str, None] = "081_referral"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("guest_messages", sa.Column("telegram_message_id", sa.BigInteger(), nullable=True))


def downgrade() -> None:
    op.drop_column("guest_messages", "telegram_message_id")
