from __future__ import annotations

import abc
import uuid

from app.domain.property.entities import Property
from app.domain.site.entities import CompanySite


class CompanySiteRepository(abc.ABC):
    @abc.abstractmethod
    async def get(self, company_id: uuid.UUID) -> CompanySite | None: ...

    @abc.abstractmethod
    async def get_by_slug(self, slug: str) -> CompanySite | None: ...

    @abc.abstractmethod
    async def save(self, site: CompanySite) -> CompanySite:
        """Insert or replace the company's site. A slug another company holds raises SlugTakenError."""


class CatalogRepository(abc.ABC):
    """Day's common catalogue: the flats on sale by the night, with a city, of the companies
    whose site has in_catalog set. Reads across companies, and nothing else may."""

    @abc.abstractmethod
    async def cities(self) -> list[tuple[str, int]]:
        """Each spelling of a city on the catalogue's flats, with how many flats bear it."""

    @abc.abstractmethod
    async def flats(self, spellings: tuple[str, ...] | None, *, limit: int) -> list[tuple[Property, CompanySite]]:
        """The catalogue's flats, each with its company's site; of the cities spelled so, or of all."""


class SlugTakenError(Exception):
    """Another company's site has this address."""
