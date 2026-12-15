from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import time
from decimal import Decimal

from app.domain.booking.value_objects import RentalMode
from app.domain.property.entities import TARIFF_FIELDS, DiscountRule, PricingConfig, SeasonalPrice
from app.domain.property.repositories import (
    DiscountRuleRepository,
    PricingConfigRepository,
    PropertyRepository,
    SeasonalPriceRepository,
)


@dataclass
class PricingConfigInput:
    base_price: Decimal
    hourly_price: Decimal = Decimal("0")
    weekend_markup: Decimal = Decimal("0")
    default_deposit: Decimal = Decimal("0")
    hourly_deposit: Decimal = Decimal("0")
    extra_adult_price: Decimal = Decimal("0")
    extra_child_price: Decimal = Decimal("0")
    base_guests: int = 1
    # None keeps the saved tariff: a client that does not know tariffs never clears them.
    price_3h: Decimal | None = None
    price_3h_weekend: Decimal | None = None
    price_6h: Decimal | None = None
    price_6h_weekend: Decimal | None = None
    price_night: Decimal | None = None
    price_night_weekend: Decimal | None = None
    late_from: time | None = None
    night_to: time | None = None
    night_max_hours: int | None = None

    def tariffs(self) -> dict:
        return {f: getattr(self, f) for f in TARIFF_FIELDS if getattr(self, f) is not None}


def _check_night(config: PricingConfig) -> None:
    """The night runs from the late hour over midnight to the morning: checked on the
    values as saved, since a save may send one of the two times alone."""
    if config.night_to >= config.late_from:
        raise ValueError("Late hours start in the evening, the night ends next morning: night_to before late_from")


class ManagePricingService:
    def __init__(
        self,
        property_repo: PropertyRepository,
        pricing_repo: PricingConfigRepository,
        seasonal_repo: SeasonalPriceRepository,
        discount_repo: DiscountRuleRepository,
    ) -> None:
        self._property_repo = property_repo
        self._pricing_repo = pricing_repo
        self._seasonal_repo = seasonal_repo
        self._discount_repo = discount_repo

    async def _check_property(
        self, property_id: uuid.UUID, company_id: uuid.UUID
    ) -> None:
        prop = await self._property_repo.get_by_id(property_id)
        if prop is None or prop.company_id != company_id:
            raise ValueError("Property not found")

    async def upsert_pricing(
        self,
        property_id: uuid.UUID,
        company_id: uuid.UUID,
        inp: PricingConfigInput,
    ) -> PricingConfig:
        await self._check_property(property_id, company_id)
        existing = await self._pricing_repo.get_by_property(property_id)
        if existing:
            existing.base_price = inp.base_price
            existing.hourly_price = inp.hourly_price
            existing.weekend_markup = inp.weekend_markup
            existing.default_deposit = inp.default_deposit
            existing.hourly_deposit = inp.hourly_deposit
            existing.extra_adult_price = inp.extra_adult_price
            existing.extra_child_price = inp.extra_child_price
            existing.base_guests = inp.base_guests
            for name, value in inp.tariffs().items():
                setattr(existing, name, value)
            _check_night(existing)
            return await self._pricing_repo.update(existing)
        config = PricingConfig(
            property_id=property_id,
            base_price=inp.base_price,
            hourly_price=inp.hourly_price,
            weekend_markup=inp.weekend_markup,
            default_deposit=inp.default_deposit,
            hourly_deposit=inp.hourly_deposit,
            extra_adult_price=inp.extra_adult_price,
            extra_child_price=inp.extra_child_price,
            base_guests=inp.base_guests,
            **inp.tariffs(),
        )
        _check_night(config)
        return await self._pricing_repo.save(config)

    async def copy_tariffs_to_all(self, property_id: uuid.UUID, company_id: uuid.UUID) -> int:
        """Give every other flat of the company that sells hours this flat's hourly
        tariffs and late hours; their other prices stay. A flat let only by the night,
        or with no prices yet, is skipped. Returns how many flats changed."""
        await self._check_property(property_id, company_id)
        source = await self._pricing_repo.get_by_property(property_id)
        if source is None:
            raise ValueError("Pricing config not found. Create pricing first.")
        # One page of 1 000 flats covers every company today; page through if one outgrows it.
        flats = await self._property_repo.list_by_company(company_id, limit=1000)
        changed = 0
        for flat in flats:
            if flat.id == property_id or flat.rental_mode == RentalMode.DAILY:
                continue
            config = await self._pricing_repo.get_by_property(flat.id)
            if config is None:
                continue
            for name in TARIFF_FIELDS:
                setattr(config, name, getattr(source, name))
            await self._pricing_repo.update(config)
            changed += 1
        return changed

    async def get_pricing(
        self, property_id: uuid.UUID, company_id: uuid.UUID
    ) -> PricingConfig | None:
        await self._check_property(property_id, company_id)
        return await self._pricing_repo.get_by_property(property_id)

    # --- Seasonal prices ---

    async def add_seasonal_price(
        self,
        property_id: uuid.UUID,
        company_id: uuid.UUID,
        seasonal: SeasonalPrice,
    ) -> SeasonalPrice:
        await self._check_property(property_id, company_id)
        pricing = await self._pricing_repo.get_by_property(property_id)
        if pricing is None:
            raise ValueError("Pricing config not found. Create pricing first.")
        seasonal.pricing_config_id = pricing.id
        return await self._seasonal_repo.save(seasonal)

    async def update_seasonal_price(
        self,
        property_id: uuid.UUID,
        company_id: uuid.UUID,
        price_id: uuid.UUID,
        changes: SeasonalPrice,
    ) -> SeasonalPrice:
        """A season changed in place, in one write: replacing it by add and delete
        could leave two seasons on the same dates when the delete failed."""
        await self._check_property(property_id, company_id)
        pricing = await self._pricing_repo.get_by_property(property_id)
        own = {s.id: s for s in await self._seasonal_repo.list_by_pricing_config(pricing.id)} if pricing else {}
        season = own.get(price_id)
        if season is None:
            raise ValueError("Seasonal price not found")
        season.name = changes.name
        season.start_date = changes.start_date
        season.end_date = changes.end_date
        season.price_per_night = changes.price_per_night
        return await self._seasonal_repo.update(season)

    async def delete_seasonal_price(
        self,
        property_id: uuid.UUID,
        company_id: uuid.UUID,
        price_id: uuid.UUID,
    ) -> None:
        await self._check_property(property_id, company_id)
        # The id must be one of this flat's: the flat check alone would let any
        # company delete another's season by its id.
        pricing = await self._pricing_repo.get_by_property(property_id)
        own = await self._seasonal_repo.list_by_pricing_config(pricing.id) if pricing else []
        if price_id not in {s.id for s in own}:
            raise ValueError("Seasonal price not found")
        await self._seasonal_repo.delete(price_id)

    async def list_seasonal_prices(
        self, property_id: uuid.UUID, company_id: uuid.UUID
    ) -> list[SeasonalPrice]:
        await self._check_property(property_id, company_id)
        pricing = await self._pricing_repo.get_by_property(property_id)
        if pricing is None:
            return []
        return await self._seasonal_repo.list_by_pricing_config(pricing.id)

    # --- Discount rules ---

    async def add_discount_rule(
        self,
        property_id: uuid.UUID,
        company_id: uuid.UUID,
        rule: DiscountRule,
    ) -> DiscountRule:
        await self._check_property(property_id, company_id)
        pricing = await self._pricing_repo.get_by_property(property_id)
        if pricing is None:
            raise ValueError("Pricing config not found. Create pricing first.")
        rule.pricing_config_id = pricing.id
        return await self._discount_repo.save(rule)

    async def delete_discount_rule(
        self,
        property_id: uuid.UUID,
        company_id: uuid.UUID,
        rule_id: uuid.UUID,
    ) -> None:
        await self._check_property(property_id, company_id)
        # As for seasons: only one of this flat's own rules.
        pricing = await self._pricing_repo.get_by_property(property_id)
        own = await self._discount_repo.list_by_pricing_config(pricing.id) if pricing else []
        if rule_id not in {r.id for r in own}:
            raise ValueError("Discount rule not found")
        await self._discount_repo.delete(rule_id)

    async def list_discount_rules(
        self, property_id: uuid.UUID, company_id: uuid.UUID
    ) -> list[DiscountRule]:
        await self._check_property(property_id, company_id)
        pricing = await self._pricing_repo.get_by_property(property_id)
        if pricing is None:
            return []
        return await self._discount_repo.list_by_pricing_config(pricing.id)
