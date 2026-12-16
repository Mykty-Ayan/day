import asyncio
import logging
import queue

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import settings
from app.infrastructure import alerts
from app.infrastructure.alerts import AlertHandler


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def out() -> queue.Queue[str]:
    return queue.Queue()


@pytest.fixture
def log(clock: Clock, out: queue.Queue[str]):
    """A logger of its own with the handler attached, so tests do not touch root."""
    logger = logging.getLogger("tests.alerts")
    logger.propagate = False
    handler = AlertHandler(clock=clock, out=out)
    logger.addHandler(handler)
    yield logger
    logger.removeHandler(handler)


def _fail(message: str = "boom") -> None:
    raise ValueError(message)


def _error(log: logging.Logger, message: str = "boom") -> None:
    try:
        _fail(message)
    except ValueError:
        log.exception("Something failed")


def _drain(out: queue.Queue[str]) -> list[str]:
    items = []
    while not out.empty():
        items.append(out.get_nowait())
    return items


def test_an_error_is_sent_once_and_names_the_place(log, out):
    _error(log)

    [text] = _drain(out)
    assert "Ошибка: ValueError" in text
    assert "test_alerts.py" in text
    assert "_fail" in text
    assert "Время:" in text and "(Алматы)" in text


def test_repeats_inside_the_window_are_counted_and_reported_after_it(log, out, clock):
    _error(log)
    for _ in range(3):
        clock.now += 60
        _error(log)
    assert len(_drain(out)) == 1

    clock.now += alerts.REPEAT_WINDOW
    _error(log)
    [text] = _drain(out)
    assert "Повторов этой ошибки с прошлого сообщения: 3." in text


def test_the_ceiling_holds_for_different_errors(log, out):
    for exc in [type(f"E{i}", (Exception,), {}) for i in range(alerts.CEILING + 5)]:
        try:
            raise exc("x")
        except Exception:
            log.exception("kinds")
    assert len(_drain(out)) == alerts.CEILING


def test_the_request_is_named_when_there_is_one(log, out):
    token = alerts.current_request.set("POST /api/v1/bookings")
    try:
        _error(log)
    finally:
        alerts.current_request.reset(token)
    [text] = _drain(out)
    assert "Запрос: POST /api/v1/bookings" in text


def test_a_phone_number_in_the_exception_text_is_not_sent(log, out):
    _error(log, "guest +7 702 377 45 67 token=abc123")
    try:
        _fail("Aigerim +77023774567")
    except ValueError:
        log.error("failed for %s", "+77023774567", exc_info=True)

    text = " ".join(_drain(out))
    assert "702" not in text and "77023774567" not in text and "abc123" not in text and "Aigerim" not in text


def test_a_full_queue_does_not_raise(clock):
    small: queue.Queue[str] = queue.Queue(maxsize=1)
    logger = logging.getLogger("tests.alerts.full")
    logger.propagate = False
    logger.addHandler(AlertHandler(clock=clock, out=small))
    for exc in [type(f"F{i}", (Exception,), {}) for i in range(3)]:
        try:
            raise exc("x")
        except Exception:
            logger.exception("kinds")
    assert small.qsize() == 1


def test_a_record_seen_twice_is_sent_once(clock, out):
    handler = AlertHandler(clock=clock, out=out)
    record = logging.LogRecord("uvicorn.error", logging.ERROR, __file__, 1, "x", (), None)
    handler.emit(record)
    handler.emit(record)
    assert len(_drain(out)) == 1


def test_alerts_are_off_without_the_setting(monkeypatch):
    monkeypatch.setattr(settings, "ALERTS_TELEGRAM_CHAT_ID", "")
    before = [h for h in logging.getLogger().handlers if isinstance(h, AlertHandler)]
    alerts.install()
    after = [h for h in logging.getLogger().handlers if isinstance(h, AlertHandler)]
    assert after == before


def test_install_attaches_once_to_root_and_uvicorn(monkeypatch):
    monkeypatch.setattr(settings, "ALERTS_TELEGRAM_CHAT_ID", "1")
    try:
        alerts.install()
        alerts.install()
        for name in ("", "uvicorn.error"):
            assert len([h for h in logging.getLogger(name).handlers if isinstance(h, AlertHandler)]) == 1
    finally:
        for name in ("", "uvicorn.error"):
            for h in [h for h in logging.getLogger(name).handlers if isinstance(h, AlertHandler)]:
                logging.getLogger(name).removeHandler(h)


def test_a_failing_telegram_does_not_raise_or_alert_about_itself(monkeypatch, caplog):
    monkeypatch.setattr(settings, "ALERTS_TELEGRAM_CHAT_ID", "1")
    seen: queue.Queue[str] = queue.Queue()
    handler = AlertHandler(out=seen)
    logging.getLogger().addHandler(handler)
    monkeypatch.setattr(alerts, "outbox", queue.Queue())
    alerts.outbox.put("text")

    async def broken(chat_id: str, text: str) -> None:
        raise RuntimeError("bot123:SECRET unreachable")

    async def run() -> None:
        stop = asyncio.Event()
        task = asyncio.create_task(alerts.alert_worker(stop, send=broken))
        await asyncio.sleep(0.1)
        stop.set()
        await task

    try:
        with caplog.at_level(logging.WARNING, logger="app.alerts"):
            asyncio.run(run())
    finally:
        logging.getLogger().removeHandler(handler)
    assert seen.empty()
    assert "RuntimeError" in caplog.text and "SECRET" not in caplog.text


def test_an_unhandled_exception_in_a_route_gives_one_alert(clock, out):
    app = FastAPI()

    @app.get("/boom")
    def boom() -> None:
        raise ValueError("guest +77023774567")

    from app.main import RequestLoggingMiddleware

    app.add_middleware(RequestLoggingMiddleware)
    handler = AlertHandler(clock=clock, out=out)
    # What uvicorn does for an exception that got out of the app, on the logger that does not propagate.
    uvicorn_error = logging.getLogger("uvicorn.error")
    uvicorn_error.addHandler(handler)
    logging.getLogger().addHandler(handler)
    try:
        with pytest.raises(ValueError) as caught:
            TestClient(app).get("/boom")
        uvicorn_error.error("Exception in ASGI application\n", exc_info=caught.value)
    finally:
        uvicorn_error.removeHandler(handler)
        logging.getLogger().removeHandler(handler)

    [text] = _drain(out)
    assert "Ошибка: ValueError" in text
    assert "77023774567" not in text
