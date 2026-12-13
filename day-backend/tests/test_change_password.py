"""A user changes their own password; other sessions end, this one carries on."""

import pytest
from starlette.requests import Request

from app.application.auth.auth_service import AuthService
from app.domain.auth.entities import User
from app.domain.auth.value_objects import UserRole
from app.infrastructure.rate_limiter import _limit_for
from app.infrastructure.security import decode_token, hash_password, verify_password
from tests.test_auth_permissions import COMPANY_ID, FakeUserRepository


def _service(user: User) -> tuple[AuthService, FakeUserRepository]:
    repo = FakeUserRepository([user])
    return AuthService(repo, None), repo


def _user() -> User:
    return User(
        company_id=COMPANY_ID, email="o@c.com", role=UserRole.OWNER, hashed_password=hash_password("old-pass-1")
    )


@pytest.mark.asyncio
async def test_the_new_password_works_and_other_sessions_end():
    user = _user()
    svc, repo = _service(user)

    tokens = await svc.change_password(user.id, "old-pass-1", "new-pass-22")

    stored = repo.users[user.id]
    assert verify_password("new-pass-22", stored.hashed_password)
    assert stored.token_version == 1
    # The device that changed it gets tokens of the new version and stays in.
    assert decode_token(tokens["access_token"])["tv"] == 1
    assert decode_token(tokens["refresh_token"])["tv"] == 1


@pytest.mark.asyncio
async def test_a_wrong_current_password_changes_nothing():
    user = _user()
    svc, repo = _service(user)
    with pytest.raises(ValueError, match="Current password"):
        await svc.change_password(user.id, "guess", "new-pass-22")
    assert verify_password("old-pass-1", repo.users[user.id].hashed_password)
    assert repo.users[user.id].token_version == 0


@pytest.mark.asyncio
async def test_a_short_new_password_is_refused():
    user = _user()
    svc, _ = _service(user)
    with pytest.raises(ValueError, match="at least"):
        await svc.change_password(user.id, "old-pass-1", "short")


def test_guessing_the_current_password_gets_the_tight_limit():
    request = Request({"type": "http", "method": "POST", "path": "/api/v1/auth/change-password", "headers": []})
    assert _limit_for(request)[0] == "auth"


@pytest.mark.integration
async def test_two_changes_at_once_leave_one_winner():
    # Both used to pass the check against the old password; the loser's
    # session then kept working with the winner's password in place.
    import asyncio
    import uuid

    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.config import settings
    from app.infrastructure.models.auth import CompanyModel, UserModel
    from app.infrastructure.repositories.auth import SqlUserRepository

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    company_id, user_id = uuid.uuid4(), uuid.uuid4()
    async with maker() as s:
        s.add(CompanyModel(id=company_id, name="Race"))
        await s.flush()
        s.add(
            UserModel(
                id=user_id,
                email=f"race-{user_id.hex[:8]}@example.com",
                company_id=company_id,
                role="owner",
                hashed_password=hash_password("old-pass-1"),
            )
        )
        await s.commit()

    async def change(new: str):
        async with maker() as s:
            try:
                await AuthService(SqlUserRepository(s), None).change_password(user_id, "old-pass-1", new)
                await s.commit()
                return new
            except ValueError:
                await s.rollback()
                return None

    try:
        results = await asyncio.gather(change("first-pass-1"), change("second-pass-2"))
        winners = [r for r in results if r]
        assert len(winners) == 1
        async with maker() as s:
            stored = await SqlUserRepository(s).get_by_id(user_id)
        assert verify_password(winners[0], stored.hashed_password)
        assert stored.token_version == 1
    finally:
        async with maker() as s:
            await s.execute(UserModel.__table__.delete().where(UserModel.id == user_id))
            await s.execute(CompanyModel.__table__.delete().where(CompanyModel.id == company_id))
            await s.commit()
        await engine.dispose()


@pytest.mark.asyncio
async def test_registration_refuses_a_password_a_reset_would_not_take():
    # Registration let 6–7 characters through while a change or a reset asks for 8: such an owner
    # could never change the password. Nothing is made: no company, no user.
    svc, repo = _service(_user())
    with pytest.raises(ValueError, match="at least 8"):
        await svc.register("new@c.com", "short12", "Новая компания")
    assert len(repo.users) == 1
