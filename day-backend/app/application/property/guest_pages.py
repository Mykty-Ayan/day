"""Day's own words for guests: the pages of residential complexes (app/content/complexes.json) and the
articles, /guide/<slug> (app/content/guides.json).

One text for a guest and for a robot: the app asks the API for it, link_preview.py prints it.
A complex has a page only when Day has something to say of it and the catalogue has flats in it:
pages that differ by the name alone are spam to a search. To add one, write it in the file.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, get_args

from app.domain.site.entities import CITY_PAGES

# The languages these pages are written in, by their codes in an address and in <html lang>.
PageLanguage = Literal["ru", "kk", "en"]
_CONTENT = Path(__file__).parents[2] / "content"


@dataclass(frozen=True)
class ComplexPage:
    city: str
    # Always «zhk-…»: a flat's code beside it (/<company>/<code>) has no hyphen.
    slug: str
    name: str
    # The names its flats may bear: a complex and its newer part are one place for a guest.
    spellings: tuple[str, ...]
    # Paragraphs by language. The second one tells the way there: a search shows it under the title.
    about: dict[str, list[str]]
    nearby: list[dict]

    @property
    def path(self) -> str:
        return f"{self.city}/{self.slug}"

    def places(self, lang: PageLanguage) -> list[dict]:
        return [{"name": p[lang], "minutes": p["minutes"], "by": p["by"]} for p in self.nearby]


def _complexes() -> tuple[ComplexPage, ...]:
    pages = json.loads((_CONTENT / "complexes.json").read_text(encoding="utf-8"))
    return tuple(ComplexPage(**{**page, "spellings": tuple(page["spellings"])}) for page in pages)


COMPLEX_PAGES = _complexes()


def complex_page(city: str | None, slug: str) -> ComplexPage | None:
    """The page of a complex in the city of this name (as the catalogue names cities)."""
    asked = " ".join((city or "").split()).casefold()
    return next((p for p in COMPLEX_PAGES if p.slug == slug and CITY_PAGES[p.city].casefold() == asked), None)


def flats_by_complex(rows: Sequence[tuple[str, str, int]]) -> list[tuple[ComplexPage, int]]:
    """`rows`: a city, a complex's name and how many flats bear both. The complexes with a page, and
    how many flats of the catalogue each has; one with none is left out."""
    counted = []
    for page in COMPLEX_PAGES:
        names = {name.casefold() for name in page.spellings}
        city = CITY_PAGES[page.city].casefold()
        flats = sum(n for where, name, n in rows
                    if where.strip().casefold() == city and name.strip().casefold() in names)
        if flats:
            counted.append((page, flats))
    return counted


@dataclass(frozen=True)
class Guide:
    """An article for guests. `texts` by language: title, description (for a search), lead and sections,
    each a heading with paragraphs (`text`) and a list (`points`). `card`, where there is one: the title and
    the description a link's card says instead."""

    slug: str
    published: str
    # Where a fact of it comes from: a name and a link.
    source: dict | None
    texts: dict[str, dict]

    @property
    def path(self) -> str:
        return f"guide/{self.slug}"


def _guides() -> tuple[Guide, ...]:
    pages = json.loads((_CONTENT / "guides.json").read_text(encoding="utf-8"))
    return tuple(
        Guide(slug=page["slug"], published=page["published"], source=page["source"],
              texts={lang: page[lang] for lang in get_args(PageLanguage)})
        for page in pages
    )


GUIDES = _guides()


def guide(slug: str) -> Guide | None:
    return next((page for page in GUIDES if page.slug == slug), None)
