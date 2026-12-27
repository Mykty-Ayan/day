"""The words of Day's own guest pages for a robot, in the languages these pages have addresses in.

app/content/page_words.json is a cut of the app's locale files (day-frontend/src/locales): a robot reads
what a guest reads. tests/test_link_preview.py holds the two together and names a word that differs.
"""

from __future__ import annotations

import json
from pathlib import Path

from app.application.property.guest_pages import PageLanguage

WORDS: dict[str, dict[str, str]] = json.loads(
    (Path(__file__).parents[2] / "content" / "page_words.json").read_text(encoding="utf-8")
)

# What only a robot's page says: headings the app draws another way, and the lines for a search.
_ROBOTS: dict[str, dict[str, str]] = {
    "ru": {
        "cities": "Города", "flats": "Квартиры", "source": "Источник",
        "flat_one": "{{count}} квартира", "flat_few": "{{count}} квартиры", "flat_many": "{{count}} квартир",
        "option_one": "{{count}} вариант", "option_few": "{{count}} варианта", "option_many": "{{count}} вариантов",
        "from": "{{what}} от {{price}}", "fromNight": "{{what}} от {{price}} за ночь",
        "searchHome": "Квартиры посуточно", "searchCity": "Квартиры посуточно {{inCity}}",
        "searchComplex": "Квартиры посуточно в {{name}}, {{city}}",
        # A link's card in a chat or a social network says «апартаменты», the owner's word there; the page
        # and its line for a search keep «квартиры», the word a guest types.
        "cardHome": "Апартаменты посуточно", "cardCity": "Апартаменты посуточно {{inCity}}",
        "cardComplex": "Апартаменты посуточно в {{name}}",
        "card": "Свободные апартаменты и цена за все ночи. Бронь напрямую, без посредников.",
        "promise": "Цена за все ночи сразу. Бронь напрямую, без посредников.",
    },
    "kk": {
        "cities": "Қалалар", "flats": "Пәтерлер", "source": "Дереккөз",
        "flat": "{{count}} пәтер", "option": "{{count}} нұсқа",
        "from": "{{what}}, {{price}} бастап", "fromNight": "{{what}}, түні {{price}} бастап",
        "searchHome": "Қазақстанда тәуліктік пәтер жалдау", "searchCity": "{{city}}: тәуліктік пәтер жалдау",
        "searchComplex": "{{name}}, {{city}} — тәуліктік пәтер жалдау",
        "cardHome": "Тәуліктік пәтерлер", "cardCity": "{{city}}: тәуліктік пәтерлер",
        "cardComplex": "{{name}}: тәуліктік пәтерлер",
        "card": "Бос пәтерлер және барлық түннің бағасы. Тікелей брондау, делдалсыз.",
        "promise": "Барлық түннің бағасы бірден. Тікелей брондау, делдалсыз.",
    },
    "en": {
        "cities": "Cities", "flats": "Flats", "source": "Source",
        "flat_one": "{{count}} flat", "flat_other": "{{count}} flats",
        "option_one": "{{count}} option", "option_other": "{{count}} options",
        "from": "{{what}} from {{price}}", "fromNight": "{{what}} from {{price}} a night",
        # «Short-term rental apartments» is what a guest from abroad types; the page itself says «flats».
        "searchHome": "Short-term rental apartments in Kazakhstan",
        "searchCity": "Short-term rental apartments in {{city}}",
        "searchComplex": "Short-term rental apartments in {{name}}, {{city}}",
        "cardHome": "Flats by the night", "cardCity": "Flats by the night in {{city}}",
        "cardComplex": "Flats by the night in {{name}}",
        "card": "Free flats and the price for all the nights. Book direct, with no middleman.",
        "promise": "The price for all the nights at once. Book direct, with no middleman.",
    },
}


def tenge(amount) -> str:
    return f"{int(amount):,}".replace(",", " ") + " ₸"


def _form(lang: str, n: int) -> str:
    """i18next's plural form of a number; Kazakh has one, with no ending on the key."""
    if lang == "ru":
        if n % 10 == 1 and n % 100 != 11:
            return "_one"
        return "_few" if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14 else "_many"
    if lang == "en":
        return "_one" if n == 1 else "_other"
    return ""


def say(lang: PageLanguage, key: str, **values) -> str:
    """A word of the app («guestCatalog.lead») or of the robots' page («cities»), its {{blanks}} filled.
    With `count`, in the form the number asks for."""
    words = WORDS[lang] if "." in key else _ROBOTS[lang]
    text = words[key + _form(lang, values["count"]) if "count" in values else key]
    for name, value in values.items():
        text = text.replace("{{" + name + "}}", str(value))
    return text
