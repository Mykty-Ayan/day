"""A pooled connection the database has dropped (Postgres restarted, the test base made anew)
is replaced on its next use, not handed to a request that then fails."""

import asyncpg
import pytest
from sqlalchemy import text

from app.config import settings
from app.infrastructure.database import engine


@pytest.mark.integration
async def test_a_connection_the_database_dropped_is_replaced_before_a_request_gets_it():
    await engine.dispose()
    async with engine.connect() as conn:
        pid = await conn.scalar(text("SELECT pg_backend_pid()"))
    # Back in the pool, the connection is ended from the database's side.
    admin = await asyncpg.connect(settings.DATABASE_URL.replace("postgresql+asyncpg://", "postgresql://"))
    try:
        assert await admin.fetchval("SELECT pg_terminate_backend($1)", pid)
    finally:
        await admin.close()

    async with engine.connect() as conn:
        assert await conn.scalar(text("SELECT 1")) == 1
        assert await conn.scalar(text("SELECT pg_backend_pid()")) != pid
