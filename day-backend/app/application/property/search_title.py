"""What a guest page is called in a search: what is let, by the night, and in which city.

A search engine shows a page by its title, and a flat's or a company's own name says neither
«by the night» nor the city, the words a guest looks for. Russian: the language guests search in here.
"""

from __future__ import annotations

from collections.abc import Sequence

from app.domain.booking.value_objects import RentalMode
from app.domain.property.entities import Property
from app.domain.property.value_objects import PropertyType
from app.domain.site.entities import CITY_IN, CITY_PAGES

_ONE = {PropertyType.APARTMENT: "Квартира", PropertyType.HOUSE: "Дом", PropertyType.ROOM: "Комната"}
_MANY = {PropertyType.APARTMENT: "Квартиры", PropertyType.HOUSE: "Дома", PropertyType.ROOM: "Комнаты"}
_CITY_IN = {name.casefold(): CITY_IN[slug] for slug, name in CITY_PAGES.items()}


def in_city(name: str) -> str:
    """The end of a heading: « в Алматы»; a city outside the list, whose cases Day does not know, «, Талгар»."""
    known = _CITY_IN.get(name.strip().casefold())
    return f" {known}" if known else f", {name.strip()}"


def by_the_night(props: Sequence[Property]) -> str | None:
    """«Квартира посуточно в Алматы» for a flat, «Квартиры посуточно в Алматы» for several; the city only
    when it is one. None for a flat let by the hour alone, or for no flats at all."""
    if not props or any(p.rental_mode == RentalMode.HOURLY for p in props):
        return None
    kinds = {p.type for p in props}
    kind = (_ONE if len(props) == 1 else _MANY)[props[0].type] if len(kinds) == 1 else "Жильё"
    cities = {" ".join((p.city or "").split()).casefold() for p in props}
    where = in_city(props[0].city) if len(cities) == 1 and props[0].city else ""
    return f"{kind} посуточно{where}"


def search_title(name: str, props: Sequence[Property]) -> str:
    """A company's page: «Munar · Квартиры посуточно в Алматы»."""
    return " · ".join(w for w in (name, by_the_night(props)) if w)


def flat_search_title(prop: Property) -> str:
    """A flat's page: «Студия у парка · Квартира посуточно в Алматы, Ауэзов Сити». The complex is last:
    a search cuts a long title at its end."""
    let = by_the_night([prop])
    return " · ".join(w for w in (prop.name, ", ".join(w for w in (let, prop.complex_name) if w)) if w)
