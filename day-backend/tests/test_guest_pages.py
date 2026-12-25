"""Day's own words for guests: what a complex's page needs, and which flats of the catalogue are on it."""

import html
import json
import uuid

import pytest

from app.application.property.guest_pages import COMPLEX_PAGES, GUIDES, complex_page, flats_by_complex
from app.application.property.page_notes import NOTES, page_notes
from app.domain.auth.permissions import Permission
from app.domain.property.entities import Property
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


def test_an_article_says_the_same_in_every_language():
    for page in GUIDES:
        shapes = [[(len(part["text"]), len(part["points"])) for part in page.texts[lang]["sections"]]
                  for lang in ("ru", "kk", "en")]
        assert shapes[0] == shapes[1] == shapes[2], page.slug
        # A search cuts a longer description.
        assert all(len(page.texts[lang]["description"]) <= 200 for lang in ("ru", "kk", "en")), page.slug


def test_the_notes_of_a_page_say_the_same_in_every_language():
    for page, notes in NOTES.items():
        assert page == "home" or page in CITY_PAGES
        shapes = [[(len(item["text"]), item.get("link", {}).get("url")) for item in notes[lang]["items"]]
                  for lang in ("ru", "kk", "en")]
        assert shapes[0] == shapes[1] == shapes[2], page


def test_a_citys_notes_name_its_least_prices_by_rooms_and_leave_them_out_with_none():
    flats = [(Property(name="x", rooms=rooms), night, None)
             for rooms, night in ((2, 20000.0), (1, 25000.0), (1, 18000.0), (3, None), (None, 9000.0))]
    first = page_notes(" алматы ", "ru", flats)["items"][0]["text"]
    assert first[0].replace("\u00a0", " ") == (
        "Сейчас в каталоге Day: 1 комната от 18 000 ₸ за ночь; 2 комнаты от 20 000 ₸ за ночь.")
    assert "{{" not in json.dumps([page_notes("Алматы", lang, flats) for lang in ("ru", "kk", "en")])
    assert len(page_notes("Алматы", "ru", [])["items"][0]["text"]) == len(first) - 1
    assert page_notes(None, "en", [])["title"] == "How Day works"
    # A city Day has written nothing of.
    assert page_notes("Астана", "ru", flats) is None and page_notes("Боровое", "ru", flats) is None


async def test_the_app_and_a_robot_get_the_same_article(monkeypatch):
    from fastapi import HTTPException

    from app.presentation.api.v1.guides import public_guide, public_guides
    from app.presentation.api.v1.link_preview import guide_preview

    assert [link.slug for link in await public_guides(lang="ru")] == [page.slug for page in GUIDES]
    for link in await public_guides(lang="ru"):
        article = await public_guide(link.slug, lang="ru")
        page = html.unescape((await guide_preview(link.slug, "ru")).body.decode())
        for part in (f"<h1>{article.title}</h1>", article.lead, '"@type": "Article"'):
            assert part in page, part
        for section in article.sections:
            for part in (section.heading, *section.text, *section.points):
                assert part in page, part
        # It leads to the other articles, not to itself.
        assert [other.slug for other in GUIDES if f"guide/{other.slug}\">" in page.split("Советы гостям")[1]] == [
            other.slug for other in GUIDES if other.slug != link.slug]
    assert (await guide_preview("nothing", "ru")).status_code == 404
    with pytest.raises(HTTPException):
        await public_guide("nothing", lang="ru")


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
    assert "zhk-auezov-city" not in [c["slug"] for c in page["complexes"]] and page["notes"] is None
    # The city's page and the sitemap lead to it; a complex of another city or an unknown one is not found.
    city = (await client.get("/api/v1/public/catalog", params={"city": "Алматы"})).json()
    assert "zhk-auezov-city" in [c["slug"] for c in city["complexes"]] and city["complex"] is None
    assert city["notes"]["title"].startswith("Квартира посуточно в Алматы")
    assert (await client.get("/api/v1/public/catalog")).json()["notes"]["title"] == "Как работает Day"
    assert "/almaty/zhk-auezov-city</loc>" in (await client.get("/api/v1/public/preview/sitemap.xml")).text
    assert (await client.get("/api/v1/public/preview/day/ru/almaty/zhk-auezov-city")).status_code == 200
    for wrong in ({"city": "Астана"}, {"complex": "zhk-nothing"}):
        assert (await client.get("/api/v1/public/catalog", params=ask | wrong)).status_code == 404
