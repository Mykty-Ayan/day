from __future__ import annotations

import abc
import uuid
from dataclasses import dataclass
from datetime import datetime

from app.domain.property.entities import Property
from app.domain.site.entities import CompanySite


@dataclass
class CatalogRequest:
    """A company's wish to be in the catalogue, as Day's staff reads it: who, how many flats, what state.
    Nothing of bookings, money, guests or phones."""

    company_id: uuid.UUID
    company_name: str
    site_title: str
    site_slug: str
    flats: int
    state: str
    note: str | None
    at: datetime | None


class CompanySiteRepository(abc.ABC):
    @abc.abstractmethod
    async def get(self, company_id: uuid.UUID) -> CompanySite | None: ...

    @abc.abstractmethod
    async def get_by_slug(self, slug: str) -> CompanySite | None: ...

    @abc.abstractmethod
    async def save(self, site: CompanySite) -> CompanySite:
        """Insert or replace the company's site. A slug another company holds raises SlugTakenError."""


    @abc.abstractmethod
    async def apply_tick(self, company_id: uuid.UUID, ticked: bool, *, auto_approve: bool) -> bool:
        """The owner's catalogue box after a save. Ticked: «none» and «refused» wait for Day («pending»),
        or are approved at once with auto_approve; «approved» stays. Unticked: «pending» is withdrawn
        («none»); the others stay. True when a request for Day's look was made."""

    @abc.abstractmethod
    async def decide(self, company_id: uuid.UUID, *, approve: bool, note: str | None = None) -> bool:
        """Day's answer. Approve: «pending» or «refused» → «approved», and the company is in the catalogue.
        Refuse or hide: «pending» or «approved» → «refused» with the note, and out of it. False when the
        company's state allows no such move (or it has no site): the caller answers 409."""

    @abc.abstractmethod
    async def requests(self) -> list[CatalogRequest]:
        """Every company that asked to be in the catalogue, whatever the answer. Across companies:
        only Day's staff reads it."""


class CatalogRepository(abc.ABC):
    """Day's common catalogue: the flats on sale by the night, with a city, of the companies
    whose site has in_catalog set. Reads across companies, and nothing else may."""

    @abc.abstractmethod
    async def cities(self, *, day_code: uuid.UUID | None = None) -> list[tuple[str, int]]:
        """Each spelling of a city on the catalogue's flats, with how many flats bear it. With a Day
        code's id, of the flats of the companies that take part in it now."""

    @abc.abstractmethod
    async def complexes(self) -> list[tuple[str, str, int]]:
        """A city, a residential complex as the catalogue's flats spell them, and how many flats bear both."""

    @abc.abstractmethod
    async def flats(
        self,
        spellings: tuple[str, ...] | None,
        *,
        limit: int,
        day_code: uuid.UUID | None = None,
        complexes: tuple[str, ...] | None = None,
    ) -> list[tuple[Property, CompanySite]]:
        """The catalogue's flats, each with its company's site; of the cities spelled so, or of all;
        with `complexes`, only the flats in a residential complex of one of these names.
        With a Day code's id, only those of the companies that take part in it now (before the limit)."""


class SlugTakenError(Exception):
    """Another company's site has this address."""
