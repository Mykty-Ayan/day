"""Day's common catalogue: the flats of every company whose owner said yes, found by city.

The one place that reads flats across companies. What it may show is what a company's own
site shows of a flat, and only for a company whose site has in_catalog set.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class CatalogCity:
    # The spelling most flats use.
    name: str
    flats: int
    # Every spelling of the city on the flats: the search by this city takes them all.
    spellings: tuple[str, ...]


def merge_cities(rows: list[tuple[str, int]]) -> list[CatalogCity]:
    """A city is the owner's own word, so «Алматы» and «алматы» come as two: one city here,
    under the spelling most flats use. The cities with more flats first.

    Its limit: letters apart («Алма-Ата», «Almaty») stay apart. The way up is a list of cities
    kept on the server, the flat then holds a city of the list.
    """
    merged: dict[str, dict[str, int]] = {}
    for spelling, flats in rows:
        merged.setdefault(spelling.casefold(), {})[spelling] = flats
    cities = [
        CatalogCity(
            name=max(spellings, key=lambda s: (spellings[s], s)),
            flats=sum(spellings.values()),
            spellings=tuple(spellings),
        )
        for spellings in merged.values()
    ]
    return sorted(cities, key=lambda c: (-c.flats, c.name))
