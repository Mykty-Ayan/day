"""What the guests' bot does with each update, over an in-memory account store."""

from __future__ import annotations

from datetime import datetime

import pytest

from app.application.guest_app.service import (
    NEWS_NO,
    NEWS_YES,
    GuestAppService,
    new_referral_code,
    telegram_phone,
)
from app.domain.guest_app.entities import REFERRAL_ALPHABET, GuestAccount
from app.domain.guest_app.repositories import AccountClash, GuestAccountRepository

NOW = datetime(2026, 12, 17, 12, 0)
APP_URL = "https://day.example.com/me"
KZ = "+77471234567"
RU = "+79161234567"


class FakeAccounts(GuestAccountRepository):
    """Enforces the same unique values the table does."""

    def __init__(self, upcoming: int = 0) -> None:
        self.rows: dict = {}
        self.upcoming = upcoming
        self.clash_next_add = False
        self.counted_phones: list[str] = []

    def _check(self, account: GuestAccount) -> None:
        for other in self.rows.values():
            if other.id == account.id:
                continue
            if other.phone == account.phone or other.referral_code == account.referral_code:
                raise AccountClash("phone or code")
            if account.telegram_id is not None and other.telegram_id == account.telegram_id:
                raise AccountClash("telegram")

    async def get_by_id(self, account_id):
        return self.rows.get(account_id)

    async def get_by_phone(self, phone):
        return next((a for a in self.rows.values() if a.phone == phone), None)

    async def get_by_telegram_id(self, telegram_id):
        return next((a for a in self.rows.values() if a.telegram_id == telegram_id), None)

    async def add(self, account):
        if self.clash_next_add:
            # Another request got there first: its row is now in the table.
            self.clash_next_add = False
            rival = GuestAccount(phone=account.phone, referral_code="RIVAL22", telegram_id=None)
            self.rows[rival.id] = rival
            raise AccountClash("phone")
        self._check(account)
        self.rows[account.id] = account

    async def save(self, account):
        self._check(account)
        self.rows[account.id] = account

    async def count_upcoming_bookings(self, phone, now):
        self.counted_phones.append(phone)
        return self.upcoming


@pytest.fixture
def accounts() -> FakeAccounts:
    return FakeAccounts()


@pytest.fixture
def bot(accounts) -> GuestAppService:
    return GuestAppService(accounts, app_url=APP_URL, now=lambda: NOW)


def text_update(tg_id: int, text: str, **sender) -> dict:
    return {"message": {"from": {"id": tg_id, **sender}, "chat": {"id": tg_id, "type": "private"}, "text": text}}


def contact_update(tg_id: int, phone: str, user_id: int | None = ..., **sender) -> dict:
    contact = {"phone_number": phone, "first_name": "Aida"}
    contact["user_id"] = tg_id if user_id is ... else user_id
    if contact["user_id"] is None:
        del contact["user_id"]
    return {
        "message": {
            "from": {"id": tg_id, "first_name": "Aida", **sender},
            "chat": {"id": tg_id, "type": "private"},
            "contact": contact,
        }
    }


class TestReferralCode:
    def test_seven_characters_from_the_plan_alphabet(self):
        for _ in range(50):
            code = new_referral_code()
            assert len(code) == 7
            assert set(code) <= set(REFERRAL_ALPHABET)


class TestTelegramPhone:
    @pytest.mark.parametrize(
        "given, expected",
        [
            ("77471234567", KZ),  # Kazakh, no plus
            ("+77471234567", KZ),
            ("79161234567", RU),  # Russian, no plus: no "7" is put in front
            ("+79161234567", RU),
            ("998901234567", "+998901234567"),
            ("7 (747) 123-45-67", KZ),
        ],
    )
    def test_read_as_international(self, given, expected):
        assert telegram_phone(given) == expected

    @pytest.mark.parametrize("given", [None, "", "abc", "12345"])
    def test_not_a_number(self, given):
        assert telegram_phone(given) is None


class TestContact:
    async def test_a_new_number_makes_an_account_with_the_name_and_language(self, bot, accounts):
        replies = await bot.handle_update(contact_update(10, "77471234567", language_code="kk"))

        account = await accounts.get_by_phone(KZ)
        assert (account.telegram_id, account.name, account.language) == (10, "Aida", "kz")
        assert account.wants_news is None
        assert len(account.referral_code) == 7
        assert replies[0].markup == {"remove_keyboard": True}
        assert replies[0].text == "Нөмір байланыстырылды."

    async def test_the_russian_number_is_kept_whole(self, bot, accounts):
        await bot.handle_update(contact_update(11, "79161234567"))

        assert (await accounts.get_by_phone(RU)).telegram_id == 11

    async def test_the_news_question_cabinet_button_and_count_follow(self, bot, accounts):
        accounts.upcoming = 2

        replies = await bot.handle_update(contact_update(10, "77471234567"))

        assert "Предстоящие брони: 2." in replies[1].text
        assert "Присылать новости" in replies[1].text
        rows = replies[1].markup["inline_keyboard"]
        assert [b["callback_data"] for b in rows[0]] == [NEWS_YES, NEWS_NO]
        assert rows[1] == [{"text": "Открыть кабинет", "web_app": {"url": APP_URL}}]
        assert accounts.counted_phones == [KZ]

    async def test_no_stays_ahead_is_said_in_words(self, bot, accounts):
        replies = await bot.handle_update(contact_update(10, "77471234567"))

        assert "Предстоящих броней пока нет." in replies[1].text
        assert ": 0" not in replies[1].text

    async def test_no_stays_ahead_in_each_language(self, bot, accounts):
        kz = await bot.handle_update(contact_update(10, "77471234567", language_code="kk"))
        en = await bot.handle_update(contact_update(11, "79161234567", language_code="en"))

        assert "Алдағы брондар әзірге жоқ." in kz[1].text
        assert "No upcoming bookings yet." in en[1].text

    async def test_someone_elses_contact_is_refused(self, bot, accounts):
        replies = await bot.handle_update(contact_update(10, "77471234567", user_id=999))

        assert accounts.rows == {}
        assert replies[0].markup["keyboard"][0][0]["request_contact"] is True

    async def test_a_contact_without_user_id_is_refused(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567", user_id=None))

        assert accounts.rows == {}

    async def test_a_contact_that_is_no_number_is_refused(self, bot, accounts):
        await bot.handle_update(contact_update(10, "abc"))

        assert accounts.rows == {}

    async def test_the_same_number_from_another_telegram_moves_the_account(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))
        first = await accounts.get_by_phone(KZ)
        version = first.token_version

        await bot.handle_update(contact_update(20, "77471234567"))

        assert len(accounts.rows) == 1
        moved = await accounts.get_by_phone(KZ)
        assert moved.id == first.id and moved.telegram_id == 20
        assert moved.token_version == version + 1, "the old phone would stay in the cabinet"
        assert await accounts.get_by_telegram_id(10) is None

    async def test_the_same_telegram_with_another_number_makes_the_new_numbers_account(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))
        old = await accounts.get_by_phone(KZ)

        await bot.handle_update(contact_update(10, "79161234567"))

        new = await accounts.get_by_phone(RU)
        assert new.id != old.id and new.telegram_id == 10
        assert old.telegram_id is None and old.token_version == 1
        assert old.phone == KZ and old.referral_code, "the old number keeps its record"

    async def test_the_name_is_never_overwritten(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))
        (await accounts.get_by_phone(KZ)).name = "Айда Серикова"

        await bot.handle_update(contact_update(20, "77471234567", first_name="Other"))

        assert (await accounts.get_by_phone(KZ)).name == "Айда Серикова"

    async def test_sharing_the_number_again_unblocks(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))
        (await accounts.get_by_phone(KZ)).blocked_at = NOW

        await bot.handle_update(contact_update(10, "77471234567"))

        assert (await accounts.get_by_phone(KZ)).blocked_at is None

    async def test_a_clash_with_a_parallel_update_ends_in_one_row(self, bot, accounts):
        accounts.clash_next_add = True

        replies = await bot.handle_update(contact_update(10, "77471234567"))

        assert len(accounts.rows) == 1
        assert (await accounts.get_by_phone(KZ)).telegram_id == 10
        assert replies, "the guest still gets an answer"


class TestStart:
    async def test_a_stranger_is_asked_for_the_number(self, bot):
        replies = await bot.handle_update(text_update(10, "/start"))

        assert replies[0].markup["keyboard"][0][0]["request_contact"] is True
        assert "Отправить номер" in replies[0].markup["keyboard"][0][0]["text"]

    @pytest.mark.parametrize("text", ["/start g", "/start@day_guest_bot", "/START"])
    async def test_variants_of_start(self, bot, text):
        replies = await bot.handle_update(text_update(10, text))

        assert replies[0].markup["keyboard"][0][0]["request_contact"] is True

    async def test_a_linked_guest_gets_the_cabinet_button(self, bot):
        await bot.handle_update(contact_update(10, "77471234567"))

        replies = await bot.handle_update(text_update(10, "/start"))

        assert replies[0].markup["inline_keyboard"][0][0]["web_app"] == {"url": APP_URL}

    async def test_the_language_follows_telegram_before_there_is_an_account(self, bot):
        assert "Hello" in (await bot.handle_update(text_update(10, "/start", language_code="en-GB")))[0].text
        assert "Сәлеметсіз" in (await bot.handle_update(text_update(10, "/start", language_code="kk")))[0].text
        assert "Здравствуйте" in (await bot.handle_update(text_update(10, "/start", language_code="uk")))[0].text

    async def test_the_account_language_beats_telegrams(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567", language_code="en"))

        replies = await bot.handle_update(text_update(10, "/start", language_code="ru"))

        assert "already linked" in replies[0].text


class TestNews:
    async def test_stop_and_news_switch_it(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))
        account = await accounts.get_by_phone(KZ)

        await bot.handle_update(text_update(10, "/stop"))
        assert account.wants_news is False
        await bot.handle_update(text_update(10, "/news"))
        assert account.wants_news is True

    async def test_stop_before_the_number_asks_for_it(self, bot, accounts):
        replies = await bot.handle_update(text_update(10, "/stop"))

        assert accounts.rows == {}
        assert replies[0].markup["keyboard"][0][0]["request_contact"] is True

    async def test_other_text_gets_the_hint(self, bot):
        replies = await bot.handle_update(text_update(10, "а когда заезд?"))

        assert "На вопросы отвечает хозяин" in replies[0].text
        assert replies[0].markup is None

    @pytest.mark.parametrize("data, expected", [(NEWS_YES, True), (NEWS_NO, False)])
    async def test_the_answer_buttons(self, bot, accounts, data, expected):
        await bot.handle_update(contact_update(10, "77471234567"))
        query = {"id": "cb1", "from": {"id": 10}, "message": {"chat": {"id": 10}}, "data": data}

        replies = await bot.handle_update({"callback_query": query})

        assert (await accounts.get_by_phone(KZ)).wants_news is expected
        assert replies[0].callback_query_id == "cb1", "the button's spinner is stopped first"
        assert replies[1].chat_id == "10"

    async def test_the_question_is_not_asked_twice(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))
        (await accounts.get_by_phone(KZ)).wants_news = False

        replies = await bot.handle_update(contact_update(10, "77471234567"))

        assert "Присылать новости" not in replies[1].text

    async def test_a_button_from_a_stranger_is_only_answered(self, bot, accounts):
        query = {"id": "cb2", "from": {"id": 77}, "message": {"chat": {"id": 77}}, "data": NEWS_YES}

        replies = await bot.handle_update({"callback_query": query})

        assert [r.callback_query_id for r in replies] == ["cb2"]
        assert accounts.rows == {}


class TestBlocking:
    def _change(self, status: str, chat_type: str = "private") -> dict:
        return {
            "my_chat_member": {
                "chat": {"id": 10, "type": chat_type},
                "from": {"id": 10},
                "new_chat_member": {"status": status},
            }
        }

    async def test_block_and_unblock(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))
        account = await accounts.get_by_phone(KZ)

        assert await bot.handle_update(self._change("kicked")) == []
        assert account.blocked_at == NOW
        await bot.handle_update(self._change("member"))
        assert account.blocked_at is None

    async def test_a_group_is_ignored(self, bot, accounts):
        await bot.handle_update(contact_update(10, "77471234567"))

        await bot.handle_update(self._change("kicked", chat_type="supergroup"))

        assert (await accounts.get_by_phone(KZ)).blocked_at is None

    async def test_an_unknown_user_is_ignored(self, bot, accounts):
        await bot.handle_update(self._change("kicked"))

        assert accounts.rows == {}


class TestIgnored:
    async def test_a_group_message(self, bot, accounts):
        update = text_update(10, "/start")
        update["message"]["chat"]["type"] = "group"

        assert await bot.handle_update(update) == []

    async def test_an_unknown_update(self, bot):
        assert await bot.handle_update({"update_id": 1, "edited_message": {}}) == []


class TestNothingPrivateIsWritten:
    async def test_no_reply_holds_a_door_code_an_address_or_a_host_phone(self, bot, accounts):
        accounts.upcoming = 1
        replies = await bot.handle_update(contact_update(10, "77471234567"))
        replies += await bot.handle_update(text_update(10, "/start"))
        replies += await bot.handle_update(text_update(10, "код двери?"))

        said = " ".join(r.text for r in replies)
        assert KZ not in said and "Aida" not in said
