"""The owner's yes to Day's common catalogue, where a guest sees flats of every company.

company_sites gets in_catalog, off for every site: a company's flats stay with those
who hold its links until its owner says otherwise.

Revision ID: 070_site_in_catalog
Revises: 069_property_city
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "070_site_in_catalog"
down_revision: Union[str, None] = "069_property_city"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("company_sites", sa.Column("in_catalog", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("company_sites", "in_catalog")
