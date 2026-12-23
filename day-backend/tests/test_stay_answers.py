"""What guests ask before booking: one answer for all the flats of a page, or no answer."""

import json
from pathlib import Path

from app.application.property.stay_answers import stay_answers
from app.domain.property.entities import Property
from app.domain.property.value_objects import CheckInMethod
from app.presentation.api.v1 import link_preview
from app.presentation.schemas.site import PublicStayAnswers


def _flat(price=20000.0, deposit=10000.0, **more):
    told = {"city": "Алматы", "complex_name": "Ауэзов Сити", "check_in_method": CheckInMethod.KEYPAD,
            "parking": "во дворе, 1 200 ₸ в сутки", **more}
    return Property(name="Студия", **told), price, deposit


def _page(*flats) -> str:
    answers = stay_answers(flats)
    return link_preview._questions(PublicStayAnswers.model_validate(answers) if answers else None)


def test_flats_that_agree_answer_every_question():
    page = _page(_flat(), _flat(18000.0, complex_name="Парк <b>", check_in_method=CheckInMethod.LOCKBOX))
    for part in ("От 18 000 ₸ за ночь", "Алматы: Ауэзов Сити, Парк &lt;b&gt;. Точный адрес",
                 "после оплаты залога", "Заезд с 14:00, выезд до 12:00.", "ждать никого не нужно",
                 "Да, 10 000 ₸. Вернём", "<p>Во дворе, 1 200 ₸ в сутки</p>"):
        assert part in page, part


def test_a_question_the_flats_answer_differently_is_left_to_each_flat():
    page = _page(_flat(), _flat(None, 5000.0, city="Астана", check_in_hour=15, parking=None,
                                check_in_method=CheckInMethod.HOST_GREETS))
    assert "<p>Алматы, Астана. Точный адрес" in page and "Ауэзов Сити" not in page
    assert "Да, от 5 000 ₸. Вернём" in page
    for question in ("faqHours", "faqEntry", "faqParking"):
        assert link_preview.FAQ[question] not in page, question


def test_a_deposit_only_some_flats_take_is_not_promised_for_all():
    some = _page(_flat(), _flat(deposit=None))
    assert link_preview.FAQ["faqDeposit"] not in some and "Точный адрес" not in some
    # None of them takes one: the address comes once the booking is confirmed.
    none = _page(_flat(deposit=None))
    assert link_preview.FAQ["faqDeposit"] not in none and "когда мы её подтвердим" in none


def test_nothing_known_asks_nothing():
    assert _page() == ""
    bare = Property(name="x", check_in_hour=14)
    assert "faqTitle" not in _page((bare, None, None)) and "Сколько стоит" not in _page((bare, None, None))


def test_a_robot_reads_the_questions_of_the_page_a_guest_sees():
    locale = Path(__file__).parents[2] / "day-frontend/src/locales/ru/translation.json"
    words = json.loads(locale.read_text(encoding="utf-8"))["guestCompany"]
    assert {k: v for k, v in words.items() if k.startswith("faq")} == link_preview.FAQ
