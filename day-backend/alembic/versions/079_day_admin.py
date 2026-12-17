"""Day's own staff and the catalogue's review.

`users.is_day_staff` is set by a script only. `company_sites.catalog_review` is what Day
said to a company's wish to be in the common catalogue: a company already in it stays,
as `approved`; every other keeps `none`.

Revision ID: 079_day_admin
Revises: 078_guest_messages
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "079_day_admin"
down_revision: Union[str, None] = "078_guest_messages"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# Whoever is in the catalogue today was let in by the owner of Day, by hand.
APPROVE_THOSE_IN_CATALOG = "UPDATE company_sites SET catalog_review = 'approved' WHERE in_catalog IS TRUE"


def upgrade() -> None:
    op.add_column("users", sa.Column("is_day_staff", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column(
        "company_sites", sa.Column("catalog_review", sa.String(10), nullable=False, server_default="none")
    )
    op.add_column("company_sites", sa.Column("catalog_review_note", sa.String(500), nullable=True))
    op.add_column("company_sites", sa.Column("catalog_review_at", sa.DateTime(), nullable=True))
    op.execute(APPROVE_THOSE_IN_CATALOG)


def downgrade() -> None:
    op.drop_column("company_sites", "catalog_review_at")
    op.drop_column("company_sites", "catalog_review_note")
    op.drop_column("company_sites", "catalog_review")
    op.drop_column("users", "is_day_staff")
