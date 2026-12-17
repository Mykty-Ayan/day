"""The guest's token and the doors it opens: only /guest-app/, and nothing of a host's.

No database here: every refusal below must come before a query, and the session the
app gets is a trap that fails the test on any use.
"""

from __future__ import annotations

import logging
import time
import uuid

import pytest
from fastapi.security import HTTPAuthorizationCredentials
from httpx import ASGITransport, AsyncClient
from starlette.requests import Request

from app.config import settings
from app.infrastructure.database import get_session
from app.infrastructure.rate_limiter import _bucket_owner, _limit_for
from app.infrastructure.security import create_access_token, create_guest_token, decode_token
from app.main import _redact_query, app
from app.presentation.api.guest_deps import optional_guest
from tests.test_telegram_miniapp import _init_data

GUEST_BOT = "777:guest-bot-token"
STAFF_BOT = "123456:test-bot-token"


class _NoDatabase:
    """A session that fails the test the moment anything asks it for data."""

    def __getattr__(self, name):
        raise AssertionError(f"the database was asked ({name}) before the token was checked")


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", GUEST_BOT)
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", STAFF_BOT)
    app.dependency_overrides[get_session] = lambda: _NoDatabase()
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            yield c
    finally:
        app.dependency_overrides.pop(get_session, None)


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _guest_token() -> str:
    return create_guest_token(uuid.uuid4(), 0)


def _host_token() -> str:
    return create_access_token(uuid.uuid4(), uuid.uuid4(), "owner")


class TestTheToken:
    def test_a_guest_token_carries_no_company_and_no_role_and_lives_twelve_hours(self):
        account_id = uuid.uuid4()
        payload = decode_token(create_guest_token(account_id, 3))
        assert payload["type"] == "guest" and payload["sub"] == str(account_id) and payload["tv"] == 3
        assert "company_id" not in payload and "role" not in payload
        assert abs(payload["exp"] - (time.time() + 12 * 3600)) < 60


CABINET = [
    ("GET", "/api/v1/auth/me"),
    ("GET", "/api/v1/bookings"),
    ("POST", "/api/v1/bookings"),
    ("GET", "/api/v1/gantt"),
    ("GET", "/api/v1/guests"),
    ("GET", "/api/v1/properties"),
    ("GET", "/api/v1/expenses"),
    ("GET", "/api/v1/guest-orders"),
    ("GET", "/api/v1/settings"),
    ("GET", "/api/v1/site"),
    ("GET", "/api/v1/tags"),
    ("GET", "/api/v1/users"),
    ("GET", "/api/v1/agents"),
]


@pytest.mark.parametrize(("method", "path"), CABINET)
async def test_a_guest_token_opens_nothing_in_the_cabinet(client, method, path):
    response = await client.request(method, path, headers=_bearer(_guest_token()), json={})
    assert response.status_code == 401


GUEST_APP = [("GET", "/api/v1/guest-app/me"), ("PATCH", "/api/v1/guest-app/me"), ("GET", "/api/v1/guest-app/bookings")]


@pytest.mark.parametrize(("method", "path"), GUEST_APP)
@pytest.mark.parametrize(
    "headers",
    [
        {},
        _bearer("made-up"),
        _bearer(_host_token()),
        {"X-API-Key": "day_sk_" + "a" * 43},
        # Signed by somebody else's secret.
        _bearer(create_guest_token(uuid.uuid4(), 0)[:-4] + "AAAA"),
    ],
    ids=["nothing", "made-up", "host", "api-key", "bad-signature"],
)
async def test_only_a_guest_token_opens_the_guest_app(client, method, path, headers):
    response = await client.request(method, path, headers=headers, json={})
    assert response.status_code == 401


class TestOptionalGuest:
    @pytest.mark.parametrize("token", [None, "made-up", _host_token()])
    async def test_anything_but_a_guest_token_is_nobody_and_costs_no_query(self, token):
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token) if token else None
        assert await optional_guest(credentials, _NoDatabase()) is None


class TestSignIn:
    async def test_without_the_guests_bot_the_sign_in_is_off(self, client, monkeypatch):
        monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", "")
        response = await client.post("/api/v1/guest-app/session", json={"init_data": _init_data(token=STAFF_BOT)})
        assert response.status_code == 503

    async def test_the_staff_bots_signature_does_not_fit(self, client):
        response = await client.post("/api/v1/guest-app/session", json={"init_data": _init_data(token=STAFF_BOT)})
        assert response.status_code == 401

    async def test_an_old_signature_does_not_fit(self, client):
        old = _init_data(auth_date=int(time.time()) - 2 * 86400, token=GUEST_BOT)
        response = await client.post("/api/v1/guest-app/session", json={"init_data": old})
        assert response.status_code == 401

    async def test_a_tampered_one_does_not_fit(self, client):
        forged = _init_data(token=GUEST_BOT).replace("777001", "777002")
        response = await client.post("/api/v1/guest-app/session", json={"init_data": forged})
        assert response.status_code == 401

    async def test_the_guests_bot_signature_does_not_open_the_cabinet(self, client):
        # The other way round: the staff Mini App's sign-in takes the staff bot only.
        response = await client.post("/api/v1/auth/telegram-miniapp", json={"init_data": _init_data(token=GUEST_BOT)})
        assert response.status_code == 401


class TestPublicConfig:
    @pytest.mark.parametrize(
        ("username", "token", "expected"),
        [("day_guest_bot", GUEST_BOT, "day_guest_bot"), ("", GUEST_BOT, None), ("day_guest_bot", "", None)],
    )
    async def test_the_bot_to_link_to(self, client, monkeypatch, username, token, expected):
        monkeypatch.setattr(settings, "GUEST_BOT_USERNAME", username)
        monkeypatch.setattr(settings, "GUEST_BOT_TOKEN", token)
        response = await client.get("/api/v1/public/config")
        assert response.status_code == 200 and response.json() == {"guest_bot": expected}


def _request(path: str, method: str = "GET", headers: dict | None = None, ip: str = "10.0.0.1") -> Request:
    return Request(
        {
            "type": "http",
            "method": method,
            "path": path,
            "headers": [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()],
            "client": (ip, 1234),
        }
    )


class TestRateLimit:
    def test_the_sign_in_counts_by_address_sixty_a_minute(self):
        a = _request("/api/v1/guest-app/session", "POST", _bearer("a"))
        b = _request("/api/v1/guest-app/session", "POST", _bearer("b"))
        assert _bucket_owner(a) == _bucket_owner(b) == "ip:10.0.0.1"
        assert _limit_for(a) == ("guestsession", 60)

    def test_the_rest_counts_by_the_token(self):
        a = _request("/api/v1/guest-app/bookings", headers=_bearer("a"))
        b = _request("/api/v1/guest-app/bookings", headers=_bearer("b"))
        assert _bucket_owner(a) != _bucket_owner(b)
        assert _bucket_owner(a).startswith("authorization:")
        assert _limit_for(a) == ("get", 100)


class TestLogs:
    def test_init_data_in_an_address_is_masked(self):
        assert _redact_query("init_data=user%3D1%26hash%3Dabc&x=1") == "init_data=***&x=1"

    async def test_neither_the_signature_nor_the_token_reaches_the_request_log(self, client, caplog):
        # Both refused, so no database is needed: the log line is written all the same.
        init_data, token = _init_data(token=GUEST_BOT), _guest_token()[:-4] + "AAAA"
        with caplog.at_level(logging.INFO, logger="app.requests"):
            await client.post("/api/v1/guest-app/session", json={"init_data": init_data[:-2] + "00"})
            await client.get("/api/v1/guest-app/bookings", headers=_bearer(token))
        records = [r for r in caplog.records if r.name == "app.requests"]
        assert len(records) == 2
        text = caplog.text + "".join(str(r.__dict__) for r in records)
        assert init_data[:40] not in text and "hash" not in text and token not in text
