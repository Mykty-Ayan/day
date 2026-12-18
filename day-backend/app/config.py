from pathlib import Path

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/day"
    REDIS_URL: str = "redis://localhost:6379/0"

    S3_ENDPOINT: str = Field(
        default="http://localhost:9000",
        validation_alias=AliasChoices("S3_ENDPOINT", "S3_ENDPOINT_URL"),
    )
    S3_PUBLIC_ENDPOINT: str | None = None
    S3_MAX_DOWNLOAD_BYTES: int = 25 * 1024 * 1024
    S3_MAX_UPLOAD_BYTES: int = 20 * 1024 * 1024
    # A check-in video: a minute from a phone.
    S3_MAX_VIDEO_BYTES: int = 50 * 1024 * 1024
    S3_ACCESS_KEY: str = ""
    S3_SECRET_KEY: str = ""
    S3_BUCKET: str = Field(
        default="day-uploads",
        validation_alias=AliasChoices("S3_BUCKET", "S3_BUCKET_NAME"),
    )

    JWT_SECRET: str = Field(default=..., min_length=16)
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30

    CORS_ORIGINS: list[str] = ["http://localhost:5173", "https://frontend-dev-62e8.up.railway.app"]

    # Default clock times applied to daily bookings whose check-in/check-out
    # arrive as a bare date (or midnight). Hourly bookings carry explicit times.
    DEFAULT_CHECK_IN_HOUR: int = 14
    DEFAULT_CHECK_OUT_HOUR: int = 12
    # The night audit: the reports turn the day at this hour, not at midnight. A flat
    # taken at 04:00 is sold for the night before (owner, 14 Dec 2026; see analytics/ledger.py).
    NIGHT_AUDIT_HOUR: int = 4

    AI_SERVICE_URL: str = "http://ai-service:8001" if Path("/.dockerenv").exists() else "http://localhost:8001"

    # Public HTTPS origin of this API. Both bots register webhooks against it,
    # so it must be the address the provider can actually reach.
    PUBLIC_BASE_URL: str = "http://localhost:8000"

    # Public HTTPS origin of the guests' side of the web app: the links handed to
    # guests (/g/, /o/, a flat's page) are built on it.
    PUBLIC_APP_URL: str = "http://localhost:5173"
    # Public HTTPS origin of the cabinet, when it has its own (app.… beside the
    # guests' day.…, since 10 Dec 2026). The Mini App lives at `/tma` under it, and
    # Telegram will only accept an https URL for the menu button. Empty: the
    # cabinet shares PUBLIC_APP_URL.
    PUBLIC_CABINET_URL: str = ""

    # Telegram — host-facing bot. The secret is echoed back by Telegram in the
    # X-Telegram-Bot-Api-Secret-Token header on every webhook delivery.
    TELEGRAM_BOT_TOKEN: str = ""
    TELEGRAM_WEBHOOK_SECRET: str = ""
    # Label on the bot's menu button, the one that opens the Mini App. The
    # bot's own copy sends people to it by name — "откройте «Панель»" — so the
    # two have to agree, and renaming the button means changing that copy too.
    TELEGRAM_MENU_BUTTON_TEXT: str = "Панель"
    # The chat an unhandled error is sent to, through the same bot. Empty: no alerts.
    ALERTS_TELEGRAM_CHAT_ID: str = ""

    # A company's tick of the catalogue box goes straight to «approved», with no look from Day.
    # For the stand and the browser tests only; production leaves it off.
    CATALOG_AUTO_APPROVE: bool = False

    # Telegram — the guests' bot (a second bot, with its own token). Empty token: the
    # bot is off everywhere. It never falls back to TELEGRAM_BOT_TOKEN.
    GUEST_BOT_TOKEN: str = ""
    GUEST_BOT_WEBHOOK_SECRET: str = ""
    # The bot's @name without "@", for the links the pages show.
    GUEST_BOT_USERNAME: str = ""

    # WhatsApp via whapi.cloud — guest-facing bot.
    WHAPI_TOKEN: str = ""
    WHAPI_API_URL: str = "https://gate.whapi.cloud"
    WHAPI_WEBHOOK_SECRET: str = ""

    # Channex — channel manager (OTA distribution). The webhook secret is a
    # path segment on /webhooks/channex/{secret}, same scheme as whapi.
    CHANNEX_API_URL: str = "https://staging.channex.io"
    CHANNEX_API_KEY: str = ""
    CHANNEX_WEBHOOK_SECRET: str = ""

    # Assistant — the operator asks in words, the model answers by calling the
    # same API they would have tapped. Without a key the endpoint reports that
    # it is switched off rather than failing mid-conversation.
    ASSISTANT_API_KEY: str = ""
    ASSISTANT_API_URL: str = "https://openrouter.ai/api/v1"
    ASSISTANT_MODEL: str = "google/gemini-3.7-flash"
    # Transcription is a different job from answering: it needs audio input but
    # no tool calling and no reasoning, so it can run on a cheaper model. Empty
    # means "whatever ASSISTANT_MODEL is", which is how it behaved before this
    # knob existed.
    ASSISTANT_TRANSCRIBE_MODEL: str = ""
    ASSISTANT_TIMEOUT_SECONDS: int = 45

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8"}

    @property
    def mini_app_url(self) -> str:
        return f"{(self.PUBLIC_CABINET_URL or self.PUBLIC_APP_URL).rstrip('/')}/tma"

    @property
    def guest_app_url(self) -> str:
        # The guests' domain, not the cabinet's: the guest's app lives beside /g/ and the catalog.
        return f"{self.PUBLIC_APP_URL.rstrip('/')}/me"


settings = Settings()
