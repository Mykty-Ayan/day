"""Day's common catalogue: a guest looks for a flat by city and dates across the companies
whose owners said yes. The one place that reads flats of more than one company."""

import uuid
from datetime import date, timedelta
from decimal import Decimal

import pytest

from app.application.property.catalog import merge_cities
from app.domain.auth.permissions import Permission
from tests.catalog_approval import approve_catalog_of_flat
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

CATALOG = "/api/v1/public/catalog"


def test_one_city_typed_in_two_ways_is_one_city_under_its_usual_spelling():
    cities = merge_cities([("Алматы", 3), ("алматы", 1), ("Астана", 2), ("АЛМАТЫ", 1)])

    assert [(c.name, c.flats) for c in cities] == [("Алматы", 5), ("Астана", 2)]
    assert set(cities[0].spellings) == {"Алматы", "алматы", "АЛМАТЫ"}


async def _codes(client, **params) -> list[str]:
    page = await client.get(CATALOG, params=params)
    assert page.status_code == 200, page.text
    return [f["code"] for f in page.json()["flats"]]


@pytest.mark.integration
async def test_a_flat_is_in_the_catalogue_only_with_its_owner_s_yes_and_its_city(flat, monkeypatch):  # noqa: F811
    from app.presentation.api.v1 import site

    client, prop, use = flat
    # The whole catalogue, not its first 60: the test base keeps other runs' flats at the same price,
    # and which of them the cut keeps is up to their ids.
    monkeypatch.setattr(site, "MAX_CATALOG_FLATS", 10_000)
    slug, city = f"k-{uuid.uuid4().hex[:8]}", f"Город {uuid.uuid4().hex[:6]}"
    use(Permission.SETTINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    code = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    await client.patch(f"/api/v1/properties/{prop}", json={"city": city, "rooms": 2})

    # A site, but no yes: the flat is for those who hold its link.
    await client.put("/api/v1/site", json={"slug": slug, "title": "Munar"})
    use()  # a guest
    assert code not in await _codes(client, city=city)
    assert code not in await _codes(client)

    use(Permission.SETTINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    await client.put("/api/v1/site", json={"slug": slug, "title": "Munar", "in_catalog": True})
    # The yes is the owner's; the catalogue waits for Day's.
    use()
    assert code not in await _codes(client, city=city)
    await approve_catalog_of_flat(prop)
    page = (await client.get(CATALOG, params={"city": city.upper()})).json()
    assert [(f["code"], f["city"], f["rooms"], f["night_price"]) for f in page["flats"]] == [(code, city, 2, 20000.0)]
    assert page["flats"][0]["company"] == {"slug": slug, "title": "Munar"}
    assert {"name": city, "flats": 1} in page["cities"]
    # Nothing of the owner's side leaves: no internal name, no address, no id.
    assert not {"internal_name", "address_full", "id", "company_id"} & set(page["flats"][0])
    assert code in await _codes(client)

    # No city: a guest has nothing to find it by.
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    await client.patch(f"/api/v1/properties/{prop}", json={"city": None})
    use()
    assert code not in await _codes(client)


@pytest.mark.integration
async def test_another_company_s_flats_stay_out_until_that_company_says_yes(flat):  # noqa: F811
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.property import PricingConfigModel, PropertyModel
    from app.infrastructure.models.site import CompanySiteModel
    from tests.test_property_tag_filter import _seed

    client, prop, use = flat
    city = f"Город {uuid.uuid4().hex[:6]}"
    theirs, their_flat = uuid.uuid4(), uuid.uuid4()
    await _seed(
        CompanyModel(id=theirs, name=f"Catalog other {theirs.hex[:6]}"),
        CompanySiteModel(company_id=theirs, slug=f"o-{theirs.hex[:8]}", title="Чужая", in_catalog=False),
        PropertyModel(id=their_flat, company_id=theirs, name="Чужая студия", internal_name="x1", type="apartment",
                      status="active", rental_mode="daily", city=city),
        PricingConfigModel(property_id=their_flat, base_price=Decimal("15000")),
    )
    use(Permission.SETTINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    await client.patch(f"/api/v1/properties/{prop}", json={"city": city})
    await client.put("/api/v1/site", json={"slug": f"k-{uuid.uuid4().hex[:8]}", "title": "Munar", "in_catalog": True})
    await approve_catalog_of_flat(prop)

    use()
    page = (await client.get(CATALOG, params={"city": city})).json()

    assert [f["name"] for f in page["flats"]] == ["Т13"]
    assert {"name": city, "flats": 1} in page["cities"]


@pytest.mark.integration
async def test_with_dates_the_catalogue_shows_only_the_flats_free_for_them_with_the_price_of_the_stay(flat):  # noqa: F811
    client, prop, use = flat
    city = f"Город {uuid.uuid4().hex[:6]}"
    use(Permission.SETTINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE,
        Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)
    code = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    await client.patch(f"/api/v1/properties/{prop}", json={"city": city, "max_guests": 3})
    await client.put("/api/v1/site", json={"slug": f"k-{uuid.uuid4().hex[:8]}", "title": "Munar", "in_catalog": True})
    await approve_catalog_of_flat(prop)
    today = date.today()
    booked = await client.post("/api/v1/bookings", json={
        "property_id": str(prop), "guest_name": "Ерлан", "guest_phone": "+77010001299",
        "check_in": f"{today + timedelta(days=10)}T14:00:00", "check_out": f"{today + timedelta(days=12)}T12:00:00",
    })
    assert booked.status_code == 201, booked.text

    use()  # a guest

    def on(first: int, last: int, guests: int = 2):
        return {"city": city, "check_in": str(today + timedelta(days=first)),
                "check_out": str(today + timedelta(days=last)), "guests": guests}

    free = (await client.get(CATALOG, params=on(20, 22))).json()["flats"]
    assert [(f["code"], f["stay_free"], f["stay_total"]) for f in free] == [(code, True, 40000.0)]
    # Taken for a night of the stay, or too many guests: not shown.
    assert await _codes(client, **on(11, 13)) == []
    assert await _codes(client, **on(20, 22, guests=4)) == []
    # Dates a guest cannot pick are refused.
    for first, last in ((-1, 1), (3, 3), (0, 31)):
        assert (await client.get(CATALOG, params=on(first, last))).status_code == 422, (first, last)
    assert (await client.get(CATALOG, params={"check_in": str(today)})).status_code == 422


@pytest.mark.integration
async def test_the_catalogue_lists_no_flat_let_by_the_hour_alone_and_none_off_sale(flat):  # noqa: F811
    client, prop, use = flat
    city = f"Город {uuid.uuid4().hex[:6]}"
    use(Permission.SETTINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    code = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    await client.patch(f"/api/v1/properties/{prop}", json={"city": city})
    await client.put("/api/v1/site", json={"slug": f"k-{uuid.uuid4().hex[:8]}", "title": "Munar", "in_catalog": True})
    await approve_catalog_of_flat(prop)
    assert code in await _codes(client, city=city)

    await client.put(f"/api/v1/properties/{prop}/pricing", json={"base_price": 20000, "hourly_price": 3000})
    assert (await client.patch(f"/api/v1/properties/{prop}", json={"rental_mode": "hourly"})).status_code == 200
    assert await _codes(client, city=city) == []

    assert (await client.patch(f"/api/v1/properties/{prop}", json={"rental_mode": "daily"})).status_code == 200
    assert (await client.post(f"/api/v1/properties/{prop}/status", json={"target_status": "paused"})).status_code == 200
    assert await _codes(client, city=city) == []
