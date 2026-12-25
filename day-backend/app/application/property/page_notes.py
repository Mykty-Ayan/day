"""What Day tells a guest on its first page and on a city's page, beyond the list of flats
(app/content/page_notes.json): text of their own, or the two are one page to a search.

One text for a guest and for a robot, as in guest_pages.py. A city with nothing written has none.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path

from app.application.property.guest_pages import PageLanguage
from app.application.property.page_words import say, tenge
from app.domain.property.entities import Property
from app.domain.site.entities import CITY_PAGES

NOTES: dict[str, dict[str, dict]] = json.loads(
    (Path(__file__).parents[2] / "content" / "page_notes.json").read_text(encoding="utf-8")
)
_SLUGS = {name.casefold(): slug for slug, name in CITY_PAGES.items()}


def _prices(flats: Sequence[tuple[Property, float | None, float | None]], lang: PageLanguage) -> str:
    """The least price of a night by the number of rooms: «1 комната от 18 000 ₸ за ночь; 2 комнаты от …»."""
    least: dict[int, float] = {}
    for prop, night, _ in flats:
        if prop.rooms and night:
            least[prop.rooms] = min(night, least.get(prop.rooms, night))
    return "; ".join(
        # Unbroken, or a phone's line ends in the middle of a price.
        say(lang, "fromNight", what=say(lang, "guest.rooms", count=rooms), price=tenge(night).replace(" ", "\u00a0"))
        for rooms, night in sorted(least.items())
    )


def page_notes(
    city: str | None, lang: PageLanguage, flats: Sequence[tuple[Property, float | None, float | None]]
) -> dict | None:
    """The notes of the page of `city` (None: the first page, of every city). `flats`: those on the page,
    each with its price of a night and its deposit; with no price to name, the line of prices is left out."""
    page = "home" if city is None else _SLUGS.get(" ".join(city.split()).casefold(), "")
    if page not in NOTES:
        return None
    notes, prices = NOTES[page][lang], _prices(flats, lang)
    items = [
        {**item, "text": [line.replace("{{prices}}", prices) for line in item["text"]
                          if prices or "{{prices}}" not in line]}
        for item in notes["items"]
    ]
    return {"title": notes["title"], "items": items}
