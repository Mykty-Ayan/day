"""Day's yes to a company's catalogue box, given straight in the database: the catalogue's tests
are about what a guest sees, and Day's staff are not part of them (tests/test_catalog_review.py is)."""

import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings


async def approve_catalog_of_flat(flat_id: uuid.UUID) -> None:
    """The company of this flat has ticked the box and Day has said yes."""
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE company_sites SET catalog_review = 'approved', in_catalog = true WHERE company_id = "
                    "(SELECT company_id FROM properties WHERE id = :flat)"
                ),
                {"flat": flat_id},
            )
    finally:
        await engine.dispose()
