"""Day's own words for guests: what a complex's page needs, and which flats of the catalogue are on it."""

import uuid

import pytest

from app.application.property.guest_pages import COMPLEX_PAGES, complex_page, flats_by_complex
from app.domain.auth.permissions import Permission
from app.domain.site.entities import CITY_PAGES
from tests.catalog_approval import approve_catalog_of_flat
from tests.test_property_facts import flat  # noqa: F401  (a fixture)


def test_a_complexs_page_is_written_in_every_language():
    for page in COMPLEX_PAGES:
        assert page.city in CITY_PAGES and page.slug.startswith("zhk-") and page.name in page.spellings
        assert set(page.about) == {"ru", "kk", "en"}
        assert len({len(told) for told in page.about.values()}) == 1
        for lang in ("ru", "kk", "en"):
            assert all(place["name"] and place["by"] in ("walk", "car") for place in page.places(lang))


def test_a_complex_is_found_in_its_own_city_alone():
    assert complex_page(" алматы ", "zhk-auezov-city").name == "Auezov City"
    assert complex_page("Астана", "zhk-auezov-city") is None
    assert complex_page(None, "zhk-auezov-city") is None


def test_a_complex_counts_its_newer_part_and_any_spelling_and_is_left_out_when_empty():
    rows = [("Алматы", "Auezov City", 4), ("алматы ", " AUEZOV CITY PRO", 1), ("Астана", "Auezov City", 7),
            ("Алматы", "Другой", 2)]
    assert [(page.slug, flats) for page, flats in flats_by_complex(rows)] == [("zhk-auezov-city", 5)]
    assert flats_by_complex([("Алматы", "Другой", 2)]) == []


@pytest.mark.integration
async def test_a_complexs_page_shows_its_flats_alone(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE, Permission.SETTINGS_WRITE)
    code = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    await client.patch(f"/api/v1/properties/{prop}", json={"city": "Алматы", "complex_name": "Другой дом"})
    await client.put("/api/v1/site", json={"slug": f"z-{uuid.uuid4().hex[:8]}", "title": "Z", "in_catalog": True})
    await approve_catalog_of_flat(prop)
    ask = {"city": "Алматы", "complex": "zhk-auezov-city"}

    async def shown(**more):
        answer = await client.get("/api/v1/public/catalog", params=ask | more)
        assert answer.status_code == 200, answer.text
        return answer.json()

    assert code not in [f["code"] for f in (await shown())["flats"]]
    use(Permission.PROPERTIES_WRITE)
    await client.patch(f"/api/v1/properties/{prop}", json={"complex_name": "auezov city PRO"})
    use()
    page = await shown(lang="en")
    assert code in [f["code"] for f in page["flats"]]
    assert page["complex"]["name"] == "Auezov City" and page["complex"]["about"][0].startswith("Auezov City is a")
    assert "zhk-auezov-city" not in [c["slug"] for c in page["complexes"]]
    # The city's page and the sitemap lead to it; a complex of another city or an unknown one is not found.
    city = (await client.get("/api/v1/public/catalog", params={"city": "Алматы"})).json()
    assert "zhk-auezov-city" in [c["slug"] for c in city["complexes"]] and city["complex"] is None
    assert "/almaty/zhk-auezov-city</loc>" in (await client.get("/api/v1/public/preview/sitemap.xml")).text
    assert (await client.get("/api/v1/public/preview/day/ru/almaty/zhk-auezov-city")).status_code == 200
    for wrong in ({"city": "Астана"}, {"complex": "zhk-nothing"}):
        assert (await client.get("/api/v1/public/catalog", params=ask | wrong)).status_code == 404
