"""Promo codes a host creates: the rules, and the endpoints that keep them. No price changes here."""

import uuid
from datetime import date, datetime
from decimal import Decimal

import pytest

from app.domain.auth.permissions import Permission
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

_ROUTE = "/api/v1/promo-codes"


def _code(**changes):
    from app.domain.promo.entities import PromoCode

    fields = {"company_id": uuid.uuid4(), "code": "SUMMER-10", "discount_percent": Decimal("10")}
    return PromoCode(**{**fields, **changes})


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("summer10", "SUMMER10"),
        ("  Лето-2030 ", "ЛЕТО-2030"),
        ("қыс_25", "ҚЫС_25"),
        ("éte", "ÉTE"),  # a letter and its accent are one letter
    ],
)
def test_a_code_is_stored_in_one_form(raw, expected):
    from app.domain.promo.entities import normalise_code

    assert normalise_code(raw) == expected


@pytest.mark.parametrize(
    "changes",
    [
        {},
        {"code": "ЛЕТО-2030", "discount_percent": Decimal("50")},
        {"code": "A" * 32, "discount_percent": None, "discount_fixed": Decimal("5000")},
        {"stay_from": date(2030, 7, 1), "stay_until": date(2030, 7, 1)},
        {"stay_from": date(2030, 7, 1)},
        {"min_nights": 365, "max_uses": 1},
    ],
)
def test_a_code_that_keeps_the_rules_passes(changes):
    _code(**changes).check()


@pytest.mark.parametrize(
    "changes",
    [
        {"code": "AB"},
        {"code": "A" * 33},
        {"code": "SUM MER"},
        {"code": "-SUMMER"},
        {"code": "SUMMER_"},
        {"code": "SUMMER!"},
        {"code": "summer"},  # not normalised
        {"discount_percent": None},  # no discount
        {"discount_fixed": Decimal("5000")},  # two discounts
        {"discount_percent": Decimal("0")},
        {"discount_percent": Decimal("50.01")},
        {"discount_percent": None, "discount_fixed": Decimal("0")},
        {"stay_from": date(2030, 7, 2), "stay_until": date(2030, 7, 1)},
        {"min_nights": 0},
        {"min_nights": 366},
        {"max_uses": 0},
    ],
)
def test_a_code_that_breaks_a_rule_is_refused(changes):
    with pytest.raises(ValueError):
        _code(**changes).check()


async def _held(company_id, code):
    """What the database holds for a code of a company, read on its own connection."""
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.config import settings
    from app.infrastructure.models.promo import PromoCodeModel

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine)() as session:
            m = await session.scalar(
                select(PromoCodeModel).where(PromoCodeModel.company_id == company_id, PromoCodeModel.code == code)
            )
            return None if m is None else (m.discount_percent, m.discount_fixed, m.min_nights, m.is_active)
    finally:
        await engine.dispose()


async def _other_company(code="SUMMER"):
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.promo import PromoCodeModel
    from tests.test_property_tag_filter import _seed

    theirs, their_code = uuid.uuid4(), uuid.uuid4()
    await _seed(
        CompanyModel(id=theirs, name=f"Promo other {theirs.hex[:6]}"),
        PromoCodeModel(
            id=their_code, company_id=theirs, code=code, discount_percent=Decimal("10"), min_nights=1,
            once_per_guest=False, is_active=True, created_at=datetime.utcnow(),
        ),
    )
    return theirs, their_code


@pytest.mark.integration
async def test_a_code_is_made_listed_changed_and_switched_off(flat):  # noqa: F811  (the imported fixture)
    client, _, use = flat
    use(Permission.PROPERTIES_WRITE)

    made = await client.post(_ROUTE, json={"code": " лето-10 ", "discount_percent": 10, "book_until": "2030-06-30"})
    assert made.status_code == 201, made.text
    code = made.json()
    assert (code["code"], code["discount_percent"], code["min_nights"]) == ("ЛЕТО-10", "10.00", 1)
    assert code["is_active"] is True
    assert (code["once_per_guest"], code["max_uses"], code["book_until"]) == (False, None, "2030-06-30")
    assert code["calendar_nights"] is False
    second = (await client.post(_ROUTE, json={"code": "winter", "discount_fixed": 5000, "max_uses": 3})).json()
    assert [c["id"] for c in (await client.get(_ROUTE)).json()] == [second["id"], code["id"]]  # newest first

    changed = await client.patch(f"{_ROUTE}/{code['id']}", json={
        "min_nights": 3, "once_per_guest": True, "calendar_nights": True,
    })
    assert changed.status_code == 200, changed.text
    assert (changed.json()["min_nights"], changed.json()["once_per_guest"]) == (3, True)
    assert changed.json()["calendar_nights"] is True

    off = await client.patch(f"{_ROUTE}/{code['id']}", json={"is_active": False})
    assert off.json()["is_active"] is False
    assert [c["id"] for c in (await client.get(_ROUTE)).json()] == [second["id"]]
    assert len((await client.get(_ROUTE, params={"include_inactive": True})).json()) == 2


@pytest.mark.integration
async def test_a_code_a_company_has_is_taken_in_any_case_and_even_when_off(flat):  # noqa: F811
    client, _, use = flat
    use(Permission.PROPERTIES_WRITE)
    first = (await client.post(_ROUTE, json={"code": "Summer", "discount_percent": 10})).json()

    assert (await client.post(_ROUTE, json={"code": "SUMMER", "discount_percent": 5})).status_code == 409
    await client.patch(f"{_ROUTE}/{first['id']}", json={"is_active": False})
    assert (await client.post(_ROUTE, json={"code": "summer", "discount_percent": 5})).status_code == 409

    # Another company holding the same code is no matter of ours.
    await _other_company("AUTUMN")
    assert (await client.post(_ROUTE, json={"code": "autumn", "discount_percent": 5})).status_code == 201


@pytest.mark.integration
async def test_another_companys_code_is_not_seen_or_changed(flat):  # noqa: F811  (the imported fixture)
    client, _, use = flat
    theirs, their_code = await _other_company()
    use(Permission.PROPERTIES_WRITE)

    assert (await client.get(_ROUTE, params={"include_inactive": True})).json() == []
    refused = await client.patch(f"{_ROUTE}/{their_code}", json={"is_active": False, "min_nights": 9})
    assert refused.status_code == 404
    assert (await client.patch(f"{_ROUTE}/{uuid.uuid4()}", json={"min_nights": 2})).status_code == 404
    assert await _held(theirs, "SUMMER") == (Decimal("10.00"), None, 1, True)


@pytest.mark.integration
async def test_the_crms_key_cannot_touch_codes(flat):  # noqa: F811  (the imported fixture)
    client, _, use = flat
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ)
    code_id = uuid.uuid4()

    assert (await client.get(_ROUTE)).status_code == 403
    assert (await client.post(_ROUTE, json={"code": "SUMMER", "discount_percent": 10})).status_code == 403
    assert (await client.patch(f"{_ROUTE}/{code_id}", json={"is_active": False})).status_code == 403


@pytest.mark.integration
async def test_a_change_is_checked_as_the_code_it_makes(flat):  # noqa: F811  (the imported fixture)
    client, _, use = flat
    use(Permission.PROPERTIES_WRITE)
    code = (await client.post(
        _ROUTE, json={"code": "SUMMER", "discount_percent": 10, "book_until": "2030-06-30",
                      "stay_from": "2030-07-01", "stay_until": "2030-07-31", "max_uses": 5},
    )).json()
    path = f"{_ROUTE}/{code['id']}"

    to_sum = await client.patch(path, json={"discount_percent": None, "discount_fixed": 5000})
    assert (to_sum.json()["discount_percent"], to_sum.json()["discount_fixed"]) == (None, "5000.00")

    # A merged result that breaks a rule is refused and nothing is kept of it.
    for body in (
        {"discount_percent": 20},  # two discounts
        {"discount_fixed": None},  # none
        {"stay_from": "2030-08-01"},  # after the end
        {"min_nights": 0},
        {"min_nights": None},
        {"once_per_guest": None},
        {"calendar_nights": None},
        {"is_active": None},
        {"code": "OTHER"},
        {"discount_fixed": 5000, "something": 1},
    ):
        assert (await client.patch(path, json=body)).status_code == 422, body
    again = (await client.get(_ROUTE)).json()[0]
    assert (again["discount_fixed"], again["discount_percent"], again["stay_from"], again["code"]) == (
        "5000.00", None, "2030-07-01", "SUMMER",
    )

    cleared = await client.patch(
        path, json={"book_until": None, "stay_from": None, "stay_until": None, "max_uses": None}
    )
    assert [cleared.json()[k] for k in ("book_until", "stay_from", "stay_until", "max_uses")] == [None] * 4


@pytest.mark.integration
async def test_two_writers_racing_for_one_code_leave_one_and_a_409(flat):  # noqa: F811  (the imported fixture)
    import asyncio

    client, _, use = flat
    use(Permission.PROPERTIES_WRITE)
    body = {"code": "RACE", "discount_percent": 10}

    answers = await asyncio.gather(*(client.post(_ROUTE, json=body) for _ in range(4)))

    assert sorted(a.status_code for a in answers) == [201, 409, 409, 409]
    assert len((await client.get(_ROUTE)).json()) == 1
