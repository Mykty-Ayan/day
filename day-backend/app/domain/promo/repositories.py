from __future__ import annotations

import abc
import uuid
from collections.abc import Sequence

from app.domain.promo.entities import PromoCode


class CodeTakenError(Exception):
    """The company already has this code, switched off or not."""


class PromoCodeRepository(abc.ABC):
    @abc.abstractmethod
    async def add(self, promo: PromoCode) -> PromoCode:
        """Raises CodeTakenError, two writers racing for one code included; the caller then rolls back."""

    @abc.abstractmethod
    async def get(self, company_id: uuid.UUID, promo_id: uuid.UUID) -> PromoCode | None: ...

    @abc.abstractmethod
    async def list(self, company_id: uuid.UUID, *, include_inactive: bool = False) -> Sequence[PromoCode]:
        """Newest first."""

    @abc.abstractmethod
    async def update(self, promo: PromoCode) -> PromoCode: ...

    @abc.abstractmethod
    async def get_by_code(self, company_id: uuid.UUID, code: str, *, lock: bool = False) -> PromoCode | None:
        """By the normalised code. lock holds the row to the end of the transaction, so two bookings
        racing for the last use count one after the other."""

    @abc.abstractmethod
    async def count_uses(
        self, company_id: uuid.UUID, promo_id: uuid.UUID, *, guest_ids: Sequence[uuid.UUID] | None = None
    ) -> int:
        """Bookings with the code that are not cancelled; only these guests' when guest_ids is given."""

    @abc.abstractmethod
    async def uses_by_code(self, company_id: uuid.UUID) -> dict[uuid.UUID, int]:
        """count_uses for every code of the company that has any, in one query."""
