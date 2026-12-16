"""Finding the promo code a guest named, and whether a new booking may take it."""

from __future__ import annotations

import uuid

from app.application.booking.stay_rules import company_now
from app.domain.booking.repositories import GuestRepository
from app.domain.promo.entities import PromoCode, PromoRefusedError, normalise_code
from app.domain.promo.repositories import PromoCodeRepository
from app.domain.settings.repositories import CompanySettingsRepository


class CheckPromoCodeService:
    def __init__(
        self,
        promo_repo: PromoCodeRepository,
        guest_repo: GuestRepository,
        settings_repo: CompanySettingsRepository | None = None,
    ) -> None:
        self._promo_repo = promo_repo
        self._guest_repo = guest_repo
        # The company's clock for book_until; without it, the default zone.
        self._settings_repo = settings_repo

    async def execute(self, company_id: uuid.UUID, raw: str, phone: str | None, *, lock: bool) -> PromoCode:
        """The code, or PromoRefusedError. lock: in the booking's transaction, so two bookings
        racing for the last use count one after the other. Whether the code takes anything off
        the stay is the price's to tell."""
        promo = await self._promo_repo.get_by_code(company_id, normalise_code(raw), lock=lock)
        if promo is None or not promo.is_active:
            raise PromoRefusedError("unknown")
        if promo.book_until is not None:
            # Inclusive, by the company's own date.
            if (await company_now(self._settings_repo, company_id)).date() > promo.book_until:
                raise PromoRefusedError("expired")
        if promo.max_uses is not None and await self._promo_repo.count_uses(company_id, promo.id) >= promo.max_uses:
            raise PromoRefusedError("used_up")
        if promo.once_per_guest and phone:
            guests = await self._guest_repo.list_by_phone(company_id, phone)
            if guests and await self._promo_repo.count_uses(company_id, promo.id, guest_ids=[g.id for g in guests]):
                raise PromoRefusedError("guest_used")
        return promo
