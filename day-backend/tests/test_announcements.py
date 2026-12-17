"""Announcements without a database: what fits Telegram, what the guest reads, the photo that is
stored, the pace of the mailing and how a photo is sent."""

from __future__ import annotations

import io
import uuid

import pytest
from PIL import Image

from app.application.guest_app.announcements import (
    LIMIT_WITH_PHOTO,
    LIMIT_WITHOUT_PHOTO,
    counted_length,
    limit_for,
    normalise,
    title_of,
    utf16_len,
)
from app.application.guest_app.messages import (
    PhotoRef,
    announcement_markup,
    announcement_path,
    open_in_app,
    render_announcement,
)
from app.application.guest_app.texts import FOOTERS
from app.infrastructure.guest_message_worker import Pacer
from app.infrastructure.messaging import announcement_sender
from app.infrastructure.messaging.providers import ProviderBadFile, ProviderBlocked, ProviderError
from app.infrastructure.storage.photo_copies import BadProportionsError, announcement_jpeg

APP = "https://day.example.com/me"


class TestWhatFitsTelegram:
    def test_the_longest_footer_is_kept_free_whatever_the_guest_s_language(self):
        longest = max(utf16_len(f"\n\n{f}") for f in FOOTERS.values())
        assert counted_length("abc") == 3 + longest

    def test_limits_are_1024_with_a_photo_and_4096_without(self):
        assert (limit_for(True), limit_for(False)) == (LIMIT_WITH_PHOTO, LIMIT_WITHOUT_PHOTO) == (1024, 4096)

    def test_an_emoji_takes_two_units_not_one(self):
        assert utf16_len("a😀") == 3 and utf16_len("Алматы") == 6

    def test_markup_and_escapes_are_not_counted_only_the_text_the_guest_reads(self):
        typed = "Скидки <b> & ещё"
        # The guest reads `<`, `>` and `&` as one character each, not as &lt; &gt; &amp;.
        assert counted_length(typed) - counted_length("x" * len(typed)) == 0
        assert "&amp;" in render_announcement(typed, "ru") and "<b> " not in render_announcement(typed, "ru")

    def test_the_text_is_trimmed_and_lines_are_unified(self):
        assert normalise("  Заголовок\r\nстрока\r\n\n ") == "Заголовок\nстрока"


class TestWhatTheGuestReads:
    def test_first_line_bold_the_rest_as_typed_then_the_way_to_stop_in_the_guests_language(self):
        text = "Зима <в> Алматы\nСкидка 15 % & подарок\n\nПосле пустой строки"
        assert render_announcement(text, "ru") == (
            "<b>Зима &lt;в&gt; Алматы</b>\nСкидка 15 % &amp; подарок\n\nПосле пустой строки"
            "\n\nНе присылать новости: /stop"
        )
        assert render_announcement("One line", "en") == "<b>One line</b>\n\nStop the news: /stop"
        assert render_announcement("Бір жол", "kz").endswith("/stop")

    def test_title_is_the_first_line(self):
        assert title_of("Зима\nСкидка") == "Зима"

    def test_the_button_leads_to_the_catalogue_or_to_a_host_with_his_code(self):
        assert announcement_path(None, None) == "/"
        assert announcement_path("alty-n", None) == "/alty-n"
        assert announcement_path("alty-n", "ЗИМА 15") == "/alty-n?promo=%D0%97%D0%98%D0%9C%D0%90%2015"
        button = announcement_markup("Смотреть", APP, announcement_path("alty-n", "ZIMA15"))["inline_keyboard"][0][0]
        assert button["text"] == "Смотреть"
        assert button["web_app"]["url"] == f"{APP}?go=%2Falty-n%3Fpromo%3DZIMA15"
        assert open_in_app(APP, "/") == f"{APP}?go=%2F"


def _picture(size=(4000, 3000), mode="RGB", **save):
    out = io.BytesIO()
    Image.new(mode, size, "red").save(out, **save)
    return out.getvalue()


def _with_gps() -> bytes:
    exif = Image.Exif()
    exif[0x010F] = "PhoneMaker"
    exif[0x8825] = {1: "N", 2: (43.0, 15.0, 0.0), 3: "E", 4: (76.0, 57.0, 0.0)}  # the flat's GPS point
    return _picture(format="JPEG", exif=exif.tobytes(), icc_profile=b"x" * 40)


class TestPhoto:
    def test_stored_as_a_jpeg_of_at_most_2560_px_with_no_metadata(self):
        source = _with_gps()
        assert Image.open(io.BytesIO(source)).getexif().get(0x8825)  # the test picture really has a GPS point

        stored = Image.open(io.BytesIO(announcement_jpeg(source)))

        assert stored.format == "JPEG"
        assert max(stored.size) == 2560 and stored.size == (2560, 1920)
        assert len(stored.getexif()) == 0 and not stored.info.get("exif") and "icc_profile" not in stored.info

    def test_a_png_with_transparency_becomes_a_jpeg(self):
        stored = Image.open(io.BytesIO(announcement_jpeg(_picture((300, 200), "RGBA", format="PNG"))))
        assert stored.format == "JPEG" and stored.mode == "RGB"

    def test_a_small_photo_is_not_enlarged(self):
        assert Image.open(io.BytesIO(announcement_jpeg(_picture((800, 600), format="JPEG")))).size == (800, 600)

    def test_a_photo_telegram_would_refuse_by_its_proportions_is_refused_here(self):
        with pytest.raises(BadProportionsError):
            announcement_jpeg(_picture((2500, 100), format="PNG"))  # 25 : 1; Telegram takes up to 20 : 1

    def test_something_that_is_not_a_picture_is_refused(self):
        with pytest.raises(Exception):
            announcement_jpeg(b"\xff\xd8\xff not a jpeg")


class TestPace:
    async def test_25_a_second_and_no_real_sleeping(self):
        clock = [100.0]
        slept: list[float] = []

        async def sleep(seconds: float) -> None:
            slept.append(seconds)
            clock[0] += seconds

        pacer = Pacer(25, clock=lambda: clock[0], sleep=sleep)
        started = clock[0]
        for _ in range(1000):
            await pacer.wait()

        # 1000 messages: the first goes at once, the rest are 1/25 s apart: 39.96 s, not forty rounds.
        assert clock[0] - started == pytest.approx(999 / 25)
        assert max(slept) <= 1 / 25 + 1e-9

    async def test_after_a_pause_there_is_no_burst(self):
        clock = [0.0]

        async def sleep(seconds: float) -> None:
            clock[0] += seconds

        pacer = Pacer(25, clock=lambda: clock[0], sleep=sleep)
        await pacer.wait()
        clock[0] += 60  # a long gap between two rounds
        await pacer.wait()
        before = clock[0]
        await pacer.wait()
        assert clock[0] - before == pytest.approx(1 / 25)


class FakeBot:
    def __init__(self, *, bad_file_ids=(), send_error: Exception | None = None):
        self.calls: list[tuple[str, str | bytes, str]] = []
        self.bad_file_ids = set(bad_file_ids)
        self.send_error = send_error

    async def send_message(self, to, text, *, reply_markup=None):
        self.calls.append(("text", "", text))

    async def send_photo(self, to, photo, caption, *, reply_markup=None):
        if self.send_error:
            raise self.send_error
        if isinstance(photo, str) and photo in self.bad_file_ids:
            raise ProviderBadFile("wrong file identifier")
        self.calls.append(("photo", photo, caption))
        return "NEW-FILE-ID"


class TestSendingAPhoto:
    async def _send(self, bot, photo, remembered):
        async def read(key):
            return b"JPEG-BYTES"

        async def remember(ref, file_id):
            remembered.append(file_id)

        await announcement_sender.deliver(bot, "1", "caption", None, photo, read_photo=read, remember=remember)

    async def test_uploaded_once_then_sent_by_the_file_id(self):
        bot, remembered = FakeBot(), []
        ref = PhotoRef(uuid.uuid4(), "announcements/x.jpg", None)
        await self._send(bot, ref, remembered)
        assert bot.calls[0][1] == b"JPEG-BYTES" and remembered == ["NEW-FILE-ID"]

        later = PhotoRef(ref.announcement_id, ref.key, "NEW-FILE-ID")
        for _ in range(3):
            await self._send(bot, later, remembered)
        assert [c[1] for c in bot.calls[1:]] == ["NEW-FILE-ID"] * 3
        assert remembered == ["NEW-FILE-ID"]  # nothing uploaded and nothing rewritten

    async def test_a_file_id_telegram_refuses_is_forgotten_and_the_file_goes_up_again_once(self):
        bot, remembered = FakeBot(bad_file_ids={"STALE"}), []
        await self._send(bot, PhotoRef(uuid.uuid4(), "announcements/x.jpg", "STALE"), remembered)
        assert [c[1] for c in bot.calls] == [b"JPEG-BYTES"] and remembered == [None, "NEW-FILE-ID"]

    async def test_a_second_refusal_is_an_error_not_a_loop(self):
        refusing = FakeBot(send_error=ProviderError("Telegram returned 400: PHOTO_INVALID_DIMENSIONS"))
        with pytest.raises(ProviderError):
            await self._send(refusing, PhotoRef(uuid.uuid4(), "announcements/x.jpg", None), [])
        assert refusing.calls == []

    async def test_a_test_to_a_chat_the_bot_cannot_write_to_asks_to_start_the_bot(self):
        from app.application.guest_app.announcements import Refused, TelegramGone

        async def read(key):
            return b""

        async def remember(ref, file_id):
            return None

        for error in (ProviderBlocked("403"), ProviderError("Telegram returned 400: Bad Request: chat not found")):
            with pytest.raises(TelegramGone):
                await announcement_sender.deliver_test(
                    FakeBot(send_error=error), "1", "t", None, PhotoRef(uuid.uuid4(), "k", None),
                    read_photo=read, remember=remember,
                )
        with pytest.raises(Refused) as failed:
            await announcement_sender.deliver_test(
                FakeBot(send_error=ProviderError("Telegram returned 502")), "1", "t", None,
                PhotoRef(uuid.uuid4(), "k", None), read_photo=read, remember=remember,
            )
        assert (failed.value.status, failed.value.code) == (502, "telegram_failed")
