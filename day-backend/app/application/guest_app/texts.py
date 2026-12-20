"""Everything the guests' bot says, in the three languages of the guest app.

The bot never writes a door code, an address or a host's phone into the chat: a chat is easy
to forward and hard to take back. It sends the news and points to the page. The only name it
writes is the guest's own, from their Day account, in the greeting; a name a host typed into a
booking is never read.
The Kazakh lines wait for the owner's check.
"""

from __future__ import annotations

LANGUAGES = ("ru", "kz", "en")
DEFAULT_LANGUAGE = "ru"

TEXTS: dict[str, dict[str, str]] = {
    "ru": {
        "welcome": (
            "Здравствуйте! Я бот Day. Пишу о ваших бронях и присылаю новости и скидки.\n\n"
            "Нажмите «Отправить номер» — я найду все ваши брони в Day."
        ),
        "welcome_action": "Нажмите «Отправить номер» — я найду все ваши брони в Day.",
        "share_number": "Отправить номер",
        "own_number_only": "Принимаем только номер этого Telegram.",
        "number_saved": "Спасибо, номер сохранён.",
        "card_title": "Ваш кабинет Day",
        "card_count": "Предстоящих броней: {count}",
        "card_none": "Предстоящих броней пока нет",
        "news_question": "Присылать новости и скидки Day?",
        "news_state_on": "Новости и скидки: включены",
        "news_state_off": "Новости и скидки: выключены. О вашей брони напишем всё равно",
        "toast_on": "Новости включены",
        "toast_off": "Новости выключены",
        "yes": "Да",
        "no": "Нет",
        "open_cabinet": "Открыть кабинет",
        "quiet": "Я не отвечаю на сообщения. Если есть вопрос по брони, откройте её страницу: там контакт для связи.",
        "menu_button": "Открыть Day",
        "command_start": "Начать",
        "command_news": "Включить новости",
        "command_stop": "Выключить новости",
    },
    "kz": {
        "welcome": (
            "Сәлеметсіз бе! Мен Day ботымын. Броньдарыңыз туралы жазамын, жаңалықтар мен жеңілдіктерді жіберемін.\n\n"
            "«Нөмірді жіберу» батырмасын басыңыз — Day-дегі барлық броньдарыңызды табамын."
        ),
        "welcome_action": "«Нөмірді жіберу» батырмасын басыңыз — Day-дегі барлық броньдарыңызды табамын.",
        "share_number": "Нөмірді жіберу",
        "own_number_only": "Тек осы Telegram-дағы нөмір қабылданады.",
        "number_saved": "Рахмет, нөмір сақталды.",
        "card_title": "Day кабинетіңіз",
        "card_count": "Алдағы броньдар: {count}",
        "card_none": "Алдағы броньдар әзірге жоқ",
        "news_question": "Day жаңалықтары мен жеңілдіктерін жіберейік пе?",
        "news_state_on": "Жаңалықтар мен жеңілдіктер: қосулы",
        "news_state_off": "Жаңалықтар мен жеңілдіктер: өшірулі. Броньыңыз туралы бәрібір жазамыз",
        "toast_on": "Жаңалықтар қосылды",
        "toast_off": "Жаңалықтар өшірілді",
        "yes": "Иә",
        "no": "Жоқ",
        "open_cabinet": "Кабинетті ашу",
        "quiet": "Мен хабарларға жауап бермеймін. Бронь бойынша сұрағыңыз болса, оның бетін ашыңыз: байланыс сонда.",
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
        "welcome_action": "Tap “Share number” and I will find your bookings with every Day host.",
        "share_number": "Share number",
        "own_number_only": "We accept only the number of this Telegram.",
        "number_saved": "Thank you, number saved.",
        "card_title": "Your Day cabinet",
        "card_count": "Upcoming bookings: {count}",
        "card_none": "No upcoming bookings yet",
        "news_question": "Send you Day news and discounts?",
        "news_state_on": "News and discounts: on",
        "news_state_off": "News and discounts: off. We will still write about your booking",
        "toast_on": "News on",
        "toast_off": "News off",
        "yes": "Yes",
        "no": "No",
        "open_cabinet": "Open cabinet",
        "quiet": "I do not answer messages. The host answers questions: the contact is on your booking page.",
        "menu_button": "Open Day",
        "command_start": "Start",
        "command_news": "Turn news on",
        "command_stop": "Turn news off",
    },
}

# The bot's messages about a guest's own booking. Values are HTML-escaped before they go in:
# the bot sends HTML. Never a door code, an address or a phone: only that they are on the page.
# The one name is the guest's own, in "hello"; a reward's message never names the friend, the flat or a sum.
MESSAGES: dict[str, dict[str, str]] = {
    "ru": {
        "confirmed_title": "Бронь подтверждена",
        "stay_times": "Заезд с {check_in}, выезд до {check_out}",
        "hello": "Здравствуйте, {name}!",
        "waits": "Вас ждёт {flat}.",
        "next": "{what} появятся на странице брони {when}. Я напишу, когда они откроются.",
        "what_code": "Адрес и код двери",
        "what_plain": "Адрес и как заселиться",
        "when_unpaid": "после полной оплаты, ближе к заезду",
        "when_paid": "ближе к заезду",
        "host_line": "Вас принимает {host}.",
        "open_booking": "Открыть бронь",
        "access_title": "Адрес и вход",
        "arrive_today": "Сегодня с {time} вас ждёт {flat}.",
        "arrive_tomorrow": "Завтра, {date}, с {time} вас ждёт {flat}.",
        "arrive_on": "{date} с {time} вас ждёт {flat}.",
        "access_with_code": "Адрес, код двери и как заселиться — на странице брони.",
        "access_plain": "Адрес и как заселиться — на странице брони.",
        "access_ahead": "Откройте её заранее, чтобы спокойно найти дом и подъезд.",
        "access_help": "Не получится войти — напишите со страницы брони, {host} поможет.",
        "thanks_title": "Спасибо",
        "thanks_body": "Спасибо, что остановились в {place}. {host} ждёт вас снова.",
        "thanks_invite": (
            "Пригласите друга: ему\u00a0— 10\u00a0% на первую бронь в Day, "
            "вам\u00a0— 10\u00a0% за каждого, кто приедет."
        ),
        "invite_button": "Пригласить друга",
        "reward_title": "Скидка за друзей",
        "reward_came": "Ваш друг приехал по вашему приглашению.",
        "reward_now": (
            "Ваша скидка теперь {percent}\u00a0%. Она включится сама, когда вы забронируете "
            "в приложении Day квартиру, где она действует."
        ),
        "reward_until": "Скидка действует до {date}.",
        "reward_until_nearest": "Ближайшая из скидок действует до {date}.",
        "reward_button": "Выбрать квартиру",
    },
    "kz": {
        "confirmed_title": "Бронь расталды",
        "stay_times": "Кіру — {check_in}, шығу — {check_out}",
        "hello": "Сәлеметсіз бе, {name}!",
        "waits": "Сізді {flat} күтеді.",
        "next": "{what} бронь бетінде {when} пайда болады. Ашылғанда жазамын.",
        "what_code": "Мекенжай мен есік коды",
        "what_plain": "Мекенжай және қалай кіру керегі",
        "when_unpaid": "толық төлегеннен кейін, кіруге жақын",
        "when_paid": "кіруге жақын",
        "host_line": "Сізді {host} қабылдайды.",
        "open_booking": "Броньды ашу",
        "access_title": "Мекенжай және кіру",
        "arrive_today": "Кіру бүгін, {time}. Сізді {flat} күтеді.",
        "arrive_tomorrow": "Кіру ертең, {date}, {time}. Сізді {flat} күтеді.",
        "arrive_on": "Кіру {date}, {time}. Сізді {flat} күтеді.",
        "access_with_code": "Мекенжай, есік коды және қалай кіру керегі — бронь бетінде.",
        "access_plain": "Мекенжай және қалай кіру керегі — бронь бетінде.",
        "access_ahead": "Үй мен подъезді асықпай табу үшін оны алдын ала ашыңыз.",
        "access_help": "Кіре алмасаңыз — бронь бетінен жазыңыз, {host} көмектеседі.",
        "thanks_title": "Рахмет",
        "thanks_body": "{place} пәтерінде болғаныңызға рахмет. {host} сізді қайта күтеді.",
        "thanks_invite": (
            "Досыңызды шақырыңыз: оған Day-дегі алғашқы броньға 10\u00a0% жеңілдік, "
            "сізге келген әр дос үшін 10\u00a0%."
        ),
        "invite_button": "Досты шақыру",
        "reward_title": "Достар үшін жеңілдік",
        "reward_came": "Сіз шақырған дос келді.",
        "reward_now": (
            "Жеңілдігіңіз енді {percent}\u00a0%. Day қолданбасында ол жұмыс істейтін пәтерді "
            "брондағанда, жеңілдік өзі қосылады."
        ),
        "reward_until": "Жеңілдік {date} дейін жарамды.",
        "reward_until_nearest": "Ең жақын жеңілдік {date} дейін жарамды.",
        "reward_button": "Пәтер таңдау",
    },
    "en": {
        "confirmed_title": "Booking confirmed",
        "stay_times": "Check-in from {check_in}, check-out by {check_out}",
        "hello": "Hello, {name}!",
        "waits": "{flat} is waiting for you.",
        "next": "{what} will appear on your booking page {when}. I will write when they open.",
        "what_code": "The address and the door code",
        "what_plain": "The address and how to get in",
        "when_unpaid": "after full payment, closer to check-in",
        "when_paid": "closer to check-in",
        "host_line": "Your host is {host}.",
        "open_booking": "Open booking",
        "access_title": "Address and getting in",
        "arrive_today": "Today from {time}, {flat} is waiting for you.",
        "arrive_tomorrow": "Tomorrow, {date}, from {time}, {flat} is waiting for you.",
        "arrive_on": "On {date} from {time}, {flat} is waiting for you.",
        "access_with_code": "The address, the door code and how to get in are on your booking page.",
        "access_plain": "The address and how to get in are on your booking page.",
        "access_ahead": "Open it ahead of time to find the building and the entrance without hurry.",
        "access_help": "If you cannot get in, write from your booking page: {host} will help.",
        "thanks_title": "Thank you",
        "thanks_body": "Thank you for staying at {place}. {host} will be glad to see you again.",
        "thanks_invite": (
            "Invite a friend: they get 10% off their first booking in Day, "
            "and you get 10% for each friend who stays."
        ),
        "invite_button": "Invite a friend",
        "reward_title": "Friends discount",
        "reward_came": "A friend you invited has stayed.",
        "reward_now": (
            "Your discount is now {percent}\u00a0%. It turns on by itself when you book a flat "
            "where it works in the Day app."
        ),
        "reward_until": "The discount is valid until {date}.",
        "reward_until_nearest": "The nearest of your discounts is valid until {date}.",
        "reward_button": "Choose a flat",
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
