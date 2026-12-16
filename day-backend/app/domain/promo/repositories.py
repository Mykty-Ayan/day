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
