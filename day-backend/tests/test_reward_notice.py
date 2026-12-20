"""The guests' bot's message to a guest whose invited friend came: when it is due, which friend's stay
brought a reward, and the words. The queue on a real database is in test_reward_notice_db.py."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.application.guest_app.messages import render_reward, reward_due, reward_markup
from app.domain.promo.rewards import REWARD_LIMIT, InvitedStay, RewardBalance, reward_given

ALMATY = ZoneInfo("Asia/Almaty")
MOSCOW = ZoneInfo("Europe/Moscow")
CHECK_OUT = datetime(2030, 12, 5, 12, 0)


def friend(zone: str = "Asia/Almaty", **changes) -> InvitedStay:
    base = dict(
        booking_id=uuid.uuid4(),
        account_id=uuid.uuid4(),
        check_out=CHECK_OUT,
        created_at=datetime(2030, 11, 20, 6, 0),
        time_zone=zone,
    )
    return InvitedStay(**{**base, **changes})


def at(local: datetime, zone: ZoneInfo = ALMATY) -> datetime:
    return local.replace(tzinfo=zone)


class TestDue:
    @pytest.mark.parametrize(
        "local, due",
        [
            (datetime(2030, 12, 5, 15, 0), False),  # the day of the check-out
            (datetime(2030, 12, 6, 9, 59), False),
            (datetime(2030, 12, 6, 10, 0), True),
            (datetime(2030, 12, 6, 20, 59), True),
            (datetime(2030, 12, 6, 21, 0), False),
            (datetime(2030, 12, 12, 10, 0), True),  # the seventh day
            (datetime(2030, 12, 13, 10, 0), False),  # the eighth
        ],
    )
    def test_from_the_next_day_10_to_21_for_seven_days(self, local, due):
        assert reward_due(friend(), at(local)) is due

    def test_by_the_clock_of_the_host_the_friend_stayed_at(self):
        moscow = friend("Europe/Moscow")

        assert not reward_due(moscow, at(datetime(2030, 12, 6, 11, 59)))  # 09:59 in Moscow
        assert reward_due(moscow, at(datetime(2030, 12, 6, 10, 0), MOSCOW))

    def test_not_for_a_stay_entered_after_its_check_out(self):
        late = friend(created_at=(at(CHECK_OUT) + timedelta(hours=1)).astimezone(timezone.utc).replace(tzinfo=None))

        assert not reward_due(late, at(datetime(2030, 12, 6, 10, 0)))

    def test_a_broken_zone_raises_for_the_caller_to_hold(self):
        with pytest.raises(Exception):
            reward_due(friend("Nowhere/Atlantis"), at(datetime(2030, 12, 6, 10, 0)))


class TestRewardGiven:
    def test_a_friend_of_the_first_ten_in_a_year_brought_one(self):
        earned = [date(2030, 1, d) for d in range(1, 11)]

        assert all(reward_given(earned, d) for d in earned)

    def test_the_eleventh_in_365_days_brought_none(self):
        earned = [date(2030, 1, d) for d in range(1, REWARD_LIMIT + 1)] + [date(2030, 12, 5)]

        assert not reward_given(earned, date(2030, 12, 5))

    def test_a_year_after_the_first_the_next_one_brings_one_again(self):
        earned = [date(2030, 1, d) for d in range(1, REWARD_LIMIT + 1)] + [date(2031, 1, 2)]

        assert reward_given(earned, date(2031, 1, 2))

    def test_a_stay_that_does_not_count_brought_none(self):
        assert not reward_given([date(2030, 1, 1)], date(2030, 12, 5))


NAME = "Айгерим"


def balance(available: int) -> RewardBalance:
    return RewardBalance(available=available, burns_at=date(2031, 12, 5), limit_reached=False)


class TestWords:
    def test_russian_one_reward(self):
        text = render_reward(NAME, balance(1), "ru", date(2030, 12, 6))

        assert text == (
            "<b>Скидка за друзей</b>\n\n"
            "Здравствуйте, Айгерим! Ваш друг приехал по вашему приглашению.\n\n"
            "Ваша скидка теперь 10 %. Она включится сама, когда вы забронируете "
            "в приложении Day квартиру, где она действует.\n\n"
            "Скидка действует до 5 декабря 2031."
        )

    def test_two_or_more_are_20_percent_and_the_date_is_the_nearest(self):
        text = render_reward(NAME, balance(3), "ru", date(2030, 12, 13))

        assert "Ваша скидка теперь 20 %." in text
        assert text.endswith("Ближайшая из скидок действует до 5 декабря 2031.")

    def test_the_year_only_when_it_is_not_this_one(self):
        assert render_reward(NAME, balance(1), "ru", date(2031, 1, 2)).endswith("до 5 декабря.")

    def test_without_a_name_no_greeting_by_name(self):
        text = render_reward("  ", balance(1), "ru", date(2030, 12, 6))

        assert text.startswith("<b>Скидка за друзей</b>\n\nВаш друг приехал по вашему приглашению.\n\n")
        assert "Здравствуйте" not in text

    def test_the_name_is_escaped(self):
        assert "Здравствуйте, &lt;b&gt;!" in render_reward("<b>", balance(1), "ru", date(2030, 12, 6))

    @pytest.mark.parametrize("lang, until", [("kz", "5 желтоқсан 2031 дейін"), ("en", "5 December 2031")])
    def test_kazakh_and_english(self, lang, until):
        text = render_reward(NAME, balance(1), lang, date(2030, 12, 6))

        assert until in text and "10 %" in text and NAME in text

    @pytest.mark.parametrize("lang", ["ru", "kz", "en"])
    def test_no_host_no_sum_and_never_at_every_flat(self, lang):
        text = render_reward(NAME, balance(2), lang, date(2030, 12, 6)).lower()

        for word in ("хозя", "үй иес", "host", "₸", "10 000", "10 000", "кажд", "every", "әр"):
            assert word not in text

    @pytest.mark.parametrize(
        "lang, label", [("ru", "Выбрать квартиру"), ("kz", "Пәтер таңдау"), ("en", "Choose a flat")]
    )
    def test_the_button_opens_the_catalogue_in_the_app(self, lang, label):
        assert reward_markup("https://day.example.com/me", lang) == {
            "inline_keyboard": [[{"text": label, "web_app": {"url": "https://day.example.com/me?go=%2F"}}]]
        }
