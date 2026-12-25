"""What opens something by itself stays out of the logs: more people read a log than were
given the link. A webhook's secret, a guest's page, a personal link, a guest's phone, and
the bot's token in the address of every message sent.
"""

import logging

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.main import _redact_path, _redact_query, _RedactAccessLog, app


@pytest.mark.parametrize(
    ("path", "logged"),
    [
        ("/api/v1/webhooks/whatsapp/s3cret", "/api/v1/webhooks/whatsapp/***"),
        ("/api/v1/webhooks/channex/s3cret", "/api/v1/webhooks/channex/***"),
        ("/api/v1/public/guest/s3cret", "/api/v1/public/guest/***"),
        ("/api/v1/public/guest/s3cret/orders/7/cancel", "/api/v1/public/guest/***/orders/7/cancel"),
        ("/api/v1/public/offers/s3cret/book", "/api/v1/public/offers/***/book"),
        ("/api/v1/public/preview/o/s3cret", "/api/v1/public/preview/o/***"),
        ("/api/v1/recent-chats/77010000000", "/api/v1/recent-chats/***"),
        # Public or no key at all: the log stays useful.
        ("/api/v1/public/stays/knz82cx", "/api/v1/public/stays/knz82cx"),
        ("/api/v1/webhooks/telegram", "/api/v1/webhooks/telegram"),
        ("/api/v1/bookings", "/api/v1/bookings"),
    ],
)
def test_the_path_is_logged_without_what_opens_it(path, logged):
    assert _redact_path(path) == logged


def test_the_booking_code_a_device_remembers_is_not_logged():
    assert _redact_query("mine=s3cret") == "mine=***"


def test_the_secret_of_a_flats_sticker_is_not_logged():
    assert _redact_query("key=s3cret&mine=s3cret") == "key=***&mine=***"


def _access_line(path: str) -> str:
    record = logging.LogRecord(
        "uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d', ("1.2.3.4:5", "GET", path, "1.1", 200), None
    )
    assert _RedactAccessLog().filter(record)
    return record.getMessage()


def test_the_servers_own_access_line_is_masked_too():
    assert "s3cret" not in _access_line("/api/v1/public/guest/s3cret")
    assert "s3cret" not in _access_line("/api/v1/public/stays/knz82cx/here?mine=s3cret")
    assert '"GET /api/v1/bookings?page=2 HTTP' in _access_line("/api/v1/bookings?page=2")


@pytest.mark.asyncio
async def test_a_request_is_logged_without_the_secret(caplog, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "WHAPI_WEBHOOK_SECRET", "the-real-one")
    with caplog.at_level(logging.INFO, logger="app.requests"):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            assert (await client.post("/api/v1/webhooks/whatsapp/s3cret", json={})).status_code == 403
    (record,) = [r for r in caplog.records if r.name == "app.requests"]
    assert record.request_data["path"] == "/api/v1/webhooks/whatsapp/***"
    assert "s3cret" not in record.getMessage()


@pytest.mark.asyncio
async def test_the_bots_token_is_not_logged_with_every_message(caplog):
    # httpx logs each address it calls at INFO; the root logger lets INFO through.
    assert logging.getLogger("httpx").getEffectiveLevel() == logging.WARNING
    async with AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200))) as client:
        await client.post("https://api.telegram.org/bots3cret/sendMessage")
    assert "s3cret" not in caplog.text
