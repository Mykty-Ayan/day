"""What a chat shows for a guest link: Open Graph tags for the robots of WhatsApp,
Telegram and Instagram, which run no script. Never the guest's name or phone."""

import json
import re
import uuid
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest

from app.application.property.page_words import WORDS, say
from app.domain.auth.permissions import Permission
from app.domain.booking.value_objects import RentalMode
from app.domain.property.entities import PricingConfig
from app.presentation.api.v1.link_preview import preview_image, render
from tests.catalog_approval import approve_catalog_of_flat
from tests.test_property_facts import flat  # noqa: F401  (a fixture)


def test_an_airbnb_photo_is_asked_small_enough_for_a_chat():
    big = "https://a0.muscache.com/im/pictures/hosting/x/original/y.jpeg"
    assert preview_image(big) == big + "?im_w=720"
    assert preview_image(big + "?im_w=1200") == big + "?im_w=720"
    own = "https://files.daiynsolutions.com/photos/a.jpg"
    assert preview_image(own) == own
    assert preview_image(None) is None


def test_the_line_to_hosts_says_that_day_checks_first():
    # A host gets into the catalogue after Day's look, not at once; the page's own line (hostText) says the same.
    assert "после проверки" in say("ru", "guestCatalog.hostText").lower()


def test_the_page_escapes_what_the_owner_wrote():
    page = render('Студия "у <моря>"', "до 2 гостей", None, "https://day.example/munar/abc")
    assert '<meta property="og:title" content="Студия &quot;у &lt;моря&gt;&quot;">' in page
    assert "<моря>" not in page and "og:image" not in page


@pytest.mark.integration
async def test_a_flats_link_shows_its_name_price_and_photo(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    await client.patch(f"/api/v1/properties/{prop}", json={"rooms": 2, "max_guests": 4, "complex_name": "Ауэзов Сити"})
    await client.post(f"/api/v1/properties/{prop}/photos",
                      json={"url": "https://a0.muscache.com/im/pictures/x/original/cover.jpeg", "is_cover": True})
    code = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]

    use()  # a robot: no credential at all
    # Before the company names its site the flat has no address: its is /<the site>/<code>.
    assert (await client.get(f"/api/v1/public/preview/s/{code}")).status_code == 404

    slug = f"t-{uuid.uuid4().hex[:8]}"
    use(Permission.SETTINGS_WRITE)
    await client.put("/api/v1/site", json={"slug": slug, "title": "Munar"})
    use()
    page = await client.get(f"/api/v1/public/preview/s/{code}")
    assert page.status_code == 200 and page.headers["content-type"].startswith("text/html")
    for part in ("Т13 · Ауэзов Сити", "2-комн. · до 4 гостей · 20 000 ₸ за ночь",
                 "cover.jpeg?im_w=720", f'/{slug}/{code}"'):
        assert part in page.text, part
    assert "/s/" not in page.text
    assert (await client.get("/api/v1/public/preview/s/nosuchcode")).status_code == 404


@pytest.mark.integration
async def test_a_personal_links_preview_tells_nothing_of_the_guest(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    soon = date.today() + timedelta(days=9)
    use(Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ)
    offer = (await client.post("/api/v1/offers", json={
        "guest_name": "Ерлан Сапаров", "guest_phone": "+77012345672", "check_in": soon.isoformat(),
        "check_out": (soon + timedelta(days=2)).isoformat(), "guests": 2, "property_ids": [str(prop)],
        "external_id": str(uuid.uuid4()),
    })).json()

    use()
    page = await client.get(f"/api/v1/public/preview/o/{offer['code']}")
    assert page.status_code == 200
    assert "Квартира на ваши даты" in page.text and "гостей: 2" in page.text
    for secret in ("Ерлан", "Сапаров", "2345672", offer["external_id"]):
        assert secret not in page.text, secret


@pytest.mark.integration
async def test_a_companys_link_shows_its_name_words_and_cover(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    slug = f"t-{uuid.uuid4().hex[:8]}"
    use(Permission.SETTINGS_WRITE)
    await client.put("/api/v1/site", json={"slug": slug, "title": "Munar", "about": "Квартиры у Ауэзов Сити",
                                           "cover_url": "https://a0.muscache.com/im/pictures/x/original/c.jpeg"})

    use()
    page = await client.get(f"/api/v1/public/preview/c/{slug}")
    assert page.status_code == 200
    for part in ('content="Munar"', "Квартиры у Ауэзов Сити", "c.jpeg?im_w=720", f'/{slug}"'):
        assert part in page.text, part
    assert "/c/" not in page.text
    assert (await client.get("/api/v1/public/preview/c/nosuchsite")).status_code == 404


async def test_a_citys_link_shows_the_catalogue_of_that_city(monkeypatch):
    # A city's word is the catalogue's page, no company's: the catalogue is asked for that city.
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCatalogResponse

    asked = []

    async def catalog(**kwargs):
        asked.append(kwargs["city"])
        return PublicCatalogResponse(today=date.today())

    monkeypatch.setattr(link_preview, "public_catalog", catalog)
    page = await link_preview.company_preview("Almaty", session=None)
    assert page.status_code == 200 and asked == ["Алматы"]
    body = page.body.decode()
    for part in ("<h1>Квартиры посуточно в Алматы</h1>", "<title>Квартиры посуточно в Алматы · Day</title>",
                 "Свободные апартаменты", '/almaty"', "Квартир пока нет"):
        assert part in body, part


async def test_a_links_card_says_apartments_and_a_search_says_flats(monkeypatch):
    """The owner's word in social networks is «апартаменты»; a guest types «квартиры» into a search."""
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCatalogResponse

    async def catalog(**kwargs):
        return PublicCatalogResponse(today=date.today())

    def card(page):
        body = page.body.decode()
        return re.findall(r'<meta property="og:(?:title|description)" content="([^"]*)">', body), body

    monkeypatch.setattr(link_preview, "public_catalog", catalog)
    told = "Свободные апартаменты и цена за все ночи. Бронь напрямую, без посредников."
    for page, title, search in (
        (await link_preview.catalog_preview(session=None), "Апартаменты посуточно", "Квартиры посуточно"),
        (await link_preview.city_preview("ru", "almaty", session=None),
         "Апартаменты посуточно в Алматы", "Квартиры посуточно в Алматы"),
    ):
        words, body = card(page)
        assert words == [title, told]
        assert f"<title>{search} · Day</title>" in body and f"<h1>{search}</h1>" in body
    monkeypatch.setattr(link_preview, "public_catalog", _complex_catalog([]))
    words, _ = card(await link_preview.complex_preview("almaty", "zhk-auezov-city", "ru", session=None))
    assert words == ["Апартаменты посуточно в Auezov City", told]
    for slug in ("bez-moshennikov", "zaselitsya-nochyu"):
        words, body = card(await link_preview.guide_preview(slug, "ru"))
        assert "апартаменты" in words[0] and "вартир" not in "".join(words)
        assert "вартир" in body.split("<title>")[1].split("</title>")[0]
    # The other languages keep the words of the page.
    words, _ = card(await link_preview.day_preview("en", session=None))
    assert words[0] == "Flats by the night"


async def test_the_catalogues_link_carries_a_photo_of_its_first_flat_with_one(monkeypatch):
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCatalogResponse

    def tile(code, photo, price):
        return {"code": code, "name": code, "photo": photo, "city": "Алматы", "complex_name": "Ауэзов Сити",
                "night_price": price, "company": {"slug": "munar", "title": "Munar"}}

    async def catalog(**kwargs):
        return PublicCatalogResponse(today=date.today(), cities=[{"name": "Алматы", "flats": 2}], flats=[
            tile("first", None, 20000), tile("second", "https://a0.muscache.com/im/pictures/2.jpeg", 18000),
        ])

    monkeypatch.setattr(link_preview, "public_catalog", catalog)
    first = (await link_preview.catalog_preview(session=None)).body.decode()
    assert '<meta property="og:image" content="https://a0.muscache.com/im/pictures/2.jpeg?im_w=720">' in first
    # The city's page says for a search how many, from what price and where; the first page is not its twin.
    city = (await link_preview.company_preview("almaty", session=None)).body.decode()
    assert ('<meta name="description" content="Квартиры посуточно в Алматы: 2 квартиры от 18 000 ₸ за ночь. '
            'Ауэзов Сити. Цена за все ночи сразу. Бронь напрямую, без посредников.">') in city
    assert "Ауэзов Сити. Цена" not in first
    assert "<h2>Как забронировать</h2>" in first and "Подержим даты 30 минут" in first
    # A search finds a photo in the page's text alone, by its words.
    for page in (first, city):
        assert ('<img src="https://a0.muscache.com/im/pictures/2.jpeg?im_w=720" alt="second, Алматы, Ауэзов Сити">'
                '<a href="https://day.test/munar/second">second</a>') in page
        assert page.count("<img ") == 1
    assert [step["name"] for step in _ld(city)["itemListElement"]] == ["Day", "Алматы"]


def _complex_catalog(asked: list, flats: int = 2):
    """The catalogue's answer to a complex's page: its flats and, as the endpoint does, what Day tells of it."""
    from app.application.property.guest_pages import COMPLEX_PAGES
    from app.presentation.schemas.site import PublicCatalogResponse, PublicComplexPage

    page = COMPLEX_PAGES[0]

    async def catalog(**kwargs):
        asked.append((kwargs["city"], kwargs["complex"]))
        lang = kwargs["lang"]
        return PublicCatalogResponse(
            today=date.today(), cities=[{"name": "Алматы", "flats": 9}],
            flats=[{"code": f"c{n}", "name": f"Студия {n}", "city": "Алматы", "complex_name": "Auezov City",
                    "night_price": 20000 - n * 1000, "company": {"slug": "munar", "title": "Munar"}}
                   for n in range(flats)],
            complex=PublicComplexPage(name=page.name, about=page.about[lang], nearby=page.places(lang)),
        )

    return catalog


async def test_a_complexs_page_tells_where_it_is_and_what_is_let_there(monkeypatch):
    from app.presentation.api.v1 import link_preview

    asked = []
    monkeypatch.setattr(link_preview, "public_catalog", _complex_catalog(asked))
    page = (await link_preview.complex_preview("almaty", "zhk-auezov-city", "ru", session=None)).body.decode()
    assert asked == [("Алматы", "zhk-auezov-city")]
    for part in ("<title>Квартиры посуточно в Auezov City, Алматы: 2 варианта от 19 000 ₸</title>",
                 "<h1>Квартиры посуточно в Auezov City</h1>", "<h2>О комплексе</h2><p>Auezov City — жилой комплекс",
                 "<h2>Что рядом</h2>", "<li>Вокзал Алматы-2 — 10 мин на машине</li>",
                 '<link rel="canonical" href="https://day.test/almaty/zhk-auezov-city">',
                 '<a href="https://day.test/munar/c0">Студия 0</a>'):
        assert part in page, part
    trail, place = (json.loads(part.split("</script>")[0])
                    for part in page.split('<script type="application/ld+json">')[1:3])
    assert [step["name"] for step in trail["itemListElement"]] == ["Day", "Алматы", "Auezov City"]
    assert place["@type"] == "ApartmentComplex" and len(place["containsPlace"]) == 2


async def test_a_complex_with_no_flats_now_or_unknown_has_no_page(monkeypatch):
    from app.presentation.api.v1 import link_preview

    monkeypatch.setattr(link_preview, "public_catalog", _complex_catalog([], flats=0))
    for city, slug in (("almaty", "zhk-auezov-city"), ("astana", "zhk-auezov-city"), ("almaty", "zhk-nothing")):
        assert (await link_preview.complex_preview(city, slug, "ru", session=None)).status_code == 404


async def test_the_first_page_says_what_day_is_and_leads_to_the_complexes(monkeypatch):
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCatalogResponse

    async def catalog(**kwargs):
        return PublicCatalogResponse(today=date.today(), complexes=[
            {"city": "almaty", "slug": "zhk-auezov-city", "name": "Auezov City", "flats": 5},
        ])

    monkeypatch.setattr(link_preview, "public_catalog", catalog)
    first = (await link_preview.catalog_preview(session=None)).body.decode()
    link = '<a href="https://day.test/almaty/zhk-auezov-city">Квартиры посуточно в Auezov City</a> — 5 квартир'
    assert "<h2>Что такое Day</h2>" in first and link in first
    data = _ld(first)
    assert data["@type"] == "WebSite" and data["alternateName"] == "Day — квартиры посуточно"
    assert data["publisher"]["parentOrganization"]["name"] == "Daiyn Solutions"
    city = (await link_preview.company_preview("almaty", session=None)).body.decode()
    assert "Что такое Day" not in city and link in city


def _words_of(page: str) -> set[tuple[str, ...]]:
    """The page's runs of five words."""
    words = re.sub(r"<[^>]+>", " ", page.split("</head>")[1]).split()
    return {tuple(words[i:i + 5]) for i in range(len(words) - 4)}


async def test_the_first_page_and_the_citys_are_not_one_page_to_a_search(monkeypatch):
    # 26 Dec 2026: Google read both, 2 % of the city's text was its own, and it kept neither.
    from app.application.property.page_notes import page_notes
    from app.domain.property.entities import Property
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCatalogResponse, PublicStayAnswers

    async def catalog(**kwargs):
        rooms = [(Property(name="x", rooms=n), 18000.0 + 2000 * n, None) for n in (1, 2)]
        return PublicCatalogResponse(
            today=date.today(), cities=[{"name": "Алматы", "flats": 5}],
            flats=[{"code": f"c{n}", "name": f"Студия {n}", "city": "Алматы", "complex_name": "Auezov City",
                    "night_price": 20000, "company": {"slug": "munar", "title": "Munar"}} for n in range(5)],
            complexes=[{"city": "almaty", "slug": "zhk-auezov-city", "name": "Auezov City", "flats": 5}],
            notes=page_notes(kwargs["city"], kwargs["lang"], rooms),
            answers=PublicStayAnswers(price_from=20000, cities=["Алматы"], check_in_hour=14, check_out_hour=12,
                                      self_check_in=True, deposit_from=10000, deposit_same=True),
        )

    monkeypatch.setattr(link_preview, "public_catalog", catalog)
    for lang in ("ru", "kk", "en"):
        first = (await link_preview.day_preview(lang, session=None)).body.decode()
        city = (await link_preview.city_preview(lang, "almaty", session=None)).body.decode()
        a, b = _words_of(first), _words_of(city)
        assert len(a & b) / min(len(a), len(b)) < 0.5, lang
    assert 'href="https://daiynsolutions.com/">daiynsolutions.com</a>' in first and "daiynsolutions.com/\">" not in city


_LOCALES = Path(__file__).parents[2] / "day-frontend/src/locales"
PAGE_WORDS = json.loads((_LOCALES / "ru/translation.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize(("lang", "folder"), [("ru", "ru"), ("kk", "kz"), ("en", "en")])
def test_a_robot_reads_the_words_of_the_page_a_guest_sees(lang, folder):
    # app/content/page_words.json is a cut of the app's locale files: a word changed there is changed here too.
    app = json.loads((_LOCALES / folder / "translation.json").read_text(encoding="utf-8"))
    words = {key: app[key.split(".")[0]].get(key.split(".")[1], "").replace("\u00a0", " ") for key in WORDS[lang]}
    assert WORDS[lang] == words


def test_every_language_has_every_word_of_a_robots_page():
    from app.application.property.page_words import _ROBOTS

    def bases(words):
        return {key.rsplit("_", 1)[0] if key.endswith(("_one", "_few", "_many", "_other")) else key for key in words}

    assert bases(WORDS["ru"]) == bases(WORDS["kk"]) == bases(WORDS["en"])
    assert bases(_ROBOTS["ru"]) == bases(_ROBOTS["kk"]) == bases(_ROBOTS["en"])
    assert [say("ru", "flat", count=n) for n in (1, 3, 11, 25)] == [
        "1 квартира", "3 квартиры", "11 квартир", "25 квартир"]
    assert [say("en", "flat", count=n) for n in (1, 2)] == ["1 flat", "2 flats"]
    assert say("kk", "flat", count=2) == "2 пәтер"


def test_a_robot_reads_how_to_get_in_and_the_hosts_page_in_the_apps_words():
    from app.presentation.api.v1 import link_preview as robots

    guest = PAGE_WORDS["guest"]
    ways = {way.value: text for way, text in robots.CHECK_IN_TEXT.items()}
    assert ways == {
        "lockbox": guest["checkInLockbox"], "keypad": guest["checkInCode"], "smart_lock": guest["checkInCode"],
        **{way: PAGE_WORDS["properties"]["checkInMethod"][way] for way in ("building_staff", "host_greets")},
    }
    host = {k: text.replace("\u00a0", " ") for k, text in PAGE_WORDS["hostLanding"].items()}
    assert robots.HOST_PAGE == {k: host[k] for k in robots.HOST_PAGE}


async def test_a_page_in_another_language_names_its_twins_and_keeps_to_its_language(monkeypatch):
    from app.presentation.api.v1 import link_preview

    monkeypatch.setattr(link_preview, "public_catalog", _complex_catalog([]))
    page = (await link_preview.complex_preview("almaty", "zhk-auezov-city", "en", session=None)).body.decode()
    base = "https://day.test"
    for part in ('<html lang="en">', '<meta property="og:locale" content="en_US">',
                 "<title>Short-term rental apartments in Auezov City, Almaty: 2 options from 19 000 ₸</title>",
                 "<h1>Flats by the night in Auezov City</h1>", "Almaty · Auezov City · 20 000 ₸ per night",
                 "Almaty-2 railway station — 10 min by car", f'<a href="{base}/en/almaty">Almaty</a> — 9 flats',
                 f'<link rel="canonical" href="{base}/en/almaty/zhk-auezov-city">',
                 f'<link rel="alternate" hreflang="kk" href="{base}/kk/almaty/zhk-auezov-city">',
                 f'<link rel="alternate" hreflang="ru" href="{base}/almaty/zhk-auezov-city">',
                 f'<link rel="alternate" hreflang="x-default" href="{base}/almaty/zhk-auezov-city">',
                 # A flat's page is in the host's language alone.
                 f'<a href="{base}/munar/c0">'):
        assert part in page, part
    assert "Квартиры" not in page and "Что рядом" not in page
    kazakh = (await link_preview.complex_preview("almaty", "zhk-auezov-city", "kk", session=None)).body.decode()
    assert "<title>Auezov City, Алматы — тәуліктік пәтер жалдау: 2 нұсқа, 19 000 ₸ бастап</title>" in kazakh
    russian = (await link_preview.complex_preview("almaty", "zhk-auezov-city", "ru", session=None)).body.decode()
    # The twins name each other, or a search believes neither.
    for twin in ("ru", "kk", "en", "x-default"):
        line = next(part for part in page.split("<link ") if f'hreflang="{twin}" href' in part)
        assert line.split(">")[0] in russian, twin


async def test_the_first_page_and_a_citys_have_an_address_in_each_language(monkeypatch):
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCatalogResponse

    async def catalog(**kwargs):
        return PublicCatalogResponse(today=date.today(), cities=[{"name": "Караганда", "flats": 1}])

    monkeypatch.setattr(link_preview, "public_catalog", catalog)
    first = (await link_preview.day_preview("kk", session=None)).body.decode()
    assert '<link rel="canonical" href="https://day.test/kk">' in first and "<h2>Day деген не</h2>" in first
    assert '<a href="https://day.test/kk/karaganda">Қарағанды</a> — 1 пәтер' in first
    city = (await link_preview.city_preview("en", "karaganda", session=None)).body.decode()
    assert "<title>Short-term rental apartments in Karaganda · Day</title>" in city
    assert [step["name"] for step in _ld(city)["itemListElement"]] == ["Day", "Karaganda"]
    assert (await link_preview.city_preview("en", "munar", session=None)).status_code == 404


async def test_the_page_for_hosts_has_its_text_for_a_robot():
    from app.presentation.api.v1.link_preview import host_preview

    body = (await host_preview()).body.decode()
    for part in ("<title>Программа для посуточной аренды", "<h1>Брони, цены и уборка", "Что делает Day",
                 "Зарегистрируйтесь", '<link rel="canonical" href="https://day.test/host">'):
        assert part in body, part


def test_a_search_title_says_what_is_let_and_where():
    from app.application.property.search_title import search_title
    from app.domain.property.entities import Property
    from app.domain.property.value_objects import PropertyType

    def flat_in(city, kind=PropertyType.APARTMENT, **more):
        return Property(name="x", type=kind, city=city, **more)

    assert search_title("Студия", [flat_in("Алматы")]) == "Студия · Квартира посуточно в Алматы"
    assert search_title("Munar", [flat_in("Астана"), flat_in(" астана ")]) == "Munar · Квартиры посуточно в Астане"
    # Homes of several kinds, several cities, a city whose cases Day does not know.
    assert search_title("Сад", [flat_in("Талгар", PropertyType.HOUSE), flat_in("Талгар", PropertyType.ROOM)]) == (
        "Сад · Жильё посуточно, Талгар"
    )
    assert search_title("Сад", [flat_in("Алматы"), flat_in("Астана")]) == "Сад · Квартиры посуточно"
    assert search_title("Дом", [flat_in(None, PropertyType.HOUSE)]) == "Дом · Дом посуточно"
    # By the hour alone: nothing here is by the night; no flats: the name.
    assert search_title("Час", [flat_in("Алматы", rental_mode=RentalMode.HOURLY)]) == "Час"
    assert search_title("Munar", []) == "Munar"


def test_no_company_takes_a_citys_word():
    from app.domain.site.entities import CITY_PAGES, RESERVED_SLUGS, SLUG

    assert set(CITY_PAGES) <= RESERVED_SLUGS
    assert all(SLUG.match(slug) for slug in CITY_PAGES)


# ---------- Pages for search and AI robots ----------

@pytest.fixture(autouse=True)
def guests_address(monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "PUBLIC_APP_URL", "https://day.test/")


SECRETS = ("Тимирязева", "кв. 41", "подъезд 3", "Munar-5G", "pass1234", "7012345678", "0987")


def _stay(**prop):
    from app.application.property.public_stay import PublicStay
    from app.domain.property.entities import Amenity, Property
    from app.domain.property.value_objects import PropertyStatus

    home = Property(
        name="Студия у парка", public_code="knz82cx", status=PropertyStatus.ACTIVE, city="Алматы",
        complex_name="Ауэзов Сити", rooms=2, max_guests=4, area_total=45, description="Светлая, окна во двор.",
        address_full="ул. Тимирязева, 42", apartment_number="кв. 41", entrance="подъезд 3", floor=9,
        wifi_name="Munar-5G", wifi_password="pass1234", check_in_instructions="Код 0987 на двери", **prop,
    )
    return PublicStay(
        property=home, photos=["https://a0.muscache.com/im/pictures/x/original/a.jpeg"],
        amenities=[Amenity(name="Wi-Fi")], pricing=PricingConfig(base_price=Decimal("20000")), nights=[],
        by_night=home.rental_mode == RentalMode.DAILY,
    )


async def _flat_page(monkeypatch, stay, title="Munar"):
    from app.domain.site.entities import CompanySite
    from app.presentation.api.v1 import link_preview

    class Service:
        def __init__(self, *repos):
            pass

        async def execute(self, code, date_from, date_to):
            return stay

    class Sites:
        def __init__(self, session):
            pass

        async def get(self, company_id):
            return CompanySite(company_id=company_id, slug="munar", title=title, whatsapp="77012345678")

    monkeypatch.setattr(link_preview, "GetPublicStayService", Service)
    monkeypatch.setattr(link_preview, "SqlCompanySiteRepository", Sites)
    page = await link_preview.flat_preview("knz82cx", session=None)
    assert page.status_code == 200
    return page.body.decode()


def _ld(page: str) -> dict:
    start = page.index('<script type="application/ld+json">') + len('<script type="application/ld+json">')
    return json.loads(page[start:page.index("</script>", start)])


async def test_a_flats_page_tells_a_robot_what_the_guest_sees_and_offers_its_night(monkeypatch):
    page = await _flat_page(monkeypatch, _stay())
    for part in ("<h1>Студия у парка</h1>", "<p>Алматы, Ауэзов Сити</p>",
                 "2 комнаты · до 4 гостей · 45 м² · 20 000 ₸ за ночь", "Заезд с 14:00, выезд до 12:00",
                 "<h2>О квартире</h2><p>Светлая, окна во двор.</p>", "<h2>Удобства</h2><p>Wi-Fi</p>",
                 '<link rel="canonical" href="https://day.test/munar/knz82cx">',
                 '<a href="https://day.test/munar">Munar</a>'):
        assert part in page, part
    for secret in SECRETS:
        assert secret not in page, secret
    assert "этаж" not in page
    data = _ld(page)
    assert data["@type"] == ["Apartment", "Product"]
    assert data["offers"]["priceSpecification"] == {
        "@type": "UnitPriceSpecification", "price": "20000", "priceCurrency": "KZT", "unitCode": "DAY",
    }
    assert data["image"] == ["https://a0.muscache.com/im/pictures/x/original/a.jpeg?im_w=720"]
    assert data["containedInPlace"]["url"] == "https://day.test/munar"


async def test_a_flats_page_shows_a_robot_its_photos(monkeypatch):
    page = await _flat_page(monkeypatch, _stay())
    assert ('<img src="https://a0.muscache.com/im/pictures/x/original/a.jpeg?im_w=720" '
            'alt="Студия у парка, Алматы, Ауэзов Сити, фото 1">') in page
    assert '<meta name="robots" content="max-image-preview:large">' in page


async def test_a_flats_page_answers_what_a_guest_asks_before_booking(monkeypatch):
    from app.domain.property.value_objects import CheckInMethod

    stay = _stay(
        parking="во дворе, 1 200 ₸ в сутки", check_in_method=CheckInMethod.KEYPAD,
        house_rules="Без вечеринок\nТишина <b>",
        # A place kept without its way is on foot, as on the guest's page.
        nearby=[{"name": "Парк", "minutes": 4}, {"name": "Вокзал", "minutes": 10, "by": "car"}],
    )
    stay.pricing = PricingConfig(base_price=Decimal("20000"), default_deposit=Decimal("10000"), base_guests=2,
                                 extra_adult_price=Decimal("2500"))
    page = await _flat_page(monkeypatch, stay)
    for part in ("<title>Студия у парка · Квартира посуточно в Алматы, Ауэзов Сити</title>",
                 '<meta name="description" content="Квартира посуточно в Алматы · 2 комнаты · до 4 гостей · 45 м² · '
                 '20 000 ₸ за ночь. Светлая, окна во двор.">',
                 # A chat's card keeps its short words.
                 '<meta property="og:title" content="Студия у парка · Ауэзов Сити">',
                 "До 2 гостей. За каждого следующего — ещё 2 500 ₸ за ночь",
                 "Залог 10 000 ₸ — вернём в течение дня после выезда", "Парковка: во дворе, 1 200 ₸ в сутки",
                 "<li>Парк — 4 мин пешком</li><li>Вокзал — 10 мин на машине</li>", "дверь открывается по коду",
                 "появятся на странице брони после оплаты залога", "<li>Без вечеринок</li><li>Тишина &lt;b&gt;</li>"):
        assert part in page, part
    for secret in SECRETS:
        assert secret not in page, secret
    trail = json.loads(page.split('<script type="application/ld+json">')[2].split("</script>")[0])
    assert [step["name"] for step in trail["itemListElement"]] == ["Day", "Munar", "Студия у парка"]


async def test_a_flat_let_by_the_hour_alone_has_no_price_on_its_page(monkeypatch):
    page = await _flat_page(monkeypatch, _stay(rental_mode=RentalMode.HOURLY))
    assert "₸" not in page and "offers" not in _ld(page) and "Заезд" not in page


async def test_a_name_that_closes_the_script_stays_text(monkeypatch):
    evil = "Munar</script><script>alert(1)</script> & Co"
    page = await _flat_page(monkeypatch, _stay(), title=evil)
    # Two scripts, each closed once: the name stays inside their JSON, and is text in the body.
    assert page.count("</script>") == 2 and "<script>alert" not in page
    assert "Munar&lt;/script&gt;" in page
    assert _ld(page)["containedInPlace"]["name"] == evil


async def test_a_companys_page_lists_its_flats_and_never_its_number(monkeypatch):
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCompanyFlat, PublicCompanyResponse

    async def company(slug, **kwargs):
        return PublicCompanyResponse(
            slug="munar", title="Munar", about="Квартиры у парка", whatsapp="77012345678", rules=["Без животных"],
            flats=[PublicCompanyFlat(code="knz82cx", name="Студия", rooms=1, night_price=18000)],
        )

    monkeypatch.setattr(link_preview, "public_company", company)
    page = (await link_preview.company_preview("munar", session=None)).body.decode()
    for part in ("<h1>Munar</h1>", "<h2>Наши квартиры</h2>", '<a href="https://day.test/munar/knz82cx">Студия</a>'
                 " — 1 комната · 18 000 ₸ за ночь", "<li>Без животных</li>"):
        assert part in page, part
    assert "7012345678" not in page
    data = _ld(page)
    assert data["@type"] == "LodgingBusiness"
    assert data["containsPlace"] == [{"@type": "Apartment", "name": "Студия", "url": "https://day.test/munar/knz82cx"}]


async def test_a_company_with_no_flats_says_so(monkeypatch):
    from app.presentation.api.v1 import link_preview
    from app.presentation.schemas.site import PublicCompanyResponse

    async def company(slug, **kwargs):
        return PublicCompanyResponse(slug="munar", title="Munar")

    monkeypatch.setattr(link_preview, "public_company", company)
    page = (await link_preview.company_preview("munar", session=None)).body.decode()
    assert "Сейчас нет свободных квартир." in page and "containsPlace" not in page


def test_json_ld_escapes_what_ends_a_script():
    from app.presentation.api.v1.link_preview import json_ld

    text = json_ld({"name": "</script> & <b>"})
    assert "<" not in text and ">" not in text and "&" not in text
    assert json.loads(text) == {"name": "</script> & <b>"}


async def test_the_guests_robots_txt_forbids_nothing_and_names_the_sitemap():
    from app.presentation.api.v1.link_preview import robots_txt

    body = (await robots_txt()).body.decode()
    assert "Disallow" not in body and "Sitemap: https://day.test/sitemap.xml" in body


async def test_the_apis_own_address_forbids_everything():
    from httpx import ASGITransport, AsyncClient

    from app.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        answer = await client.get("/robots.txt")
    assert answer.status_code == 200 and answer.text == "User-agent: *\nDisallow: /\n"


@pytest.mark.integration
async def test_robots_find_only_what_the_catalogue_lists_and_never_an_address_or_a_phone(flat):  # noqa: F811
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.models.property import PricingConfigModel, PropertyModel
    from app.infrastructure.models.site import CompanySiteModel
    from tests.test_property_tag_filter import _seed

    client, prop, use = flat
    city = f"Город {uuid.uuid4().hex[:6]}"
    # Another company with no yes to the catalogue, and one with a yes whose only flat is archived.
    unpublished, published = uuid.uuid4(), uuid.uuid4()
    their_flat, archived = uuid.uuid4(), uuid.uuid4()
    unpublished_slug, published_slug = f"u-{unpublished.hex[:8]}", f"p-{published.hex[:8]}"
    their_code, archived_code = f"u{their_flat.hex[:9]}", f"a{archived.hex[:9]}"
    await _seed(
        CompanyModel(id=unpublished, name=f"Robots other {unpublished.hex[:6]}"),
        CompanyModel(id=published, name=f"Robots archived {published.hex[:6]}"),
        CompanySiteModel(company_id=unpublished, slug=unpublished_slug, title="Скрытая", in_catalog=False),
        CompanySiteModel(company_id=published, slug=published_slug, title="Архив", in_catalog=True,
                       catalog_review="approved"),
        PropertyModel(id=their_flat, company_id=unpublished, name="Чужая студия", internal_name="x1", type="apartment",
                      status="active", rental_mode="daily", city=city, public_code=their_code),
        PropertyModel(id=archived, company_id=published, name="Старая студия", internal_name="x2", type="apartment",
                      status="archived", rental_mode="daily", city=city, public_code=archived_code),
        PricingConfigModel(property_id=their_flat, base_price=Decimal("15000")),
        PricingConfigModel(property_id=archived, base_price=Decimal("15000")),
    )
    slug = f"k-{uuid.uuid4().hex[:8]}"
    use(Permission.SETTINGS_WRITE, Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    code = (await client.get(f"/api/v1/properties/{prop}")).json()["public_code"]
    patched = await client.patch(f"/api/v1/properties/{prop}", json={
        "city": city, "complex_name": "Ауэзов Сити", "address_full": "ул. Тимирязева, 42", "apartment_number": "41",
        "entrance": "3", "floor": 9, "wifi_password": "pass1234", "house_rules": "Без вечеринок",
    })
    assert patched.status_code == 200, patched.text
    site = await client.put("/api/v1/site", json={"slug": slug, "title": "Munar</script><b>", "in_catalog": True,
                                           "whatsapp": "77012345678"})
    assert site.status_code == 200, site.text
    await approve_catalog_of_flat(prop)

    use()  # a robot
    catalogue = (await client.get("/api/v1/public/preview/catalog")).text
    sitemap = (await client.get("/api/v1/public/preview/sitemap.xml")).text
    assert f"/{slug}/{code}</loc>" in sitemap and f"/{slug}</loc>" in sitemap
    for hidden in (unpublished_slug, their_code, published_slug, archived_code, "Чужая студия", "Старая студия"):
        assert hidden not in catalogue, hidden
        assert hidden not in sitemap, hidden

    company = await client.get(f"/api/v1/public/preview/c/{slug}")
    flat_page = await client.get(f"/api/v1/public/preview/s/{code}")
    assert company.status_code == flat_page.status_code == 200
    assert "Ауэзов Сити" in flat_page.text and "Без вечеринок" in flat_page.text
    for page in (catalogue, sitemap, company.text, flat_page.text):
        for secret in ("Тимирязева", "pass1234", "7012345678", "<b>"):
            assert secret not in page, secret
    for page in (company.text, flat_page.text):
        assert page.count("</script>") == 2
    # The unpublished company's site stays a page for those who hold its link, the archived flat is gone.
    assert (await client.get(f"/api/v1/public/preview/s/{archived_code}")).status_code == 404


@pytest.mark.integration
async def test_a_personal_links_preview_says_noindex(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    use()
    page = await client.get("/api/v1/public/preview/o/nosuchlink")
    assert page.status_code == 404 and page.headers["x-robots-tag"] == "noindex, nofollow"
