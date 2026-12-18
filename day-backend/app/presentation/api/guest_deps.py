"""Who the guest is, from a guest token (`create_guest_token`).

Apart from the staff's `get_principal` on purpose: a guest token opens nothing of a host's,
and a host's token or service key opens nothing here. The signature and the kind are checked
before the database is touched, so a made-up token costs no query.
"""

from __future__ import annotations

import uuid

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.guest_app.entities import GuestAccount
from app.infrastructure.database import get_session
from app.infrastructure.repositories.guest_app import SqlGuestAccountRepository
from app.infrastructure.security import decode_token

_bearer = HTTPBearer(auto_error=False)

_UNAUTHENTICATED = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Missing or invalid credentials",
    headers={"WWW-Authenticate": "Bearer"},
)


async def _guest_from_token(token: str, session: AsyncSession) -> GuestAccount | None:
    payload = decode_token(token)
    if not payload or payload.get("type") != "guest":
        return None
    try:
        account_id = uuid.UUID(payload["sub"])
    except (KeyError, ValueError, TypeError):
        return None
    account = await SqlGuestAccountRepository(session).get_by_id(account_id)
    # The number moved to another Telegram, or this Telegram to another number: the old session ends.
    if account is None or payload.get("tv") != account.token_version:
        return None
    return account


async def get_guest(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_session),
) -> GuestAccount:
    account = await _guest_from_token(credentials.credentials, session) if credentials else None
    if account is None:
        raise _UNAUTHENTICATED
    return account


async def optional_guest(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    session: AsyncSession = Depends(get_session),
) -> GuestAccount | None:
    """The guest, or None for no header and for anything that is not a valid guest token:
    the public pages that take one keep working for everyone else."""
    return await _guest_from_token(credentials.credentials, session) if credentials else None
