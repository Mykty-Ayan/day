"""Make the local test base anew before an e2e run, so tests' flats and companies do not pile up.

    .venv/bin/python scripts/reset_test_db.py [DATABASE_URL]

The base is copied from `<name>_template`, a base migrated to the head once (a copy takes about
a second; the migrations, which also fill the amenity catalogue, take longer). The template is
made again when the code has a migration it lacks. Only a base on this machine whose name ends
in `_test` is touched. The URL defaults to local.env's DATABASE_URL with the base `day_test`.
"""

import asyncio
import os
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import asyncpg
from alembic.config import Config
from alembic.script import ScriptDirectory

BACKEND = Path(__file__).resolve().parent.parent
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _local_env_url() -> str:
    for line in (BACKEND / "local.env").read_text().splitlines():
        if line.startswith("DATABASE_URL="):
            return line.split("=", 1)[1].strip()
    raise SystemExit("local.env has no DATABASE_URL")


def _with_base(url: str, base: str) -> str:
    parts = urlsplit(url)
    return urlunsplit(parts._replace(path=f"/{base}"))


def _plain(url: str) -> str:
    """asyncpg takes postgresql://, SQLAlchemy's URL says postgresql+asyncpg://."""
    return url.replace("postgresql+asyncpg://", "postgresql://", 1)


def _ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


async def _template_head(admin: asyncpg.Connection, url: str, template: str) -> str | None:
    if not await admin.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", template):
        return None
    conn = await asyncpg.connect(_plain(_with_base(url, template)))
    try:
        return await conn.fetchval("SELECT version_num FROM alembic_version")
    except asyncpg.UndefinedTableError:
        return None
    finally:
        await conn.close()


async def reset(url: str) -> None:
    parts = urlsplit(url)
    base = parts.path.lstrip("/")
    if parts.hostname not in LOCAL_HOSTS or not base.endswith("_test"):
        raise SystemExit(f"refused: only a base on this machine named *_test is made anew, not {base}@{parts.hostname}")
    template = f"{base}_template"
    heads = ScriptDirectory.from_config(Config(str(BACKEND / "alembic.ini"))).get_heads()
    if len(heads) != 1:
        raise SystemExit(f"the migrations have {len(heads)} heads, not one: {heads}")

    started = time.monotonic()
    admin = await asyncpg.connect(_plain(_with_base(url, "postgres")))
    try:
        if await _template_head(admin, url, template) != heads[0]:
            print(f"{template}: migrating to {heads[0]}")
            await admin.execute(f"DROP DATABASE IF EXISTS {_ident(template)} WITH (FORCE)")
            await admin.execute(f"CREATE DATABASE {_ident(template)}")
            subprocess.run(
                [sys.executable, "-m", "alembic", "upgrade", "head"],
                cwd=BACKEND,
                env={**os.environ, "DATABASE_URL": _with_base(url, template)},
                check=True,
            )
        # FORCE ends the connections a running server holds; its pool pings and reconnects.
        await admin.execute(f"DROP DATABASE IF EXISTS {_ident(base)} WITH (FORCE)")
        await admin.execute(f"CREATE DATABASE {_ident(base)} TEMPLATE {_ident(template)}")
    finally:
        await admin.close()
    print(f"{base}: made anew from {template} in {time.monotonic() - started:.1f} s")


if __name__ == "__main__":
    asyncio.run(reset(sys.argv[1] if len(sys.argv) > 1 else _with_base(_local_env_url(), "day_test")))
