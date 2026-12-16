"""Services a host offers guests: a product of another kind, ordered for dates.

Products get a kind (every existing one is goods) and a service's three fields; an order's
line gets the days a service covers. A line's quantity may now reach 366, as a service by
the night counts its nights; goods keep the application's limit of 20.

Revision ID: 075_services
Revises: 074_booking_promo
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "075_services"
down_revision: Union[str, None] = "074_booking_promo"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("products", sa.Column("kind", sa.String(16), nullable=False, server_default="goods"))
    op.add_column("products", sa.Column("per_night", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("products", sa.Column("daily_limit", sa.Integer(), nullable=True))
    op.add_column("products", sa.Column("lead_hours", sa.Integer(), nullable=False, server_default="0"))
    op.create_check_constraint("ck_products_kind", "products", "kind IN ('goods', 'service')")
    op.create_check_constraint(
        "ck_products_goods_no_service_fields",
        "products",
        "kind = 'service' OR (NOT per_night AND daily_limit IS NULL AND lead_hours = 0)",
    )
    op.create_check_constraint("ck_products_daily_limit", "products", "daily_limit >= 1")
    op.create_check_constraint("ck_products_lead_hours", "products", "lead_hours BETWEEN 0 AND 720")

    op.add_column("guest_order_items", sa.Column("service_from", sa.Date(), nullable=True))
    op.add_column("guest_order_items", sa.Column("service_until", sa.Date(), nullable=True))
    op.create_check_constraint(
        "ck_guest_order_items_service_dates",
        "guest_order_items",
        "(service_from IS NULL AND service_until IS NULL) OR "
        "(service_from IS NOT NULL AND service_until IS NOT NULL AND service_until > service_from)",
    )
    op.drop_constraint("ck_guest_order_items_quantity", "guest_order_items", type_="check")
    op.create_check_constraint("ck_guest_order_items_quantity", "guest_order_items", "quantity BETWEEN 1 AND 366")
    op.create_index(
        "ix_guest_order_items_service_dates",
        "guest_order_items",
        ["product_id", "service_from"],
        postgresql_where=sa.text("service_from IS NOT NULL"),
    )


def downgrade() -> None:
    # Services go first, their orders with them: the old tables cannot tell them from goods.
    # An order is all goods or all services, so no goods line goes with them.
    op.execute(
        "DELETE FROM guest_orders WHERE id IN (SELECT order_id FROM guest_order_items WHERE service_from IS NOT NULL)"
    )
    op.execute("DELETE FROM products WHERE kind = 'service'")
    op.drop_index("ix_guest_order_items_service_dates", table_name="guest_order_items")
    op.drop_constraint("ck_guest_order_items_quantity", "guest_order_items", type_="check")
    op.create_check_constraint("ck_guest_order_items_quantity", "guest_order_items", "quantity BETWEEN 1 AND 20")
    op.drop_constraint("ck_guest_order_items_service_dates", "guest_order_items", type_="check")
    op.drop_column("guest_order_items", "service_until")
    op.drop_column("guest_order_items", "service_from")

    op.drop_constraint("ck_products_lead_hours", "products", type_="check")
    op.drop_constraint("ck_products_daily_limit", "products", type_="check")
    op.drop_constraint("ck_products_goods_no_service_fields", "products", type_="check")
    op.drop_constraint("ck_products_kind", "products", type_="check")
    op.drop_column("products", "lead_hours")
    op.drop_column("products", "daily_limit")
    op.drop_column("products", "per_night")
    op.drop_column("products", "kind")
