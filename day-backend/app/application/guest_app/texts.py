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
        "welcome": (
            "Здравствуйте! Я бот Day. Пишу о ваших бронях и присылаю новости и скидки.\n\n"
            "Нажмите «Отправить номер» — я найду ваши брони у всех хозяев Day."
        ),
        "share_number": "Отправить номер",
        "own_number_only": "Принимаем только ваш номер. Нажмите «Отправить номер».",
        "need_number": "Сначала отправьте номер: нажмите «Отправить номер».",
        "number_saved": "Спасибо, номер сохранён.",
        "already_linked": "Номер уже привязан. Брони и кабинет — по кнопке ниже.",
        "upcoming": "Спасибо, номер сохранён. Предстоящих броней: {count}.",
        "news_question": "Присылать новости и скидки Day?",
        "yes": "Да",
        "no": "Нет",
        "open_cabinet": "Открыть кабинет",
        "your_answer": "Ваш ответ: {answer}",
        "news_on": "Хорошо, будем присылать новости и скидки. Выключить — /stop.",
        "news_off": "Хорошо, новостей не будет. Сообщения о ваших бронях придут как раньше. Включить новости — /news.",
        "hint": (
            "Я пишу новости и сообщения о вашей брони. "
            "На вопросы отвечает хозяин: его контакт на странице брони."
        ),
        "menu_button": "Открыть Day",
        "command_start": "Начать",
        "command_news": "Включить новости",
        "command_stop": "Выключить новости",
    },
    "kz": {
        "welcome": (
            "Сәлеметсіз бе! Мен Day ботымын. Броньдарыңыз туралы жазамын, жаңалықтар мен жеңілдіктерді жіберемін.\n\n"
            "«Нөмірді жіберу» батырмасын басыңыз — Day-дің барлық үй иелеріндегі броньдарыңызды табамын."
        ),
        "share_number": "Нөмірді жіберу",
        "own_number_only": "Тек өзіңіздің нөміріңіз қабылданады. «Нөмірді жіберу» батырмасын басыңыз.",
        "need_number": "Алдымен нөмірді жіберіңіз: «Нөмірді жіберу» батырмасын басыңыз.",
        "number_saved": "Рахмет, нөмір сақталды.",
        "already_linked": "Нөмір байланыстырылған. Броньдар мен кабинет — төмендегі батырмада.",
        "upcoming": "Рахмет, нөмір сақталды. Алдағы броньдар: {count}.",
        "news_question": "Day жаңалықтары мен жеңілдіктерін жіберейік пе?",
        "yes": "Иә",
        "no": "Жоқ",
        "open_cabinet": "Кабинетті ашу",
        "your_answer": "Сіздің жауабыңыз: {answer}",
        "news_on": "Жақсы, жаңалықтар мен жеңілдіктерді жібереміз. Өшіру — /stop.",
        "news_off": (
            "Жақсы, жаңалық болмайды. Броньдарыңыз туралы хабарлар бұрынғыдай келеді. Жаңалықтарды қосу — /news."
        ),
        "hint": (
            "Мен жаңалықтар мен бронь туралы хабарларды жазамын. "
            "Сұрақтарға үй иесі жауап береді: оның байланысы бронь бетінде."
        ),
        "menu_button": "Day-ді ашу",
        "command_start": "Бастау",
        "command_news": "Жаңалықтарды қосу",
        "command_stop": "Жаңалықтарды өшіру",
    },
    "en": {
        "welcome": (
            "Hello! I am the Day bot. I write about your bookings and send news and discounts.\n\n"
            "Tap “Share number” and I will find your bookings with every Day host."
        ),
        "share_number": "Share number",
        "own_number_only": "We accept only your own number. Tap “Share number”.",
        "need_number": "Share your number first: tap “Share number”.",
        "number_saved": "Thank you, number saved.",
        "already_linked": "Your number is already linked. Your bookings and the cabinet are behind the button below.",
        "upcoming": "Thank you, number saved. Upcoming bookings: {count}.",
        "news_question": "Send you Day news and discounts?",
        "yes": "Yes",
        "no": "No",
        "open_cabinet": "Open cabinet",
        "your_answer": "Your answer: {answer}",
        "news_on": "Done, we will send news and discounts. Turn news off — /stop.",
        "news_off": "Done, no news. Messages about your bookings will come as before. Turn news on — /news.",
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

# The bot's messages about a guest's own booking. Values are HTML-escaped before they go in:
# the bot sends HTML. Never a door code, an address or a phone: only that they are on the page.
MESSAGES: dict[str, dict[str, str]] = {
    "ru": {
        "confirmed_title": "Бронь подтверждена",
        "stay_times": "Заезд с {check_in}, выезд до {check_out}",
        "host": "Хозяин: {host}",
        "open_booking": "Открыть бронь",
        "access_title": "Адрес и вход",
        "arrive_today": "Заезд сегодня в {time}.",
        "arrive_tomorrow": "Заезд завтра, {date}, с {time}.",
        "arrive_on": "Заезд {date} с {time}.",
        "access_with_code": "Адрес и код двери — на странице брони.",
        "access_plain": "Адрес и как заселиться — на странице брони.",
        "thanks_title": "Спасибо",
        "thanks_body": "Вы останавливались в {place}. Хозяин будет рад видеть вас снова.",
        "thanks_invite": (
            "Пригласите друга: ему\u00a0— 10\u00a0% на первую бронь в Day, "
            "вам\u00a0— 10\u00a0% за каждого, кто приедет."
        ),
        "invite_button": "Пригласить друга",
    },
    "kz": {
        "confirmed_title": "Бронь расталды",
        "stay_times": "Кіру — {check_in}, шығу — {check_out}",
        "host": "Үй иесі: {host}",
        "open_booking": "Броньды ашу",
        "access_title": "Мекенжай және кіру",
        "arrive_today": "Кіру бүгін, {time}.",
        "arrive_tomorrow": "Кіру ертең, {date}, {time}.",
        "arrive_on": "Кіру {date}, {time}.",
        "access_with_code": "Мекенжай мен есік коды — бронь бетінде.",
        "access_plain": "Мекенжай және қалай кіру керегі — бронь бетінде.",
        "thanks_title": "Рахмет",
        "thanks_body": "Сіз {place} пәтерінде болдыңыз. Үй иесі сізді қайта күтеді.",
        "thanks_invite": (
            "Досыңызды шақырыңыз: оған Day-дегі алғашқы броньға 10\u00a0% жеңілдік, "
            "сізге келген әр дос үшін 10\u00a0%."
        ),
        "invite_button": "Досты шақыру",
    },
    "en": {
        "confirmed_title": "Booking confirmed",
        "stay_times": "Check-in from {check_in}, check-out by {check_out}",
        "host": "Host: {host}",
        "open_booking": "Open booking",
        "access_title": "Address and getting in",
        "arrive_today": "Check-in today at {time}.",
        "arrive_tomorrow": "Check-in tomorrow, {date}, from {time}.",
        "arrive_on": "Check-in on {date} from {time}.",
        "access_with_code": "The address and the door code are on your booking page.",
        "access_plain": "The address and how to get in are on your booking page.",
        "thanks_title": "Thank you",
        "thanks_body": "You stayed at {place}. The host will be glad to see you again.",
        "thanks_invite": (
            "Invite a friend: they get 10% off their first booking in Day, "
            "and you get 10% for each friend who stays."
        ),
        "invite_button": "Invite a friend",
    },
}

# "24 января": Russian takes the genitive after a day.
MONTHS: dict[str, tuple[str, ...]] = {
    "ru": (
        "января", "февраля", "марта", "апреля", "мая", "июня",
        "июля", "августа", "сентября", "октября", "ноября", "декабря",
    ),
    "kz": (
        "қаңтар", "ақпан", "наурыз", "сәуір", "мамыр", "маусым",
        "шілде", "тамыз", "қыркүйек", "қазан", "қараша", "желтоқсан",
    ),
    "en": (
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    ),
}

# The last line of every announcement: how to stop the news. The Kazakh line waits for the owner's check.
FOOTERS = {
    "ru": "Не присылать новости: /stop",
    "kz": "Жаңалықтарды жібермеу: /stop",
    "en": "Stop the news: /stop",
}

# Forms by count: one, few, many. Only Russian uses "few"; Kazakh has one form.
NIGHTS = {"ru": ("ночь", "ночи", "ночей"), "kz": ("түн", "түн", "түн"), "en": ("night", "nights", "nights")}
HOURS = {"ru": ("час", "часа", "часов"), "kz": ("сағат", "сағат", "сағат"), "en": ("hour", "hours", "hours")}


def counted(count: int, forms: dict[str, tuple[str, str, str]], lang: str) -> str:
    """"1 ночь", "3 ночи", "5 ночей", "21 ночь"; "1 night", "21 nights"."""
    one, few, many = forms[lang]
    if lang != "ru":
        return f"{count} {one if count == 1 else many}"
    tail = count % 100
    if tail % 10 == 1 and tail != 11:
        return f"{count} {one}"
    if 2 <= tail % 10 <= 4 and not 12 <= tail <= 14:
        return f"{count} {few}"
    return f"{count} {many}"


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
