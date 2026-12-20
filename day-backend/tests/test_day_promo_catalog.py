"""The guests' catalogue opened with a Day code (`?promo=`): only the flats of the hosts that take part in
the code, and the code named for the page's heading. The plan of 0.15.0, section 8 (12) and PR 8a.
A Day code here has a random name and only these tests' hosts take part in it, so what the catalogue lists
with it is exactly theirs, whatever the shared database holds."""

import secrets
import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal

import pytest

from app.domain.promo.entities import PromoCode
from tests.test_catalog_review import CATALOG, api  # noqa: F401  (api: a fixture)
from tests.test_day_promo_store import _add, _booking, _code, _name, _phone, _repo, _seed, _session

PREVIEW = "/api/v1/public/preview"


async def _shop(city: str, *, price: int = 20000, ticked=True, review="approved", guests: int = 4):
    """A company with one flat in the city, in the catalogue or not: (company id, the flat's name)."""
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.property import PricingConfigModel, PropertyModel
    from app.infrastructure.models.site import CompanySiteModel

    company, flat, name = uuid.uuid4(), uuid.uuid4(), f"К{secrets.token_hex(4)}"
    await _seed(
        CompanyModel(id=company, name=f"Catalog Day code {company.hex[:6]}"),
        CompanySiteModel(company_id=company, slug=f"d-{company.hex[:10]}", title="Дом", in_catalog=ticked,
                         catalog_review=review),
        PropertyModel(id=flat, company_id=company, name=name, internal_name=name, type="apartment", status="active",
                      rental_mode="daily", city=city, max_guests=guests),
        PricingConfigModel(property_id=flat, base_price=Decimal(price)),
    )
    return company, name


async def _join(promo_id, company_id) -> None:
    async with _session() as session:
        assert await _repo(session).join_day(promo_id, company_id, uuid.uuid4(), datetime.utcnow())


async def _leave(promo_id, company_id) -> None:
    async with _session() as session:
        await _repo(session).leave_day(promo_id, company_id, datetime.utcnow())


async def _day(*members: uuid.UUID, **fields):
    promo = await _add(_code(None, **fields))
    for company in members:
        await _join(promo.id, company)
    return promo


async def _get(client, **params) -> dict:
    answer = await client.get(CATALOG, params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()


def _names(page: dict) -> list[str]:
    return sorted(f["name"] for f in page["flats"])


@pytest.mark.integration
async def test_with_a_day_code_only_the_flats_of_those_who_take_part_are_listed_and_the_code_is_named(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    (in_, a), (_, b) = await _shop(city), await _shop(city)
    promo = await _day(in_)

    plain, coded = await _get(api, city=city), await _get(api, city=city, promo=promo.code)

    assert _names(plain) == sorted([a, b]) and plain["promo"] is None
    assert _names(coded) == [a]
    # Only the code and its discount: nothing of limits, uses or who takes part.
    assert set(coded["promo"]) == {"code", "discount_percent", "discount_fixed"}
    assert coded["promo"]["code"] == promo.code and Decimal(coded["promo"]["discount_percent"]) == 10
    assert coded["promo"]["discount_fixed"] is None
    # The prices in the list stay the flat's own, without the code.
    assert coded["flats"][0]["night_price"] == 20000.0
    # A sum, too.
    fixed = await _add(PromoCode(company_id=None, code=_name(), discount_fixed=Decimal("5000")))
    await _join(fixed.id, in_)
    sum_page = await _get(api, city=city, promo=fixed.code)
    assert Decimal(sum_page["promo"]["discount_fixed"]) == 5000 and sum_page["promo"]["discount_percent"] is None


@pytest.mark.integration
async def test_a_host_that_takes_part_but_is_not_in_the_catalogue_is_not_listed(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    (ok, a), (no_tick, _), (not_approved, _) = (
        await _shop(city),
        await _shop(city, ticked=False, review="approved"),
        await _shop(city, ticked=True, review="pending"),
    )
    promo = await _day(ok, no_tick, not_approved)

    assert _names(await _get(api, city=city, promo=promo.code)) == [a]


@pytest.mark.integration
async def test_a_code_nobody_in_the_catalogue_takes_part_in_gives_the_plain_catalogue(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    (_, a), (outside, _) = await _shop(city), await _shop(city, ticked=False)
    lonely, joined_outside = await _day(), await _day(outside)

    plain = await _get(api, city=city)
    for promo in (lonely, joined_outside):
        assert await _get(api, city=city, promo=promo.code) == plain
    assert plain["promo"] is None and _names(plain) == [a]


@pytest.mark.integration
async def test_a_participant_s_flat_past_the_limit_of_the_whole_catalogue_is_still_listed(api, monkeypatch):  # noqa: F811
    from app.presentation.api.v1 import site

    city = f"Город {uuid.uuid4().hex[:6]}"
    # The dearest flat of the catalogue by far: the cut of the whole catalogue (cheapest first) drops it.
    (member, dear), _ = await _shop(city, price=900_000_000), await _shop(city, price=100)
    promo = await _day(member)
    monkeypatch.setattr(site, "MAX_CATALOG_FLATS", 1)

    assert dear not in _names(await _get(api))
    assert _names(await _get(api, promo=promo.code)) == [dear]


@pytest.mark.integration
async def test_the_cities_and_their_counts_with_a_code_are_the_participants_only(api):  # noqa: F811
    one, two = f"Город {uuid.uuid4().hex[:6]}", f"Город {uuid.uuid4().hex[:6]}"
    (in_one, a), (in_two, b), _, _ = await _shop(one), await _shop(two), await _shop(one), await _shop(two)
    # A second flat of the participant in the first city.
    (twin, c) = await _shop(one)
    promo = await _day(in_one, in_two, twin)

    page = await _get(api, promo=promo.code)

    assert sorted((x["name"], x["flats"]) for x in page["cities"]) == sorted([(one, 2), (two, 1)])
    assert _names(page) == sorted([a, b, c])
    # A city and the code: both hold.
    assert _names(await _get(api, promo=promo.code, city=two)) == [b]
    assert _names(await _get(api, promo=promo.code, city=one.upper())) == sorted([a, c])


@pytest.mark.integration
async def test_dates_and_guests_still_pick_the_free_flats_of_the_participants(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    (roomy, big), (small, little) = await _shop(city, guests=4), await _shop(city, guests=2)
    promo = await _day(roomy, small)
    today = date.today()
    stay = {"check_in": str(today + timedelta(days=20)), "check_out": str(today + timedelta(days=22))}

    two = await _get(api, city=city, promo=promo.code, guests=2, **stay)
    four = await _get(api, city=city, promo=promo.code, guests=4, **stay)

    assert _names(two) == sorted([big, little]) and {f["stay_total"] for f in two["flats"]} == {40000.0}
    assert _names(four) == [big] and four["promo"]["code"] == promo.code


async def _cases(member: uuid.UUID, other: uuid.UUID) -> dict[str, str]:
    """Texts that are not a live Day code, each of a different kind."""
    from app.infrastructure.models.guest_app import GuestAccountModel

    yesterday, long_ago = date.today() - timedelta(days=2), date.today() - timedelta(days=20)
    off = await _day(member, is_active=False)
    past = await _day(member, book_until=yesterday)
    used = await _day(member, max_uses=1)
    await _booking(member, used.id, _phone(), days=3)
    left = await _day(member)
    await _leave(left.id, member)
    await _day(other, book_until=long_ago)
    personal = "".join(secrets.choice("23456789ABCDEFGHJKMNPQRSTUVWXYZ") for _ in range(7))
    await _seed(GuestAccountModel(id=uuid.uuid4(), phone=_phone(), language="ru", referral_code=personal))
    host = await _add(_code(member))
    return {
        "a host's own code": host.code, "a guest's personal code": personal, "a Day code that is off": off.code,
        "a Day code past its last day": past.code, "a Day code used up": used.code,
        "a Day code the host left": left.code, "a wrong text": "NOPE-" + _name(), "an empty text": "",
        "spaces": "   ",
    }


@pytest.mark.integration
async def test_any_text_that_is_not_a_live_day_code_gives_the_plain_catalogue_and_no_code(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    (member, a), (other, _) = await _shop(city), await _shop(city)
    alive = await _day(member)
    plain = await _get(api, city=city)

    for why, text in (await _cases(member, other)).items():
        page = await _get(api, city=city, promo=text)
        assert page == plain and page["promo"] is None, why
    # The control: a live code does change the answer.
    assert _names(await _get(api, city=city, promo=alive.code)) == [a]


@pytest.mark.integration
async def test_a_code_with_room_left_and_a_last_day_today_is_alive(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    member, a = await _shop(city)
    promo = await _day(member, max_uses=2, book_until=date.today() + timedelta(days=1))
    await _booking(member, promo.id, _phone(), days=4)

    assert _names(await _get(api, city=city, promo=promo.code)) == [a]


@pytest.mark.integration
async def test_the_code_is_found_whatever_the_letter_case_and_the_spaces(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    member, a = await _shop(city)
    promo = await _day(member)

    for text in (promo.code.lower(), f"  {promo.code}  ", f" {promo.code.title()}"):
        page = await _get(api, city=city, promo=text)
        assert _names(page) == [a] and page["promo"]["code"] == promo.code, text


@pytest.mark.integration
async def test_the_pages_for_robots_and_the_sitemap_do_not_read_the_code(api):  # noqa: F811
    city = f"Город {uuid.uuid4().hex[:6]}"
    member, _ = await _shop(city)
    await _shop(city)
    promo = await _day(member)

    for path in ("/catalog", "/sitemap.xml", "/llms.txt", "/almaty"):
        plain = await api.get(PREVIEW + path)
        coded = await api.get(PREVIEW + path, params={"promo": promo.code})
        assert (coded.status_code, coded.text) == (plain.status_code, plain.text), path
