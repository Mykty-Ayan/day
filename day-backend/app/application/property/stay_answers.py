"""What guests ask before booking, answered from the flats a page lists: one answer for all of them, or none.

A question whose answer differs from flat to flat stays unanswered: the flat's own page says it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from app.config import settings
from app.domain.property.entities import Property
from app.domain.property.value_objects import CheckInMethod

_SELF_CHECK_IN = {CheckInMethod.LOCKBOX, CheckInMethod.KEYPAD, CheckInMethod.SMART_LOCK}
# More complexes than this are no answer to «where»: the city alone is.
_MOST_COMPLEXES = 6


@dataclass(frozen=True)
class StayAnswers:
    price_from: float | None = None
    cities: list[str] = field(default_factory=list)
    # Only when the flats are in one city.
    complexes: list[str] = field(default_factory=list)
    check_in_hour: int | None = None
    check_out_hour: int | None = None
    # Every flat opens with a code, so nobody has to be met.
    self_check_in: bool = False
    # Every flat takes a deposit: the least of them, and whether it is the same everywhere.
    deposit_from: float | None = None
    deposit_same: bool = False
    # When the booking page shows the address; None when it differs between the flats.
    address_after: Literal["deposit", "confirm"] | None = None
    parking: str | None = None


def _names(values: Sequence[str | None]) -> list[str]:
    """Each once, as first written, whatever its case and spaces."""
    names: dict[str, str] = {}
    for value in values:
        name = " ".join((value or "").split())
        if name:
            names.setdefault(name.casefold(), name)
    return list(names.values())


def _same(values: Sequence):
    return values[0] if values and all(v == values[0] for v in values) else None


def stay_answers(flats: Sequence[tuple[Property, float | None, float | None]]) -> StayAnswers | None:
    """`flats`: each with its price of a night and its deposit (None: not set)."""
    if not flats:
        return None
    props = [p for p, _, _ in flats]
    prices = [price for _, price, _ in flats if price]
    deposits = [deposit for _, _, deposit in flats if deposit]
    cities, complexes = _names([p.city for p in props]), _names([p.complex_name for p in props])
    asked = len(deposits) == len(flats)
    return StayAnswers(
        price_from=min(prices, default=None),
        cities=cities,
        complexes=complexes if len(cities) == 1 and len(complexes) <= _MOST_COMPLEXES else [],
        check_in_hour=_same(
            [settings.DEFAULT_CHECK_IN_HOUR if p.check_in_hour is None else p.check_in_hour for p in props]
        ),
        check_out_hour=_same(
            [settings.DEFAULT_CHECK_OUT_HOUR if p.check_out_hour is None else p.check_out_hour for p in props]
        ),
        self_check_in=all(p.check_in_method in _SELF_CHECK_IN for p in props),
        deposit_from=min(deposits) if asked else None,
        deposit_same=asked and len(set(deposits)) == 1,
        address_after="deposit" if asked else "confirm" if not deposits else None,
        parking=_same([(p.parking or "").strip() or None for p in props]),
    )
