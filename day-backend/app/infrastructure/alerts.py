"""An unhandled error in production reaches the owner's Telegram chat.

The handler only builds a short line and puts it in a bounded queue, so a log call
from a request, a worker thread or a background worker never waits for the network.
One task started in the lifespan sends the lines.

The text holds no personal data on purpose: SQLAlchemy's and httpx's messages carry
guests' names, phones and tokens. So it names the error's class and where it was
raised, never the message, the arguments or the traceback text.

Production runs one uvicorn process (no --workers), so the limits below are global.
With several processes each would keep its own, and the ceiling would multiply.
"""

import asyncio
import html
import logging
import os
import queue
import threading
import time
from collections import deque
from collections.abc import Callable
from contextvars import ContextVar
from datetime import datetime
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from app.config import settings

# Not "app.alerts" errors: a failed send must not raise an alert about itself.
_OWN_LOGGER = "app.alerts"
logger = logging.getLogger(_OWN_LOGGER)

REPEAT_WINDOW = 30 * 60.0
CEILING = 10
CEILING_WINDOW = 10 * 60.0
_QUEUE_SIZE = 20
_MAX_KEYS = 500
_APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# "METHOD /masked/path" of the request being served; set by the request logging middleware.
current_request: ContextVar[str | None] = ContextVar("alert_request", default=None)

outbox: queue.Queue[str] = queue.Queue(maxsize=_QUEUE_SIZE)


def _where(record: logging.LogRecord) -> tuple[str, str, str]:
    """Exception class and file:line, function of the innermost frame in our code."""
    if not record.exc_info or record.exc_info[0] is None:
        return "-", f"{os.path.basename(record.pathname)}:{record.lineno}", record.funcName
    exc_type, _, tb = record.exc_info
    frames = []
    while tb is not None:
        frames.append((tb.tb_frame.f_code.co_filename, tb.tb_lineno, tb.tb_frame.f_code.co_name))
        tb = tb.tb_next
    ours = [f for f in frames if os.path.abspath(f[0]).startswith(_APP_DIR + os.sep)]
    path, line, func = (ours or frames or [(record.pathname, record.lineno, record.funcName)])[-1]
    path = os.path.abspath(path)
    shown = "app/" + os.path.relpath(path, _APP_DIR) if path.startswith(_APP_DIR + os.sep) else os.path.basename(path)
    return exc_type.__name__, f"{shown}:{line}", func


class AlertHandler(logging.Handler):
    def __init__(self, clock: Callable[[], float] = time.monotonic, out: queue.Queue[str] | None = None) -> None:
        super().__init__(level=logging.ERROR)
        self._clock = clock
        self._out = outbox if out is None else out
        self._lock = threading.Lock()
        self._seen: dict[tuple[str, str, str], list] = {}  # key -> [last sent at, repeats since]
        self._sent: deque[float] = deque()

    def emit(self, record: logging.LogRecord) -> None:
        # uvicorn.error does not propagate to root, so the handler sits on both;
        # if a setup does propagate it, the second call must be a no-op.
        if record.name.startswith(_OWN_LOGGER) or getattr(record, "_alerted", False):
            return
        record._alerted = True
        try:
            exc_class, place, func = _where(record)
            key = (record.name, exc_class, place)
            now = self._clock()
            with self._lock:
                entry = self._seen.setdefault(key, [None, 0])
                while self._sent and now - self._sent[0] > CEILING_WINDOW:
                    self._sent.popleft()
                if (entry[0] is not None and now - entry[0] < REPEAT_WINDOW) or len(self._sent) >= CEILING:
                    entry[1] += 1
                    return
                repeats, entry[0], entry[1] = entry[1], now, 0
                self._sent.append(now)
                if len(self._seen) > _MAX_KEYS:
                    self._seen = {k: v for k, v in self._seen.items() if v[1] or now - v[0] < REPEAT_WINDOW}
            self._out.put_nowait(_text(record.name, exc_class, place, func, repeats))
        except Exception:  # an alert must never break the log call that triggered it
            pass


def _text(logger_name: str, exc_class: str, place: str, func: str, repeats: int) -> str:
    request = current_request.get()
    host = urlparse(settings.PUBLIC_BASE_URL).hostname or "-"
    when = datetime.now(ZoneInfo("Asia/Almaty")).strftime("%d.%m.%Y %H:%M")
    lines = [
        "В Day не сработало действие или не открылась страница."
        if request
        else "В Day не сработала фоновая задача.",
        "Если это повторится, перешлите это сообщение разработчику.",
        "",
        f"Сервер: {host}",
        f"Время: {when} (Алматы)",
        f"Ошибка: {exc_class}",
        f"Место: {place}, {func}",
        f"Журнал: {logger_name}",
    ]
    if request:
        lines.append(f"Запрос: {request}")
    if repeats:
        lines.append(f"Повторов этой ошибки с прошлого сообщения: {repeats}.")
    return html.escape("\n".join(lines), quote=False)


async def alert_worker(stop: asyncio.Event, send: Callable | None = None) -> None:
    """Send what the handler queued. A failed send is dropped: an alert is not worth a retry storm."""
    if send is None:
        from app.domain.messaging.value_objects import Channel
        from app.infrastructure.messaging.factory import get_provider

        send = get_provider(Channel.TELEGRAM).send_text
    while not stop.is_set():
        try:
            text = outbox.get_nowait()
        except queue.Empty:
            try:
                await asyncio.wait_for(stop.wait(), timeout=1.0)
            except TimeoutError:
                pass
            continue
        try:
            await send(settings.ALERTS_TELEGRAM_CHAT_ID, text)
        except Exception as exc:
            # Class only: the text of a failed Telegram call can carry the bot's token.
            logger.warning("Alert could not be sent: %s", type(exc).__name__)


def install() -> None:
    """Attach the handler when a chat is set. uvicorn.error does not reach root, so it gets it too."""
    if not settings.ALERTS_TELEGRAM_CHAT_ID:
        return
    handler = AlertHandler()
    for name in ("", "uvicorn.error"):
        target = logging.getLogger(name)
        # create_app can run more than once in one process (tests): never two handlers.
        for old in [h for h in target.handlers if isinstance(h, AlertHandler)]:
            target.removeHandler(old)
        target.addHandler(handler)
