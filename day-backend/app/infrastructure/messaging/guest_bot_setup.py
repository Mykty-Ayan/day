"""Tell Telegram where the guests' bot lives. Run on every boot, like the staff bot's."""

from __future__ import annotations

import logging

from app.application.guest_app.texts import LANGUAGES, TELEGRAM_COMMAND_LANGUAGE, TEXTS
from app.config import settings
from app.infrastructure.messaging.factory import get_guest_provider

logger = logging.getLogger(__name__)

_UPDATES = ["message", "callback_query", "my_chat_member"]


async def register_guest_bot() -> None:
    """Webhook, menu button and commands. Empty GUEST_BOT_TOKEN: nothing is called."""
    if not settings.GUEST_BOT_TOKEN:
        return
    bot = get_guest_provider()

    if settings.GUEST_BOT_WEBHOOK_SECRET:
        try:
            await bot.set_webhook(
                f"{settings.PUBLIC_BASE_URL.rstrip('/')}/api/v1/webhooks/telegram-guest",
                settings.GUEST_BOT_WEBHOOK_SECRET,
                allowed_updates=_UPDATES,
                # A number sent while the new version was rolling out must not be dropped.
                drop_pending_updates=False,
            )
            logger.info("Guest bot webhook registered")
        except Exception:
            logger.exception("Guest bot webhook registration failed")

    try:
        await bot.set_menu_button(settings.guest_app_url, TEXTS["ru"]["menu_button"])
    except Exception:
        logger.exception("Guest bot menu button registration failed")

    for lang in LANGUAGES:
        commands = [
            {"command": name, "description": TEXTS[lang][f"command_{name}"]} for name in ("start", "news", "stop")
        ]
        try:
            await bot.set_commands(commands, TELEGRAM_COMMAND_LANGUAGE[lang])
        except Exception:
            logger.exception("Guest bot commands registration failed")
