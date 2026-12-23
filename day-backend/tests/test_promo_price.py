"""What a promo code takes off a stay's price: nights only, the bigger of it and the long-stay
discount, a night priced on the calendar only when the code says so, and whole prices stay whole."""

import uuid
from datetime import date, datetime
from decimal import Decimal

import pytest

from app.domain.booking.value_objects import RentalMode
from app.domain.promo.entities import PromoTerms
from app.domain.property.entities import DiscountRule, PricingConfig
from tests.test_booking_services import (
    COMPANY_ID,
    FakeDayPriceRepository,
    FakeDiscountRuleRepository,
    FakePricingConfigRepository,
    _build_price_calculator,
)

# 1 July 2030 is a Monday; no weekend markup is set, so the weekday does not matter.
JUL = {d: date(2030, 7, d) for d in range(1, 32)}


def _code(**terms) -> PromoTerms:
    return PromoTerms(**{"code": "SUMMER", "discount_percent": Decimal("10"), **terms})


class Flat:
    def __init__(self, **pricing):
        self.pricing = FakePricingConfigRepository()
        self.discounts = FakeDiscountRuleRepository()
        self.days = FakeDayPriceRepository()
        self.config = PricingConfig(property_id=uuid.uuid4(), **{"base_price": Decimal("10000"), **pricing})
        self.calc = _build_price_calculator(self.pricing, discount_repo=self.discounts, day_price_repo=self.days)

    async def price(self, check_in=JUL[1], check_out=JUL[4], promo=None, adults=1, mode=RentalMode.DAILY):
        await self.pricing.save(self.config)
        return await self.calc.calculate(self.config.property_id, check_in, check_out, adults, 0, mode, promo=promo)

    async def long_stay(self, **rule):
        await self.discounts.save(DiscountRule(pricing_config_id=self.config.id, **rule))

    async def on_calendar(self, night: date, price: str):
        await self.days.set_prices(COMPANY_ID, self.config.property_id, [night], Decimal(price))


@pytest.mark.parametrize(
    ("terms", "discount"),
    [
        ({}, "3000"),  # 10 % of three nights at 10 000
        ({"discount_percent": None, "discount_fixed": Decimal("5000")}, "5000"),  # once per booking
        ({"discount_percent": None, "discount_fixed": Decimal("20000")}, "15000"),  # capped at 50 %
    ],
)
async def test_a_code_takes_its_discount_off_the_nights(terms, discount):
    price = await Flat().price(promo=_code(**terms))
    assert (price.promo_discount, price.discount_amount, price.promo_refusal) == (
        Decimal(discount), Decimal(discount), None,
    )
    assert price.total == Decimal("30000") - Decimal(discount)


@pytest.mark.parametrize(
    ("stay_from", "stay_until", "nights_covered"),
    [
        (JUL[3], None, 2),  # the 3rd and 4th
        (None, JUL[2], 2),  # the 1st and 2nd
        (JUL[2], JUL[2], 1),
        (JUL[4], JUL[10], 1),  # the last night, dated by its evening
        (JUL[1], JUL[4], 4),
        (JUL[1], JUL[5], 4),  # the check-out day is no night
    ],
)
async def test_a_code_covers_only_the_nights_in_its_window(stay_from, stay_until, nights_covered):
    price = await Flat().price(check_out=JUL[5], promo=_code(stay_from=stay_from, stay_until=stay_until))
    assert price.promo_discount == Decimal("1000") * nights_covered


@pytest.mark.parametrize(("stay_from", "stay_until"), [(JUL[4], None), (None, date(2030, 6, 30))])
async def test_a_code_with_no_night_of_the_stay_is_refused(stay_from, stay_until):
    price = await Flat().price(promo=_code(stay_from=stay_from, stay_until=stay_until))
    assert (price.promo_refusal, price.promo_discount, price.total) == ("dates", 0, Decimal("30000"))


async def test_a_code_leaves_a_calendar_night_and_its_extra_guest_whole():
    flat = Flat(extra_adult_price=Decimal("1000"))
    await flat.on_calendar(JUL[2], "30000")
    # Two ordinary nights with one extra guest: 2 × 11 000; the calendar night and its 1 000 stay whole.
    price = await flat.price(promo=_code(), adults=2)
    assert (price.promo_discount, price.total) == (Decimal("2200"), Decimal("53000") - Decimal("2200"))


async def test_a_code_for_calendar_prices_cuts_the_calendar_night_too_with_its_extra_guest():
    flat = Flat(extra_adult_price=Decimal("1000"))
    await flat.on_calendar(JUL[2], "30000")
    price = await flat.price(promo=_code(calendar_nights=True), adults=2)
    # 10 % of 11 000 + 31 000 + 11 000.
    assert (price.promo_discount, price.total) == (Decimal("5300"), Decimal("53000") - Decimal("5300"))


@pytest.mark.parametrize(
    ("terms", "discount", "refusal"),
    [
        ({}, "0", "dates"),
        ({"calendar_nights": True}, "15000", None),
        ({"calendar_nights": True, "stay_from": JUL[2], "stay_until": JUL[2]}, "5000", None),  # its window still holds
        ({"calendar_nights": True, "discount_percent": Decimal("50")}, "75000", None),
        ({"calendar_nights": True, "discount_percent": None, "discount_fixed": Decimal("90000")}, "75000", None),  # cap
    ],
)
async def test_a_stay_of_calendar_nights_only(terms, discount, refusal):
    flat = Flat()
    for day in (1, 2, 3):
        await flat.on_calendar(JUL[day], "50000")
    price = await flat.price(promo=_code(**terms))
    assert (price.promo_discount, price.promo_refusal) == (Decimal(discount), refusal)
    assert price.total == Decimal("150000") - Decimal(discount)


async def test_the_long_stay_discount_still_leaves_calendar_nights_whole():
    flat = Flat()
    await flat.on_calendar(JUL[2], "30000")
    await flat.long_stay(min_nights=3, discount_percent=Decimal("20"))
    # 20 % of the two ordinary nights is 4 000; the code's 10 % of all three is 5 000 and wins.
    price = await flat.price(promo=_code(calendar_nights=True))
    assert (price.discount_amount, price.promo_discount) == (Decimal("5000"), Decimal("5000"))
    assert (await flat.price()).discount_amount == Decimal("4000")


@pytest.mark.parametrize(
    ("percent", "discount", "promo_discount", "refusal"),
    [
        ("5", "3000", "0", "long_stay"),  # the long-stay discount is bigger
        ("10", "3000", "0", "long_stay"),  # a tie keeps the long-stay one and spares the code
        ("15", "4500", "4500", None),  # the code is bigger
    ],
)
async def test_a_stay_gets_the_bigger_of_the_long_stay_discount_and_the_code(
    percent, discount, promo_discount, refusal
):
    flat = Flat()
    await flat.long_stay(min_nights=3, discount_percent=Decimal("10"))
    price = await flat.price(promo=_code(discount_percent=Decimal(percent)))
    assert (price.discount_amount, price.promo_discount, price.promo_refusal) == (
        Decimal(discount), Decimal(promo_discount), refusal,
    )


@pytest.mark.parametrize(("min_nights", "refusal"), [(3, None), (4, "min_nights")])
async def test_a_codes_minimum_counts_the_whole_stay(min_nights, refusal):
    # The window holds one night of three: the minimum still counts all three.
    price = await Flat().price(promo=_code(min_nights=min_nights, stay_from=JUL[3]))
    assert price.promo_refusal == refusal


@pytest.mark.parametrize(
    ("pricing", "check_out"),
    [
        ({"hourly_price": Decimal("3000")}, datetime(2030, 7, 1, 13)),
        # Past a day a tariff flat sells whole days, priced as nights: still a stay by the hour.
        ({"price_3h": Decimal("8000")}, datetime(2030, 7, 3, 12)),
    ],
)
async def test_a_stay_by_the_hour_takes_no_code(pricing, check_out):
    flat = Flat(**pricing)
    without = await flat.price(datetime(2030, 7, 1, 10), check_out, mode=RentalMode.HOURLY)
    price = await flat.price(datetime(2030, 7, 1, 10), check_out, promo=_code(), mode=RentalMode.HOURLY)
    assert (price.promo_refusal, price.promo_discount, price.total) == ("hourly", 0, without.total)


@pytest.mark.parametrize(
    ("base_price", "terms", "discount"),
    [
        # 15 % of 18 990 is 2 848.50: a whole price gets a whole discount, half up.
        ("18990", {"discount_percent": Decimal("15")}, "2849"),
        ("18991", {"discount_percent": Decimal("50")}, "9495"),  # but never past the 50 % cap
        ("18991", {"discount_percent": None, "discount_fixed": Decimal("10000")}, "9495"),
        ("100.50", {}, "10.05"),  # a price with a fraction keeps the discount as worked out
    ],
)
async def test_a_whole_price_stays_whole_after_a_code(base_price, terms, discount):
    price = await Flat(base_price=Decimal(base_price)).price(check_out=JUL[2], promo=_code(**terms))
    assert price.promo_discount == Decimal(discount)


async def test_a_whole_price_stays_whole_after_a_long_stay_discount():
    flat = Flat(base_price=Decimal("18990"))
    await flat.long_stay(min_nights=1, discount_percent=Decimal("15"))
    price = await flat.price(check_out=JUL[2])
    assert (price.discount_amount, price.total) == (Decimal("2849"), Decimal("16141"))


def test_a_codes_terms_survive_the_json_they_are_kept_in():
    terms = _code(discount_percent=None, discount_fixed=Decimal("5000.50"), stay_from=JUL[1], min_nights=3)
    assert PromoTerms.from_dict(terms.to_dict()) == terms
    # A code without the switch is kept as before it existed; with it, the booking remembers.
    assert "calendar_nights" not in terms.to_dict()
    festive = _code(calendar_nights=True)
    assert PromoTerms.from_dict(festive.to_dict()) == festive
