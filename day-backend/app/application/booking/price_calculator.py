from __future__ import annotations

import math
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

from app.domain.booking.stay_rules import check_stay_length
from app.domain.booking.value_objects import RentalMode
from app.domain.promo.entities import MAX_DISCOUNT_PERCENT, PromoTerms
from app.domain.property.entities import DiscountRule, PricingConfig
from app.domain.property.repositories import (
    DayPriceRepository,
    DiscountRuleRepository,
    PricingConfigRepository,
    PropertyRepository,
    SeasonalPriceRepository,
)
from app.domain.settings.entities import DEFAULT_WEEKEND_NIGHTS
from app.domain.settings.repositories import CompanySettingsRepository


@dataclass
class PriceBreakdown:
    nights: int
    units: int
    unit_label: str
    base_total: Decimal
    weekend_surcharge: Decimal
    seasonal_adjustment: Decimal
    extra_guest_surcharge: Decimal
    discount_amount: Decimal
    total: Decimal
    # The hourly tariff that priced the stay: "3h", "6h", "night" or "day"; None when
    # the hours were counted at the hourly price, or the stay is by the day.
    tariff: str | None = None
    # Why the stay costs a tariff other than the hours asked, for whoever tells the
    # guest: "rounded_up" (2 hours sold as 3), "late" (out after the late hour: hours
    # are not sold), "longer" (more than 6 hours by day, or than a day). None when
    # the stay is exactly the tariff.
    tariff_reason: str | None = None
    # When what was sold ends, later than asked if the guest pays for more: 4 hours
    # sold as 6 run the 6, the night runs to its morning. None for whole days.
    tariff_check_out: datetime | None = None
    # What the promo code took: discount_amount itself when the code won, else 0.
    promo_discount: Decimal = Decimal("0")
    # Why a code asked for took nothing: "hourly", "min_nights", "dates" (no night it
    # covers), or "long_stay" (the long-stay discount is as big or bigger and is kept).
    promo_refusal: str | None = None


@dataclass(frozen=True)
class NightRate:
    date: date
    price: Decimal
    # The weekend markup inside price, and whether the price was set on the calendar.
    weekend: Decimal = Decimal("0")
    from_calendar: bool = False


def nightly_rates(
    pricing: PricingConfig,
    seasonals: list,
    calendar: dict[date, Decimal],
    first: date,
    nights: int,
    weekend_nights: tuple[int, ...] = DEFAULT_WEEKEND_NIGHTS,
) -> list[NightRate]:
    """Each night's price, as a booking pays it before guests and discounts: a price
    set on the calendar for that night; else the season's or the base, plus the
    weekend markup on the company's weekend nights (Friday and Saturday unless it set
    others). The booking total and the guest's calendar both count from here."""
    rates = []
    for offset in range(nights):
        night = first + timedelta(days=offset)
        if night in calendar:
            rates.append(NightRate(night, calendar[night], from_calendar=True))
            continue
        season = next(
            (s for s in seasonals if s.start_date and s.end_date and s.start_date <= night <= s.end_date), None
        )
        price = season.price_per_night if season else pricing.base_price
        weekend = (
            pricing.weekend_markup
            if night.weekday() in weekend_nights and pricing.weekend_markup > 0
            else Decimal("0")
        )
        rates.append(NightRate(night, price + weekend, weekend))
    return rates


def _whole(amount: Decimal, base: Decimal, rounding: str = ROUND_HALF_UP) -> Decimal:
    """A discount off a whole price is whole: a host bills 16 141, not 16 141.50, and a guest
    page that waits for the stay to be paid in full would never open its door code."""
    return amount.quantize(Decimal("1"), rounding=rounding) if base == base.to_integral_value() else amount


def _long_stay_discount(rules: list[DiscountRule], nights: int, base: Decimal) -> Decimal:
    """The rule for the longest stay this one reaches, off the price of the nights it may cut."""
    applicable = sorted([d for d in rules if d.min_nights <= nights], key=lambda d: d.min_nights, reverse=True)
    if not applicable:
        return Decimal("0")
    best = applicable[0]
    discount = Decimal("0")
    if best.discount_percent > 0:
        discount = base * best.discount_percent / 100
    if best.discount_fixed > 0:
        discount = max(discount, min(best.discount_fixed, base))
    return _whole(discount, base)


def _promo_discount(promo: PromoTerms, covered: dict[date, Decimal], nights: int) -> tuple[Decimal, str | None]:
    """What the code takes off the nights in its window, and why it takes nothing."""
    if nights < promo.min_nights:
        return Decimal("0"), "min_nights"
    base = sum(
        (
            price
            for night, price in covered.items()
            if (promo.stay_from is None or promo.stay_from <= night)
            and (promo.stay_until is None or night <= promo.stay_until)
        ),
        Decimal("0"),
    )
    if base <= 0:
        return Decimal("0"), "dates"
    discount = base * promo.discount_percent / 100 if promo.discount_percent is not None else promo.discount_fixed
    # Rounded down, so rounding never takes the discount past the cap.
    cap = _whole(base * MAX_DISCOUNT_PERCENT / 100, base, ROUND_DOWN)
    if promo.max_discount is not None:
        # Here, before the long-stay discount is compared: a capped friend's discount may lose to it.
        cap = min(cap, promo.max_discount)
    return min(_whole(discount, base), cap), None


def _best_discount(
    rules: list[DiscountRule],
    promo: PromoTerms | None,
    open_nights: dict[date, Decimal],
    calendar_nights: dict[date, Decimal],
    nights: int,
) -> tuple[Decimal, Decimal, str | None]:
    """The one discount a stay gets: the bigger of the long-stay one and the code's. A tie keeps
    the long-stay one, so the code is not spent. Both dicts hold a night's price with its extra
    guests. A price the host set on the calendar for a night is final (Day's own rule), with that
    night's extra guests, unless the code says it cuts those too. Returns the discount, the part
    of it the code took, and why the code took nothing."""
    long_stay = _long_stay_discount(rules, nights, sum(open_nights.values(), Decimal("0")))
    if promo is None:
        return long_stay, Decimal("0"), None
    covered = {**open_nights, **calendar_nights} if promo.calendar_nights else open_nights
    code, refusal = _promo_discount(promo, covered, nights)
    if refusal is not None:
        return long_stay, Decimal("0"), refusal
    if code <= long_stay:
        return long_stay, Decimal("0"), "long_stay"
    return code, code, None


def has_tariffs(pricing: PricingConfig) -> bool:
    return any(p > 0 for p in (pricing.price_3h, pricing.price_6h, pricing.price_night))


def sold_tariffs(pricing: PricingConfig) -> list[str]:
    """The tariffs a flat sells by the hour, in the order a stay is fitted to them."""
    names = [n for n, p in (("3h", pricing.price_3h), ("6h", pricing.price_6h), ("night", pricing.price_night)) if p]
    return names + (["day"] if pricing.base_price > 0 else [])


def _tariff_price(weekday: Decimal, weekend: Decimal, is_weekend: bool) -> Decimal:
    return weekend if is_weekend and weekend > 0 else weekday


# A check-in before this hour belongs to the evening before: 01:00 is still last
# night. Fixed rather than set per flat; make it a pricing field if a flat sells
# early-morning hours.
_MORNING = time(6)


def _late_evening(pricing: PricingConfig, check_in: datetime, check_out: datetime) -> date | None:
    """The evening whose late hours the stay reaches, or None for a stay out by
    late_from. The check-out decides, not the check-in: in at 19:00 and out at
    00:00 is late."""
    evening = check_in.date() - timedelta(days=1) if check_in.time() < _MORNING else check_in.date()
    return evening if check_out > datetime.combine(evening, pricing.late_from) else None


def _tariff_breakdown(
    tariff: str, units: int, price: Decimal, reason: str | None, until: datetime
) -> PriceBreakdown:
    return PriceBreakdown(
        nights=0,
        units=units,
        unit_label="hours",
        base_total=price,
        weekend_surcharge=Decimal("0"),
        seasonal_adjustment=Decimal("0"),
        extra_guest_surcharge=Decimal("0"),
        discount_amount=Decimal("0"),
        total=price,
        tariff=tariff,
        tariff_reason=reason,
        tariff_check_out=until,
    )


class PriceCalculatorService:
    def __init__(
        self,
        pricing_repo: PricingConfigRepository,
        seasonal_repo: SeasonalPriceRepository,
        discount_repo: DiscountRuleRepository,
        day_price_repo: DayPriceRepository,
        property_repo: PropertyRepository | None = None,
        settings_repo: CompanySettingsRepository | None = None,
    ) -> None:
        self._pricing_repo = pricing_repo
        # The company's weekend nights; without these two, Friday and Saturday.
        self._property_repo = property_repo
        self._settings_repo = settings_repo
        self._seasonal_repo = seasonal_repo
        self._discount_repo = discount_repo
        self._day_price_repo = day_price_repo

    async def calculate(
        self,
        property_id: uuid.UUID,
        check_in: date | datetime,
        check_out: date | datetime,
        adults_count: int,
        children_count: int,
        rental_mode: RentalMode = RentalMode.DAILY,
        promo: PromoTerms | None = None,
    ) -> PriceBreakdown:
        """The stay's price. promo: a code's terms, already found and checked; the price only
        tells whether they take anything off these nights."""
        check_stay_length(check_in, check_out)
        pricing = await self._pricing_repo.get_by_property(property_id)
        if pricing is None:
            raise ValueError("Property has no pricing configuration")
        weekend = await self.weekend_nights(property_id)

        if rental_mode == RentalMode.HOURLY:
            if has_tariffs(pricing):
                breakdown = await self._calculate_tariff(
                    pricing, check_in, check_out, adults_count, children_count, weekend
                )
            else:
                breakdown = self._calculate_hourly(pricing, check_in, check_out)
            # A code discounts nights; a stay by the hour has none, even one sold as whole days.
            if promo is not None:
                breakdown.promo_refusal = "hourly"
            return breakdown

        return await self._calculate_daily(
            pricing, check_in, check_out, adults_count, children_count, weekend, promo
        )

    async def weekend_nights(self, property_id: uuid.UUID) -> tuple[int, ...]:
        """The nights (Monday 0) the flat's company counts as the weekend."""
        if self._property_repo is None or self._settings_repo is None:
            return DEFAULT_WEEKEND_NIGHTS
        prop = await self._property_repo.get_by_id(property_id)
        settings = await self._settings_repo.get_by_company(prop.company_id) if prop else None
        return settings.weekend_nights if settings else DEFAULT_WEEKEND_NIGHTS

    def _calculate_hourly(
        self,
        pricing: PricingConfig,
        check_in: date | datetime,
        check_out: date | datetime,
    ) -> PriceBreakdown:
        # Hourly billing is deliberately simple: ceil(hours) * hourly_price, with
        # no weekend / seasonal / discount / extra-guest modifiers.
        hours = math.ceil((check_out - check_in).total_seconds() / 3600)
        if hours <= 0:
            raise ValueError("Check-out must be after check-in")

        base_total = pricing.hourly_price * hours

        return PriceBreakdown(
            nights=0,
            units=hours,
            unit_label="hours",
            base_total=base_total,
            weekend_surcharge=Decimal("0"),
            seasonal_adjustment=Decimal("0"),
            extra_guest_surcharge=Decimal("0"),
            discount_amount=Decimal("0"),
            total=base_total,
        )

    async def _calculate_tariff(
        self,
        pricing: PricingConfig,
        check_in: datetime,
        check_out: datetime,
        adults_count: int,
        children_count: int,
        weekend_nights: tuple[int, ...] = DEFAULT_WEEKEND_NIGHTS,
    ) -> PriceBreakdown:
        # The smallest tariff that covers the stay: 3 h or 6 h by day, the night once
        # the stay runs late, then whole days. A guest asking for 4 hours pays for 6,
        # for 30 hours two days; nothing in between is sold.
        hours = (check_out - check_in).total_seconds() / 3600
        if hours <= 0:
            raise ValueError("Check-out must be after check-in")
        units = math.ceil(hours)
        evening = _late_evening(pricing, check_in, check_out)
        if evening is None:
            weekend = check_in.weekday() in weekend_nights
            for name, limit, weekday_price, weekend_price in (
                ("3h", 3, pricing.price_3h, pricing.price_3h_weekend),
                ("6h", 6, pricing.price_6h, pricing.price_6h_weekend),
            ):
                price = _tariff_price(weekday_price, weekend_price, weekend)
                if price > 0 and hours <= limit:
                    # Never past the late hour: from then on only the night is sold.
                    until = min(check_in + timedelta(hours=limit), datetime.combine(check_in.date(), pricing.late_from))
                    return _tariff_breakdown(name, units, price, "rounded_up" if hours < limit else None, until)
            # A flat that sells only the night by tariff still sells daytime hours by the hour.
            if not (pricing.price_3h or pricing.price_6h) and pricing.hourly_price > 0 and hours <= 24:
                return self._calculate_hourly(pricing, check_in, check_out)
        else:
            # Late, hours are not sold: the night, if out by morning and not too long.
            morning = datetime.combine(evening + timedelta(days=1), pricing.night_to)
            if pricing.price_night > 0 and check_out <= morning and hours <= pricing.night_max_hours:
                price = _tariff_price(
                    pricing.price_night, pricing.price_night_weekend, evening.weekday() in weekend_nights
                )
                return _tariff_breakdown("night", units, price, "late", morning)
        if pricing.base_price > 0:
            days = math.ceil(hours / 24)
            # A check-in before 06:00 is the evening before's, for the day's price too.
            first = evening if evening is not None else check_in.date()
            day = await self._calculate_daily(
                pricing, first, first + timedelta(days=days), adults_count, children_count, weekend_nights
            )
            day.units, day.unit_label, day.tariff = units, "hours", "day"
            day.tariff_reason = "late" if evening is not None and hours <= 24 else "longer"
            return day
        raise ValueError(f"No tariff covers this stay: the flat sells {', '.join(sold_tariffs(pricing))}")

    async def _calculate_daily(
        self,
        pricing: PricingConfig,
        check_in: date | datetime,
        check_out: date | datetime,
        adults_count: int,
        children_count: int,
        weekend_nights: tuple[int, ...] = DEFAULT_WEEKEND_NIGHTS,
        promo: PromoTerms | None = None,
    ) -> PriceBreakdown:
        seasonals = await self._seasonal_repo.list_by_pricing_config(pricing.id)
        discounts = await self._discount_repo.list_by_pricing_config(pricing.id)

        # Daily pricing is whole-night based: derive nights from the date part so
        # datetime-backed bookings (with default 14:00/12:00 times) yield the same
        # per-night totals as bare-date bookings did.
        check_in_date = check_in.date() if isinstance(check_in, datetime) else check_in
        check_out_date = check_out.date() if isinstance(check_out, datetime) else check_out

        nights = (check_out_date - check_in_date).days
        if nights <= 0:
            raise ValueError("Check-out must be after check-in")

        # Prices set on the calendar for single nights.
        calendar = {
            p.date: p.price
            for p in await self._day_price_repo.list_for_property(pricing.property_id, check_in_date, check_out_date)
        }

        base_total = Decimal("0")
        weekend_surcharge = Decimal("0")
        seasonal_adjustment = Decimal("0")

        # The extra guests pay the same each night.
        extra_adults = max(0, adults_count - pricing.base_guests)
        extra_per_night = pricing.extra_adult_price * extra_adults + pricing.extra_child_price * children_count
        extra_guest_surcharge = extra_per_night * nights

        # The breakdown splits each night's price: the base, the weekend markup, and
        # the rest (a season, or a calendar price, which replaces both) as an adjustment.
        # The nights priced on the calendar stay apart: most discounts do not cut them.
        open_nights: dict[date, Decimal] = {}
        calendar_nights: dict[date, Decimal] = {}
        for rate in nightly_rates(pricing, seasonals, calendar, check_in_date, nights, weekend_nights):
            base_total += pricing.base_price
            weekend_surcharge += rate.weekend
            seasonal_adjustment += rate.price - pricing.base_price - rate.weekend
            (calendar_nights if rate.from_calendar else open_nights)[rate.date] = rate.price + extra_per_night

        # Subtotal before discount
        subtotal = base_total + weekend_surcharge + seasonal_adjustment + extra_guest_surcharge
        discount_amount, promo_discount, promo_refusal = _best_discount(
            discounts, promo, open_nights, calendar_nights, nights
        )
        total = subtotal - discount_amount

        return PriceBreakdown(
            nights=nights,
            units=nights,
            unit_label="nights",
            base_total=base_total,
            weekend_surcharge=weekend_surcharge,
            seasonal_adjustment=seasonal_adjustment,
            extra_guest_surcharge=extra_guest_surcharge,
            discount_amount=discount_amount,
            total=max(total, Decimal("0")),
            promo_discount=promo_discount,
            promo_refusal=promo_refusal,
        )
