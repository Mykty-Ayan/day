"""Redis-based rate limiter middleware for FastAPI."""

from __future__ import annotations

import hashlib
import logging
import re
import time

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from app.config import settings

logger = logging.getLogger(__name__)

# Rate limits per minute
_GET_LIMIT = 100
_MUTATE_LIMIT = 30
# Link previews for chats and search robots read the API through our own nginx, so they all
# share one address: their own bucket keeps a crawl from using up the 100 of a guest's preview.
_PREVIEW_PREFIX = "/api/v1/public/preview/"
_PREVIEW_LIMIT = 600
# The routes that take a password. Token refresh and the Mini App sign-in
# stay on the ordinary limit: a 429 there drops a live session.
_AUTH_LIMIT = 10
_PASSWORD_ROUTES = (
    "/api/v1/auth/login",
    "/api/v1/auth/register",
    "/api/v1/auth/change-password",
    "/api/v1/auth/password-reset/request",
    "/api/v1/auth/password-reset/confirm",
    "/api/v1/auth/login/verify",
    "/api/v1/auth/two-factor",
)

# Pages with no sign-in (guest pages, the iCal feed) ignore credentials: a made-up
# one per request would buy a fresh bucket each time, so they count by address.
_ANONYMOUS_PREFIXES = ("/api/v1/public/", "/api/v1/calendar/")

# A guest booking from a link or a flat's page holds a flat's dates for half an hour:
# a handful a minute from one address is a family, more is someone closing a calendar.
_GUEST_BOOK_LIMIT = 5
# "I have left" and a minibar order on a guest's page share it too, and so do the
# phone digits that open a guest's page from the flat's.
_GUEST_BOOK = re.compile(
    r"^/api/v1/public/((stays|offers)/[^/]+/book|stays/[^/]+/here|guest/[^/]+/(checked-out|orders|orders/\d+/cancel))$"
)

# The guests' app signs in by Telegram's signature, which needs no credential, so it counts by
# address. After an announcement many guests open the app at once from one mobile network.
_GUEST_SESSION = "/api/v1/guest-app/session"
_GUEST_SESSION_LIMIT = 60

# Paths excluded from rate limiting
_EXCLUDED_PATHS = {"/api/v1/health", "/health"}
# Provider webhooks: a 429 makes Telegram and whapi redeliver the same update
# instead of backing off, so throttling them makes the burst worse.
_EXCLUDED_PREFIXES = ("/api/v1/webhooks/",)


def _get_redis():
    """Lazily create a Redis connection. Returns None if unavailable."""
    try:
        import redis

        return redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_connect_timeout=1)
    except Exception:
        logger.warning("Redis unavailable for rate limiting, requests will pass through")
        return None


def _bucket_owner(request: Request) -> str:
    """Who this request counts against.

    The limiter runs before auth, so the company is not known yet. The caller's
    own credential is the closest stable identity: one key or one login token
    gets one bucket, and a busy integration cannot use up the limit of every
    other user. Anonymous calls fall back to the client address, which uvicorn
    takes from X-Forwarded-For (FORWARDED_ALLOW_IPS in the Dockerfile).

    Login and register always count by address: they need no credential, so
    keying them on a header let a guesser buy a fresh bucket per attempt.
    """
    path = request.url.path
    if path not in _PASSWORD_ROUTES and path != _GUEST_SESSION and not path.startswith(_ANONYMOUS_PREFIXES):
        for header in ("x-api-key", "authorization"):
            value = request.headers.get(header)
            if value:
                return f"{header}:{hashlib.sha256(value.encode()).hexdigest()[:16]}"
    return f"ip:{request.client.host if request.client else 'unknown'}"


def _limit_for(request: Request) -> tuple[str, int]:
    """The bucket name and per-minute limit for this request."""
    if request.url.path in _PASSWORD_ROUTES:
        return "auth", _AUTH_LIMIT
    if request.url.path == _GUEST_SESSION:
        return "guestsession", _GUEST_SESSION_LIMIT
    if request.method.upper() == "POST" and _GUEST_BOOK.match(request.url.path):
        return "guestbook", _GUEST_BOOK_LIMIT
    if request.method.upper() == "GET" and request.url.path.startswith(_PREVIEW_PREFIX):
        return "preview", _PREVIEW_LIMIT
    if request.method.upper() == "GET":
        return "get", _GET_LIMIT
    return "mutate", _MUTATE_LIMIT


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app) -> None:
        super().__init__(app)
        self._redis = None
        self._redis_checked = False

    def _ensure_redis(self):
        if not self._redis_checked:
            self._redis = _get_redis()
            self._redis_checked = True
        return self._redis

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        # Skip excluded paths
        if request.url.path in _EXCLUDED_PATHS:
            return await call_next(request)
        if request.url.path.startswith(_EXCLUDED_PREFIXES):
            return await call_next(request)

        # Never rate-limit CORS preflight: browsers auto-send OPTIONS and a 429
        # here would short-circuit before the CORS middleware, so the browser
        # would report an opaque CORS failure instead of a rate-limit response.
        if request.method.upper() == "OPTIONS":
            return await call_next(request)

        r = self._ensure_redis()
        if r is None:
            # Graceful fallback: no rate limiting if Redis unavailable
            return await call_next(request)

        owner = _bucket_owner(request)
        bucket, limit = _limit_for(request)
        window = 60  # 1 minute window

        now = int(time.time())
        window_start = now - (now % window)
        key = f"ratelimit:{owner}:{bucket}:{window_start}"

        try:
            pipe = r.pipeline()
            pipe.incr(key)
            pipe.expire(key, window + 1)
            results = pipe.execute()
            current = results[0]
        except Exception:
            logger.warning("Rate limiter Redis error, allowing request through")
            return await call_next(request)

        remaining = max(0, limit - current)
        reset_at = window_start + window

        if current > limit:
            return JSONResponse(
                status_code=429,
                content={"detail": "Rate limit exceeded. Please try again later."},
                headers={
                    "X-RateLimit-Limit": str(limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Reset": str(reset_at),
                },
            )

        response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        response.headers["X-RateLimit-Reset"] = str(reset_at)
        return response
