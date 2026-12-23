"""What WhatsApp, Telegram and Instagram show for a guest link pasted in a chat, and what
a search or AI robot (Google, Yandex, ChatGPT, Perplexity…) reads on a guest page.

These robots run no script, so the app shell shows them nothing. The web server sends
them here (see nginx.conf); a person opening the same link gets the app as before. A
page here tells what the app's page tells, from the same services: never the address,
floor, codes, Wi-Fi, a phone or a name. A personal link's preview tells the dates and
the flats' photo, never the guest's name or phone, and is never indexed.
"""

from __future__ import annotations

import html
import json
from datetime import date, timedelta
from urllib.parse import quote, urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse, PlainTextResponse, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.booking.guest_offers import OfferExpiredError
from app.application.property.catalog import merge_cities
from app.application.property.guest_pages import COMPLEX_PAGES, GUIDES, ComplexPage, flats_by_complex, guide
from app.application.property.public_stay import GetPublicStayService
from app.application.property.search_title import by_the_night, flat_search_title, in_city
from app.config import settings
from app.domain.booking.value_objects import RentalMode
from app.domain.property.value_objects import CheckInMethod
from app.domain.site.entities import CITY_PAGES
from app.infrastructure.database import get_session
from app.infrastructure.repositories.booking import SqlBookingRepository
from app.infrastructure.repositories.property import (
    SqlAmenityRepository,
    SqlDayPriceRepository,
    SqlPricingConfigRepository,
    SqlPropertyPhotoRepository,
    SqlPropertyRepository,
    SqlSeasonalPriceRepository,
)
from app.infrastructure.repositories.settings import SqlCompanySettingsRepository
from app.infrastructure.repositories.site import SqlCatalogRepository, SqlCompanySiteRepository
from app.presentation.api.v1.offers import offers_service
from app.presentation.api.v1.site import public_catalog, public_company
from app.presentation.schemas.public import PublicStayResponse
from app.presentation.schemas.site import PublicStayAnswers

preview_router = APIRouter(prefix="/public/preview", tags=["public"])

_MONTHS = ("января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября",
           "ноября", "декабря")


def preview_image(url: str | None) -> str | None:
    """A photo small enough for a chat preview. Airbnb's CDN resizes on request: its
    originals weigh some 600 KB, past what WhatsApp shows; 720 px wide is about 50 KB."""
    if not url:
        return None
    parts = urlsplit(url)
    if parts.netloc.endswith("muscache.com"):
        return urlunsplit((parts.scheme, parts.netloc, parts.path, "im_w=720", ""))
    return url


def tenge(amount) -> str:
    return f"{int(amount):,}".replace(",", " ") + " ₸"


def plural(n: int, one: str, few: str, many: str) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return one
    return few if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14 else many


def json_ld(data: dict) -> str:
    # The HTML parser ends a script at "</script>" whatever the JSON says, and names and words here
    # are typed by owners: <, > and & go as JSON's own escapes, which read back the same.
    text = json.dumps(data, ensure_ascii=False)
    return text.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")


def render(
    title: str, description: str, image: str | None, url: str, body: str | None = None, data: list[dict] | None = None,
    search: tuple[str, str] | None = None,
) -> str:
    """`title` and `description` are for a link's card in a chat; `search` is the pair a search shows
    instead, with the words a guest looks for («посуточно», the city)."""
    e = html.escape
    page_title, page_description = search or (title, description)
    tags = [
        f'<meta property="og:title" content="{e(title)}">',
        f'<meta property="og:description" content="{e(description)}">',
        f'<meta property="og:url" content="{e(url)}">',
        '<meta property="og:type" content="website">',
        '<meta property="og:locale" content="ru_RU">',
        f'<meta name="description" content="{e(page_description)}">',
        f'<link rel="canonical" href="{e(url)}">',
        # A search shows a site's icon beside its name.
        f'<link rel="icon" type="image/svg+xml" href="{_link("favicon.svg")}">',
    ]
    if image:
        tags += [
            f'<meta property="og:image" content="{e(image)}">',
            '<meta name="twitter:card" content="summary_large_image">',
        ]
    tags += [f'<script type="application/ld+json">{json_ld(d)}</script>' for d in data or []]
    if body is None:
        body = f'<a href="{e(url)}">{e(title)}</a>'
    return (
        '<!doctype html><html lang="ru"><head><meta charset="utf-8">'
        f"<title>{e(page_title)}</title>{''.join(tags)}</head><body>{body}</body></html>"
    )


# A robot caches what it saw; an hour keeps a changed price from lingering for days.
_CACHE = {"Cache-Control": "public, max-age=3600"}


def _page(body: str, status: int = 200, noindex: bool = False) -> HTMLResponse:
    # One address answers a robot with this and a person with the app: a cache must tell them apart.
    headers = {**_CACHE, "Vary": "User-Agent"}
    if noindex:
        headers["X-Robots-Tag"] = "noindex, nofollow"
    return HTMLResponse(body, status_code=status, headers=headers)


def _link(*path: str) -> str:
    return "/".join((settings.PUBLIC_APP_URL.rstrip("/"), *path))


def _facts(rooms: int | None, guests: int | None, area: float | None, night: float | None) -> list[str]:
    """A flat's facts as its page and its card tell them; a price only for a flat let by the night."""
    facts = []
    if rooms:
        facts.append(f"{rooms} {plural(rooms, 'комната', 'комнаты', 'комнат')}")
    if guests:
        facts.append(f"до {guests} {plural(guests, 'гостя', 'гостей', 'гостей')}")
    if area:
        facts.append(f"{area:g} м²")
    if night:
        facts.append(f"{tenge(night)} за ночь")
    return facts


def _flat_item(slug: str, flat, company: str | None = None) -> str:
    """A flat in a list, a link to its page; in the catalogue, the company it is from, a link to its site."""
    e = html.escape
    words = [w for w in (getattr(flat, "city", None), flat.complex_name) if w]
    words += _facts(flat.rooms, flat.max_guests, flat.area_total, flat.night_price)
    item = f'<a href="{e(_link(slug, flat.code))}">{e(flat.name)}</a>'
    if words:
        item += f" — {e(' · '.join(words))}"
    if company:
        item += f' · <a href="{e(_link(slug))}">{e(company)}</a>'
    return f"<li>{item}</li>"


def _breadcrumbs(*steps: tuple[str, str]) -> dict:
    """Where a page stands, for a search to show instead of its address: a flat's is a random code."""
    return {
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": n, "name": name, "item": url}
            for n, (name, url) in enumerate((("Day", _link("")), *steps), start=1)
        ],
    }


def _shortened(text: str, limit: int = 200) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 3].rstrip() + "…"


# The pages' own words (guestCompany.how*, guestBook.holdNote and guest.* of the app's Russian locale;
# tests/test_link_preview.py holds the two together): a robot reads what a guest reads.
HOW_TO_BOOK = (
    ("Выберите квартиру и даты", "Цена за все ночи видна сразу"),
    ("Оплатите залог в Kaspi", "Подержим даты 30 минут и пришлём счёт на залог в Kaspi. "
     "Передумаете — не оплачивайте, бронь снимется сама."),
    ("Заселитесь сами", "За ночи заплатите при заезде. Код двери появится на странице брони после полной "
     "оплаты, ближе к заезду."),
)
_BY_CODE = ("Заселитесь сами: дверь открывается по коду. Он появится на странице брони после полной оплаты, "
            "ближе к заезду.")
CHECK_IN_TEXT = {
    CheckInMethod.LOCKBOX: "Заселитесь сами: ключи возьмёте в ключнице. Код от неё появится на странице брони "
                           "после полной оплаты, ближе к заезду.",
    CheckInMethod.KEYPAD: _BY_CODE,
    CheckInMethod.SMART_LOCK: _BY_CODE,
    CheckInMethod.BUILDING_STAFF: "Персонал здания",
    CheckInMethod.HOST_GREETS: "Встречаем лично",
}
ADDRESS_AFTER = "Точный адрес и путь до двери появятся на странице брони после оплаты залога."
ADDRESS_AFTER_CONFIRM = "Точный адрес и путь до двери появятся на странице брони, когда мы её подтвердим."


def _how_to_book() -> str:
    steps = "".join(f"<li>{title}. {hint}</li>" for title, hint in HOW_TO_BOOK)
    return f"<h2>Как забронировать</h2><ol>{steps}</ol>"


# What guests ask, with the app's words (guestCompany.faq* of the Russian locale).
FAQ = {
    "faqTitle": "Что спрашивают гости",
    "faqPrice": "Сколько стоит ночь?",
    "faqPriceA": "От {{price}} за ночь. Выберите даты — покажем сумму за все ночи.",
    "faqWhere": "Где находятся квартиры?",
    "faqHours": "Во сколько заезд и выезд?",
    "faqHoursA": "Заезд с {{from}}:00, выезд до {{until}}:00.",
    "faqEntry": "Как заселиться?",
    "faqEntryA": "Заселитесь сами, ждать никого не нужно. Код двери появится на странице брони после полной "
                 "оплаты, ближе к заезду.",
    "faqDeposit": "Нужен ли залог?",
    "faqDepositA": "Да, {{price}}. Вернём в течение дня после выезда.",
    "faqDepositFrom": "Да, от {{price}}. Вернём в течение дня после выезда.",
    "faqParking": "Есть ли парковка?",
}


def _questions(a: PublicStayAnswers | None) -> str:
    """The same questions in the same order as GuestQuestions.tsx shows them to a guest."""
    if a is None:
        return ""

    def say(key: str, **values) -> str:
        text = FAQ[key]
        for name, value in values.items():
            text = text.replace("{{" + name + "}}", str(value))
        return text

    asked: list[tuple[str, str]] = []
    if a.price_from:
        asked.append(("faqPrice", say("faqPriceA", price=tenge(a.price_from))))
    if a.cities:
        place = ", ".join(a.cities) + (f": {', '.join(a.complexes)}" if a.complexes else "") + "."
        after = {"deposit": ADDRESS_AFTER, "confirm": ADDRESS_AFTER_CONFIRM}.get(a.address_after or "")
        asked.append(("faqWhere", " ".join(w for w in (place, after) if w)))
    if a.check_in_hour is not None and a.check_out_hour is not None:
        asked.append(("faqHours", say("faqHoursA", **{"from": a.check_in_hour, "until": a.check_out_hour})))
    if a.self_check_in:
        asked.append(("faqEntry", FAQ["faqEntryA"]))
    if a.deposit_from:
        key = "faqDepositA" if a.deposit_same else "faqDepositFrom"
        asked.append(("faqDeposit", say(key, price=tenge(a.deposit_from))))
    if a.parking:
        asked.append(("faqParking", a.parking[0].upper() + a.parking[1:]))
    answers = "".join(f"<h3>{FAQ[key]}</h3><p>{html.escape(text)}</p>" for key, text in asked)
    return f"<h2>{FAQ['faqTitle']}</h2>{answers}" if answers else ""


_NOT_FOUND = render("Day", "Ссылка не найдена или больше не действует.", None, settings.PUBLIC_APP_URL)
CITY_DESCRIPTION = "Свободные квартиры и цена за все ночи. Бронь напрямую, без посредников."


@preview_router.get("/s/{code}", response_class=HTMLResponse, include_in_schema=False)
async def flat_preview(code: str, session: AsyncSession = Depends(get_session)):
    """A flat's page: its name, rooms and guests, its price, its cover photo; for a search robot
    also what the page tells below them, and the flat for rent by the night as JSON-LD. The city
    is the one fact the guest's page does not print: the catalogue's card of the flat shows it."""
    service = GetPublicStayService(
        SqlPropertyRepository(session),
        SqlPropertyPhotoRepository(session),
        SqlAmenityRepository(session),
        SqlPricingConfigRepository(session),
        SqlSeasonalPriceRepository(session),
        SqlDayPriceRepository(session),
        SqlBookingRepository(session),
        SqlCompanySettingsRepository(session),
    )
    today = date.today()
    try:
        stay = await service.execute(code, today, today + timedelta(days=1))
    except ValueError:
        return _page(_NOT_FOUND, 404)
    # The flat's address holds its company's: /<slug>/<code>. No site, no address to show.
    site = await SqlCompanySiteRepository(session).get(stay.property.company_id)
    if site is None:
        return _page(_NOT_FOUND, 404)
    p, pricing = stay.property, stay.pricing
    facts = []
    if p.rooms:
        facts.append(f"{p.rooms}-комн.")
    if p.max_guests:
        facts.append(f"до {p.max_guests} гостей")
    if pricing and stay.by_night and pricing.base_price > 0:
        facts.append(f"{tenge(pricing.base_price)} за ночь")
    title = f"{p.name} · {p.complex_name}" if p.complex_name else p.name
    description = " · ".join(facts) or "Свободные даты и цена — на странице"
    photos = [preview_image(url) for url in stay.photos]
    url = _link(site.slug, code)
    night = float(pricing.base_price) if pricing and stay.by_night else None
    e = html.escape
    # The place as the page tells it before payment: the city and the residential complex, no more.
    where = ", ".join(w for w in (p.city, p.complex_name) if w)
    lines = [f"<h1>{e(p.name)}</h1>"]
    if where:
        lines.append(f"<p>{e(where)}</p>")
    if words := _facts(p.rooms, p.max_guests, p.area_total, night):
        lines.append(f"<p>{e(' · '.join(words))}</p>")
    if night and p.min_nights and p.min_nights > 1:
        lines.append(f"<p>Минимум {p.min_nights} {plural(p.min_nights, 'ночь', 'ночи', 'ночей')}</p>")
    shown = PublicStayResponse.from_stay(stay)
    prices = shown.prices
    if prices.base_guests and prices.extra_guest:
        lines.append(f"<p>До {prices.base_guests} {plural(prices.base_guests, 'гостя', 'гостей', 'гостей')}. "
                     f"За каждого следующего — ещё {tenge(prices.extra_guest)} за ночь</p>")
    if prices.deposit:
        lines.append(f"<p>Залог {tenge(prices.deposit)} — вернём в течение дня после выезда</p>")
    if p.rental_mode != RentalMode.HOURLY:
        check_in = settings.DEFAULT_CHECK_IN_HOUR if p.check_in_hour is None else p.check_in_hour
        check_out = settings.DEFAULT_CHECK_OUT_HOUR if p.check_out_hour is None else p.check_out_hour
        lines.append(f"<p>Заезд с {check_in}:00, выезд до {check_out}:00</p>")
    if p.description:
        lines.append(f"<h2>О квартире</h2><p>{e(p.description)}</p>")
    if stay.amenities:
        lines.append(f"<h2>Удобства</h2><p>{e(', '.join(a.name for a in stay.amenities))}</p>")
    lines.append(f"<h2>Где находится</h2><p>{ADDRESS_AFTER if prices.deposit else ADDRESS_AFTER_CONFIRM}</p>")
    if p.parking:
        lines.append(f"<p>Парковка: {e(p.parking)}</p>")
    if shown.nearby:
        lines.append(_near(shown.nearby))
    if p.check_in_method in CHECK_IN_TEXT:
        lines.append(f"<h2>Заселение</h2><p>{CHECK_IN_TEXT[p.check_in_method]}</p>")
    if p.house_rules:
        rules = "".join(f"<li>{e(rule)}</li>" for rule in p.house_rules.splitlines() if rule.strip())
        lines.append(f"<h2>Правила дома</h2><ul>{rules}</ul>")
    lines.append(f'<p><a href="{e(_link(site.slug))}">{e(site.title)}</a></p>')
    data = {
        "@context": "https://schema.org",
        # schema.org's way for a unit let out (schema.org/docs/hotels.html): the accommodation is a
        # Product too, so it takes an Offer, priced per night (UN/CEFACT "DAY").
        "@type": ["Apartment", "Product"],
        "name": title,
        "url": url,
        "containedInPlace": {"@type": "LodgingBusiness", "name": site.title, "url": _link(site.slug)},
    }
    if p.description:
        data["description"] = p.description
    if photos:
        data["image"] = photos
    if p.rooms:
        data["numberOfRooms"] = p.rooms
    if p.max_guests:
        data["occupancy"] = {"@type": "QuantitativeValue", "maxValue": p.max_guests}
    if stay.amenities:
        data["amenityFeature"] = [
            {"@type": "LocationFeatureSpecification", "name": a.name, "value": True} for a in stay.amenities
        ]
    if p.area_total:
        data["floorSize"] = {"@type": "QuantitativeValue", "value": p.area_total, "unitCode": "MTK"}
    if p.city:
        data["address"] = {"@type": "PostalAddress", "addressLocality": p.city}
    if night:
        price = {"price": f"{night:.0f}", "priceCurrency": "KZT"}
        data["offers"] = {
            "@type": "Offer", "url": url, **price, "businessFunction": "http://purl.org/goodrelations/v1#LeaseOut",
            "priceSpecification": {"@type": "UnitPriceSpecification", **price, "unitCode": "DAY"},
        }
    # A search shows the flat with what it is («Квартира посуточно в Алматы»), its facts and first words.
    told = [w for w in (by_the_night([p]), *_facts(p.rooms, p.max_guests, p.area_total, night)) if w]
    about = ". ".join(w for w in (" · ".join(told), p.description) if w)
    trail = _breadcrumbs((site.title, _link(site.slug)), (p.name, url))
    return _page(render(title, description, photos[0] if photos else None, url, "".join(lines), [data, trail],
                        search=(flat_search_title(p), _shortened(about or description))))


@preview_router.get("/o/{code}", response_class=HTMLResponse, include_in_schema=False)
async def offer_preview(code: str, session: AsyncSession = Depends(get_session)):
    """A personal link: the dates and how many flats, the first flat's photo. Nothing
    of the guest: a forwarded link shows no more than the page does. A personal link is
    never indexed: nginx keeps search robots off this page and says noindex to everyone."""
    try:
        public = await offers_service(session).public(code)
    except OfferExpiredError:
        return _page(render("Day", "Срок этой ссылки истёк.", None, _link("o", code)), 410, noindex=True)
    except ValueError:
        return _page(_NOT_FOUND, 404, noindex=True)
    o = public.offer
    if o.rental_mode == RentalMode.HOURLY and o.starts_at and o.ends_at:
        when = f"{o.starts_at.day} {_MONTHS[o.starts_at.month - 1]}, {o.starts_at:%H:%M}–{o.ends_at:%H:%M}"
    else:
        when = f"{o.check_in.day} {_MONTHS[o.check_in.month - 1]} – {o.check_out.day} {_MONTHS[o.check_out.month - 1]}"
    count = len(public.flats)
    title = "Квартира на ваши даты" if count == 1 else "Квартиры на ваши даты"
    description = f"{when} · гостей: {o.guests} · " + (f"вариантов: {count}" if count else "свободных вариантов нет")
    photo = next((f.photo for f in public.flats if f.photo), None)
    return _page(render(title, description, preview_image(photo), _link("o", code)), noindex=True)


@preview_router.get("/catalog", response_class=HTMLResponse, include_in_schema=False)
async def catalog_preview(session: AsyncSession = Depends(get_session)):
    """Day's first page, the catalogue of all cities."""
    return _page(await _catalog_page(session, None))


CATALOG_LEAD = (
    "Выберите даты — покажем, что свободно и сколько стоит за все ночи. "
    "Бронируете напрямую, без посредников."
)
HOST_TEXT = "Day ведёт брони, цены и уборку. После проверки Day гости находят ваши квартиры здесь и бронируют сами."
_CITY_SLUGS = {name.casefold(): slug for slug, name in CITY_PAGES.items()}


def _city_link(name: str) -> str:
    # As the app links a city (catalogHref in src/lib/cities.ts): its own page, or the catalogue by name.
    slug = _CITY_SLUGS.get(name.casefold())
    return _link(slug) if slug else _link("catalog") + "?city=" + quote(name)


# What Day is, for a guest who has never heard of it (guestCatalog.about* of the app's Russian locale).
ABOUT_DAY = (
    "Что такое Day",
    "Day — каталог квартир посуточно в Казахстане. Квартиры попадают сюда после проверки Day. Цены и свободные "
    "даты берём из рабочего календаря квартиры, поэтому они актуальны. Денег с гостя за бронь Day не берёт.",
)


def _near(places) -> str:
    how = {"car": "на машине", "walk": "пешком"}
    return "<ul>" + "".join(
        f"<li>{html.escape(place.name)} — {place.minutes} мин {how[place.by]}</li>" for place in places
    ) + "</ul>"


async def _catalog_page(session: AsyncSession, slug: str | None, home: ComplexPage | None = None) -> str | None:
    """The catalogue as a guest first sees it, of all cities, of one or of a residential complex there: the
    cities, the flats on sale by the night (the catalogue's own cut, its first MAX_CATALOG_FLATS), each with
    its company. None for a complex with no flats now: an empty page is of no use to a search."""
    city = CITY_PAGES.get(slug) if slug else None
    catalog = await public_catalog(
        city=city, check_in=None, check_out=None, guests=1, promo=None, complex=home.slug if home else None,
        lang="ru", session=session,
    )
    if home and not catalog.flats:
        return None
    title = f"Квартиры посуточно{in_city(city)}" if city else "Квартиры посуточно"
    if home:
        title = f"Квартиры посуточно в {home.name}"
    e = html.escape
    lines = [f"<h1>{e(title)}</h1>", f"<p>{CATALOG_LEAD}</p>"]
    if catalog.cities:
        lines.append("<h2>Города</h2><ul>" + "".join(
            f'<li><a href="{e(_city_link(c.name))}">{e(c.name)}</a> — '
            f"{c.flats} {plural(c.flats, 'квартира', 'квартиры', 'квартир')}</li>"
            for c in catalog.cities
        ) + "</ul>")
    if catalog.flats:
        items = "".join(_flat_item(f.company.slug, f, f.company.title) for f in catalog.flats)
        lines.append(f"<h2>Квартиры</h2><ul>{items}</ul>")
    else:
        lines.append("<p>Квартир пока нет. Загляните позже.</p>")
    if catalog.complexes:
        lines.append("<h2>Жилые комплексы</h2><ul>" + "".join(
            f'<li><a href="{e(_link(c.city, c.slug))}">Квартиры посуточно в {e(c.name)}</a> — '
            f"{c.flats} {plural(c.flats, 'квартира', 'квартиры', 'квартир')}</li>"
            for c in catalog.complexes
        ) + "</ul>")
    if catalog.complex:
        told = "".join(f"<p>{e(text)}</p>" for text in catalog.complex.about)
        lines.append(f"<h2>О комплексе</h2>{told}<h2>Что рядом</h2>{_near(catalog.complex.nearby)}")
    if catalog.flats:
        lines.append(_questions(catalog.answers) + _how_to_book())
    lines.append(_guides())
    if not city:
        lines.append(f"<h2>{ABOUT_DAY[0]}</h2><p>{ABOUT_DAY[1]}</p>")
    lines.append(f'<h2>Сдаёте квартиры посуточно?</h2><p>{HOST_TEXT}</p><p><a href="{e(_link("host"))}">'
                 "Подключить квартиры</a></p>")
    # A link without a picture is a grey card in a chat: the first flat of the page stands for them all.
    photo = next((f.photo for f in catalog.flats if f.photo), None)
    # Each page's own line for a search: how many flats, from what price, in which complexes.
    prices = [f.night_price for f in catalog.flats if f.night_price]
    count = len(catalog.flats) if home else sum(c.flats for c in catalog.cities if city is None or c.name == city)
    found = title
    if count:
        found += f": {count} {plural(count, 'квартира', 'квартиры', 'квартир')}"
    if prices:
        found += f" от {tenge(min(prices))} за ночь"
    promise = "Цена за все ночи сразу. Бронь напрямую, без посредников."
    if home:
        line = f"{found}. {catalog.complex.about[1]}"
        shown = f"{title}, {city}: {count} {plural(count, 'вариант', 'варианта', 'вариантов')}"
        shown += f" от {tenge(min(prices))}" if prices else ""
    else:
        where = ", ".join(dict.fromkeys(f.complex_name for f in catalog.flats if f.complex_name)) if city else ""
        line = ". ".join(w for w in (found, where, promise) if w)
        shown = f"{title} · Day"
    data = _catalog_data(catalog, slug, city, home)
    return render(title, CITY_DESCRIPTION, preview_image(photo), _link(home.path if home else slug or ""),
                  "".join(lines), data, search=(shown, _shortened(line)))


def _catalog_data(catalog, slug: str | None, city: str | None, home: ComplexPage | None) -> list[dict]:
    if not city:
        # The name a search writes over the page's address.
        return [{"@context": "https://schema.org", "@type": "WebSite", "name": "Day",
                 "alternateName": "Day — квартиры посуточно", "url": _link(""), "description": ABOUT_DAY[1]}]
    trail = [(city, _link(slug))]
    if not home:
        return [_breadcrumbs(*trail)]
    return [
        _breadcrumbs(*trail, (home.name, _link(home.path))),
        {
            "@context": "https://schema.org", "@type": "ApartmentComplex", "name": home.name, "url": _link(home.path),
            "description": catalog.complex.about[0],
            "address": {"@type": "PostalAddress", "addressLocality": city, "addressCountry": "KZ"},
            "containsPlace": [
                {"@type": "Apartment", "name": f.name, "url": _link(f.company.slug, f.code)} for f in catalog.flats
            ],
        },
    ]


def _guides(but: str | None = None) -> str:
    """The links to Day's articles, on the catalogue's pages and under an article."""
    items = "".join(
        f'<li><a href="{_link(page.path)}">{html.escape(page.texts["ru"]["title"])}</a></li>'
        for page in GUIDES if page.slug != but
    )
    return f"<h2>Советы гостям</h2><ul>{items}</ul>" if items else ""


# Before the complexes' route, or «guide» would be a city there.
@preview_router.get("/day/ru/guide/{slug}", response_class=HTMLResponse, include_in_schema=False)
async def guide_preview(slug: str):
    """An article for guests, /guide/<slug>, in full: it has no other text than the app's page."""
    page = guide(slug)
    if page is None:
        return _page(_NOT_FOUND, 404)
    e = html.escape
    words = page.texts["ru"]
    lines = [f"<h1>{e(words['title'])}</h1>", f"<p>{e(words['lead'])}</p>"]
    for section in words["sections"]:
        lines.append(f"<h2>{e(section['heading'])}</h2>")
        lines += [f"<p>{e(text)}</p>" for text in section["text"]]
        if section["points"]:
            lines.append("<ul>" + "".join(f"<li>{e(point)}</li>" for point in section["points"]) + "</ul>")
    if page.source:
        lines.append(f'<p>Источник: <a href="{e(page.source["url"])}">{e(page.source["name"])}</a></p>')
    lines.append(f'<p><a href="{e(_link(""))}">Квартиры посуточно</a></p>{_guides(but=slug)}')
    url = _link(page.path)
    day = {"@type": "Organization", "name": "Day", "url": _link("")}
    data = {
        "@context": "https://schema.org", "@type": "Article", "headline": words["title"], "url": url,
        "description": words["description"], "datePublished": page.published, "inLanguage": "ru",
        "author": day, "publisher": day,
    }
    return _page(render(words["title"], words["description"], None, url, "".join(lines),
                        [data, _breadcrumbs((words["title"], url))],
                        search=(f"{words['title']} · Day", words["description"])))


@preview_router.get("/day/ru/{city}/{slug}", response_class=HTMLResponse, include_in_schema=False)
async def complex_preview(city: str, slug: str, session: AsyncSession = Depends(get_session)):
    """The catalogue's page of a residential complex, /<city>/zhk-<name>."""
    home = next((p for p in COMPLEX_PAGES if (p.city, p.slug) == (city, slug)), None)
    page = await _catalog_page(session, city, home) if home else None
    return _page(page) if page else _page(_NOT_FOUND, 404)


@preview_router.get("/c/{slug}", response_class=HTMLResponse, include_in_schema=False)
async def company_preview(slug: str, session: AsyncSession = Depends(get_session)):
    """A company's site: its name, its words or its flats and lowest price, its cover.
    A city's word is the catalogue's page of that city, no company's."""
    if slug.lower() in CITY_PAGES:
        return _page(await _catalog_page(session, slug.lower()))
    try:
        # The company's page as a guest gets it: its flats on sale by the night, its rules for anyone.
        site = await public_company(slug, check_in=None, check_out=None, guests=1, session=session)
    except HTTPException:
        return _page(_NOT_FOUND, 404)
    nightly = [f.night_price for f in site.flats if f.night_price]
    facts = [f"квартир: {len(site.flats)}"] if site.flats else []
    if nightly:
        facts.append(f"от {tenge(min(nightly))} за ночь")
    description = site.about or " · ".join(facts) or "Квартиры посуточно"
    description = _shortened(description)
    url = _link(site.slug)
    e = html.escape
    # Never the WhatsApp number: the page shows a button, a robot would quote the digits.
    lines = [f"<h1>{e(site.title)}</h1>"] + [f"<p>{e(w)}</p>" for w in (site.tagline, site.about) if w]
    if site.flats:
        items = "".join(_flat_item(site.slug, f) for f in site.flats)
        lines.append(f"<h2>Наши квартиры</h2><ul>{items}</ul>{_questions(site.answers)}{_how_to_book()}")
    else:
        lines.append("<p>Сейчас нет свободных квартир.</p>")
    if site.rules:
        lines.append("<h2>Правила для гостей</h2><ul>" + "".join(f"<li>{e(r)}</li>" for r in site.rules) + "</ul>")
    data = {"@context": "https://schema.org", "@type": "LodgingBusiness", "name": site.title, "url": url}
    if site.about:
        data["description"] = site.about
    if site.cover_url:
        data["image"] = preview_image(site.cover_url)
    if site.logo_url:
        data["logo"] = site.logo_url
    if site.flats:
        data["containsPlace"] = [
            {"@type": "Apartment", "name": f.name, "url": _link(site.slug, f.code)} for f in site.flats
        ]
    return _page(render(site.title, description, preview_image(site.cover_url), url, "".join(lines),
                        [data, _breadcrumbs((site.title, url))], search=(site.search_title or site.title, description)))


# Day's page for hosts, in the words of the app's own (hostLanding of the Russian locale).
HOST_PAGE = {
    "searchTitle": "Программа для посуточной аренды: брони, цены, уборка",
    "title": "Брони, цены и уборка ваших объектов — в одном месте",
    "lead": "Day ведёт посуточную и почасовую сдачу. Гости бронируют сами — на вашем сайте и в каталоге Day, "
            "куда мы берём объекты после проверки.",
    "featuresTitle": "Что делает Day",
    "board": "Шахматка и брони",
    "boardText": "Все объекты и свободные даты на одном экране. Новую бронь сразу видит вся команда.",
    "prices": "Цены за ночь и за час",
    "pricesText": "Будни, выходные, сезоны и тарифы 3 ч, 6 ч, ночь. Сумму брони Day считает сам.",
    "cleaning": "Уборка",
    "cleaningText": "Горничная видит свои уборки в Telegram и отмечает, что объект готов.",
    "money": "Деньги",
    "moneyText": "Оплаты, залоги и расходы. Доход по каждому объекту.",
    "site": "Свой сайт и каталог Day",
    "siteText": "У компании и у каждого объекта своя страница. Гость выбирает даты и бронирует сам.",
    "phone": "Day в Telegram",
    "phoneText": "Заезды на сегодня, брони и ссылки гостям — с телефона. Спросите голосом — Day найдёт бронь и "
                 "посчитает сумму.",
    "startTitle": "Как начать",
    "step1": "Зарегистрируйтесь",
    "step1Hint": "Почта, пароль и название компании.",
    "step2": "Добавьте объекты",
    "step2Hint": "Фото, цены, правила заезда.",
    "step3": "Откройте продажи",
    "step3Hint": "Отправьте гостям ссылку на свой сайт или подайте объекты в каталог Day: мы проверим их и "
                 "откроем гостям.",
    "joinTitle": "Начните с одного объекта",
    "joinText": "Остальные добавите, когда освоитесь.",
}


@preview_router.get("/host", response_class=HTMLResponse, include_in_schema=False)
async def host_preview():
    """Day's page for hosts: what Day does and how to start."""
    w = HOST_PAGE
    features = "".join(
        f"<li>{w[k]}. {w[f'{k}Text']}</li>" for k in ("board", "prices", "cleaning", "money", "site", "phone")
    )
    steps = "".join(f"<li>{w[k]}. {w[f'{k}Hint']}</li>" for k in ("step1", "step2", "step3"))
    body = (
        f"<h1>{w['title']}</h1><p>{w['lead']}</p><h2>{w['featuresTitle']}</h2><ul>{features}</ul>"
        f"<h2>{w['startTitle']}</h2><ol>{steps}</ol><h2>{w['joinTitle']}</h2><p>{w['joinText']}</p>"
        f'<p><a href="{_link("")}">Квартиры посуточно</a></p>'
    )
    search = (f"{w['searchTitle']} · Day", w["lead"])
    return _page(render(w["title"], w["lead"], None, _link("host"), body, search=search))


# The robots' files of the guests' address, which nginx asks for here. The cabinet's address forbids
# everything on its own (nginx.conf), and the API's (app/main.py).
@preview_router.get("/robots.txt", response_class=PlainTextResponse, include_in_schema=False)
async def robots_txt():
    # Nothing forbidden, /o/ and /g/ included: a page a robot may not read is a page whose noindex it
    # never sees, and the list would publish where the personal pages are.
    body = f"User-agent: *\nAllow: /\n\nSitemap: {_link('sitemap.xml')}\n"
    return PlainTextResponse(body, headers=_CACHE)


# A sitemap holds 50 000 addresses at most; the way up is a sitemap index of several.
SITEMAP_FLATS = 40_000


@preview_router.get("/sitemap.xml", include_in_schema=False)
async def sitemap_xml(session: AsyncSession = Depends(get_session)):
    """The pages a robot may find on its own: the first page, the cities and complexes with flats, the page for
    hosts, the articles, then the catalogue's companies and flats, by the catalogue's rules (its owner's yes, on
    sale by the night, with a city and a price). No lastmod: no date here tells when a page last changed."""
    catalog = SqlCatalogRepository(session)
    flats = await catalog.flats(None, limit=SITEMAP_FLATS)
    cities = [_CITY_SLUGS.get(c.name.casefold()) for c in merge_cities(await catalog.cities())]
    urls = [_link(""), *(_link(slug) for slug in cities if slug)]
    urls += [_link(page.path) for page, _ in flats_by_complex(await catalog.complexes())]
    urls += [_link("host"), *(_link(page.path) for page in GUIDES)]
    urls += [_link(slug) for slug in dict.fromkeys(site.slug for _, site in flats)]
    urls += [_link(site.slug, flat.public_code) for flat, site in flats]
    body = "".join(f"<url><loc>{html.escape(u)}</loc></url>" for u in urls)
    return Response(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>\n',
        media_type="application/xml",
        headers=_CACHE,
    )


@preview_router.get("/llms.txt", response_class=PlainTextResponse, include_in_schema=False)
async def llms_txt(session: AsyncSession = Depends(get_session)):
    """Day in a few lines for an AI assistant (llmstxt.org): what it is for guests and for hosts,
    in the words the pages use, and where to look."""
    catalog = SqlCatalogRepository(session)
    cities = merge_cities(await catalog.cities())
    complexes = flats_by_complex(await catalog.complexes())
    lines = [
        "# Day", "", f"> {ABOUT_DAY[1]}", "", "## Гостям", "",
        f"- [Квартиры посуточно]({_link('')}): {CATALOG_LEAD}",
        *(f"- [Квартиры посуточно — {c.name}]({_city_link(c.name)}): "
          f"{c.flats} {plural(c.flats, 'квартира', 'квартиры', 'квартир')}" for c in cities),
        *(f"- [Квартиры посуточно в {page.name}, {CITY_PAGES[page.city]}]({_link(page.path)}): "
          f"{n} {plural(n, 'квартира', 'квартиры', 'квартир')}" for page, n in complexes),
        "", "Как забронировать: выберите квартиру и даты — цена за все ночи видна сразу. Оплатите залог в Kaspi. "
        "Код двери появится на странице брони после полной оплаты, ближе к заезду.",
        "", "## Советы гостям", "",
        *(f"- [{page.texts['ru']['title']}]({_link(page.path)}): {page.texts['ru']['description']}" for page in GUIDES),
        "", "## Хозяевам", "",
        f"- [Сдаёте квартиры посуточно?]({_link('host')}): {HOST_TEXT}",
    ]
    return PlainTextResponse("\n".join(lines) + "\n", headers=_CACHE)
