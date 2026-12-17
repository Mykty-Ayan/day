"""Everything the guests' bot says, in the three languages of the guest app.

The bot never writes a door code, an address, a guest's name or a host's phone into the chat:
a chat is easy to forward and hard to take back. It sends the news and points to the page.
The Kazakh lines wait for the owner's check.
"""

from __future__ import annotations

LANGUAGES = ("ru", "kz", "en")
DEFAULT_LANGUAGE = "ru"

TEXTS: dict[str, dict[str, str]] = {
    "ru": {
        "welcome": "Здравствуйте! Я бот Day. Нажмите «Отправить номер» — ваши брони появятся в кабинете.",
        "share_number": "Отправить номер",
        "own_number_only": "Принимаем только ваш номер. Нажмите «Отправить номер».",
        "need_number": "Сначала отправьте номер: нажмите «Отправить номер».",
        "number_saved": "Номер привязан.",
        "already_linked": "Номер уже привязан. Брони и кабинет — по кнопке ниже.",
        "upcoming": "Предстоящие брони: {count}.",
        "no_upcoming": "Предстоящих броней пока нет.",
        "news_question": "Присылать новости и скидки Day?",
        "yes": "Да",
        "no": "Нет",
        "open_cabinet": "Открыть кабинет",
        "news_on": "Хорошо, будем присылать новости и скидки. Отключить: /stop.",
        "news_off": "Хорошо, новостей не будет. Сообщения о вашей брони продолжат приходить. Включить: /news.",
        "hint": (
            "Я пишу новости и сообщения о вашей брони. "
            "На вопросы отвечает хозяин: его контакт на странице брони."
        ),
        "menu_button": "Открыть Day",
        "command_start": "Начать",
        "command_news": "Включить новости",
        "command_stop": "Отключить новости",
    },
    "kz": {
        "welcome": (
            "Сәлеметсіз бе! Мен Day ботымын. "
            "«Нөмірді жіберу» батырмасын басыңыз — брондарыңыз кабинетте көрінеді."
        ),
        "share_number": "Нөмірді жіберу",
        "own_number_only": "Тек өзіңіздің нөміріңіз қабылданады. «Нөмірді жіберу» батырмасын басыңыз.",
        "need_number": "Алдымен нөмірді жіберіңіз: «Нөмірді жіберу» батырмасын басыңыз.",
        "number_saved": "Нөмір байланыстырылды.",
        "already_linked": "Нөмір байланыстырылған. Брондар мен кабинет — төмендегі батырмада.",
        "upcoming": "Алдағы брондар: {count}.",
        "no_upcoming": "Алдағы брондар әзірге жоқ.",
        "news_question": "Day жаңалықтары мен жеңілдіктерін жіберейік пе?",
        "yes": "Иә",
        "no": "Жоқ",
        "open_cabinet": "Кабинетті ашу",
        "news_on": "Жақсы, жаңалықтар мен жеңілдіктерді жібереміз. Өшіру: /stop.",
        "news_off": "Жақсы, жаңалық жібермейміз. Брон туралы хабарлар келе береді. Қосу: /news.",
        "hint": (
            "Мен жаңалықтар мен брон туралы хабарларды жазамын. "
            "Сұрақтарға үй иесі жауап береді: оның байланысы брон бетінде."
        ),
        "menu_button": "Day-ді ашу",
        "command_start": "Бастау",
        "command_news": "Жаңалықтарды қосу",
        "command_stop": "Жаңалықтарды өшіру",
    },
    "en": {
        "welcome": "Hello! I am the Day bot. Tap “Share number” and your bookings will appear in the cabinet.",
        "share_number": "Share number",
        "own_number_only": "We accept only your own number. Tap “Share number”.",
        "need_number": "Share your number first: tap “Share number”.",
        "number_saved": "Number linked.",
        "already_linked": "Your number is already linked. Your bookings and the cabinet are behind the button below.",
        "upcoming": "Upcoming bookings: {count}.",
        "no_upcoming": "No upcoming bookings yet.",
        "news_question": "Send you Day news and discounts?",
        "yes": "Yes",
        "no": "No",
        "open_cabinet": "Open cabinet",
        "news_on": "Done, we will send news and discounts. Turn off: /stop.",
        "news_off": "Done, no news. Messages about your booking will keep coming. Turn on: /news.",
        "hint": (
            "I send news and messages about your booking. "
            "The host answers questions: the contact is on your booking page."
        ),
        "menu_button": "Open Day",
        "command_start": "Start",
        "command_news": "Turn news on",
        "command_stop": "Turn news off",
    },
}

# setMyCommands takes Telegram's language codes; the guest app calls Kazakh "kz".
TELEGRAM_COMMAND_LANGUAGE = {"ru": None, "kz": "kk", "en": "en"}


def pick_language(account_language: str | None, telegram_language_code: str | None) -> str:
    """The account's own language, else Telegram's: kk is kz, en is en, everything else ru."""
    if account_language in TEXTS:
        return account_language
    code = (telegram_language_code or "").lower()
    if code.startswith("kk"):
        return "kz"
    if code.startswith("en"):
        return "en"
    return DEFAULT_LANGUAGE
