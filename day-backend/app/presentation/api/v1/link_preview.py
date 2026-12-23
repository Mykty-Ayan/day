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
from app.application.property.public_stay import GetPublicStayService
from app.config import settings
from app.domain.booking.value_objects import RentalMode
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
    title: str, description: str, image: str | None, url: str, body: str | None = None, data: dict | None = None
) -> str:
    e = html.escape
    tags = [
        f'<meta property="og:title" content="{e(title)}">',
        f'<meta property="og:description" content="{e(description)}">',
        f'<meta property="og:url" content="{e(url)}">',
        '<meta property="og:type" content="website">',
        '<meta property="og:locale" content="ru_RU">',
        f'<meta name="description" content="{e(description)}">',
        f'<link rel="canonical" href="{e(url)}">',
    ]
    if image:
        tags += [
            f'<meta property="og:image" content="{e(image)}">',
            '<meta name="twitter:card" content="summary_large_image">',
        ]
    if data:
        tags.append(f'<script type="application/ld+json">{json_ld(data)}</script>')
    if body is None:
        body = f'<a href="{e(url)}">{e(title)}</a>'
    return (
        '<!doctype html><html lang="ru"><head><meta charset="utf-8">'
        f"<title>{e(title)}</title>{''.join(tags)}</head><body>{body}</body></html>"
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
    if p.rental_mode != RentalMode.HOURLY:
        check_in = settings.DEFAULT_CHECK_IN_HOUR if p.check_in_hour is None else p.check_in_hour
        check_out = settings.DEFAULT_CHECK_OUT_HOUR if p.check_out_hour is None else p.check_out_hour
        lines.append(f"<p>Заезд с {check_in}:00, выезд до {check_out}:00</p>")
    if p.description:
        lines.append(f"<h2>О квартире</h2><p>{e(p.description)}</p>")
    if stay.amenities:
        lines.append(f"<h2>Удобства</h2><p>{e(', '.join(a.name for a in stay.amenities))}</p>")
    if p.house_rules:
        lines.append(f"<h2>Правила дома</h2><p>{e(p.house_rules)}</p>")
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
    return _page(render(title, description, photos[0] if photos else None, url, "".join(lines), data))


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


async def _catalog_page(session: AsyncSession, slug: str | None) -> str:
    """The catalogue as a guest first sees it, of all cities or of one: the cities, the flats on sale
    by the night (the catalogue's own cut, its first MAX_CATALOG_FLATS), each with its company."""
    city = CITY_PAGES.get(slug) if slug else None
    catalog = await public_catalog(city=city, check_in=None, check_out=None, guests=1, promo=None, session=session)
    title = f"Квартиры посуточно — {city}" if city else "Квартиры посуточно"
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
    lines.append(f'<h2>Сдаёте квартиры посуточно?</h2><p>{HOST_TEXT}</p><p><a href="{e(_link("host"))}">'
                 "Подключить квартиры</a></p>")
    # A link without a picture is a grey card in a chat: the first flat of the page stands for them all.
    photo = next((f.photo for f in catalog.flats if f.photo), None)
    return render(title, CITY_DESCRIPTION, preview_image(photo), _link(slug or ""), "".join(lines))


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
    if len(description) > 200:
        description = description[:197].rstrip() + "…"
    url = _link(site.slug)
    e = html.escape
    # Never the WhatsApp number: the page shows a button, a robot would quote the digits.
    lines = [f"<h1>{e(site.title)}</h1>"] + [f"<p>{e(w)}</p>" for w in (site.tagline, site.about) if w]
    if site.flats:
        items = "".join(_flat_item(site.slug, f) for f in site.flats)
        lines.append(f"<h2>Наши квартиры</h2><ul>{items}</ul>")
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
    return _page(render(site.title, description, preview_image(site.cover_url), url, "".join(lines), data))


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
    """The pages a robot may find on its own: the first page, the cities with flats, then the
    catalogue's companies and flats, by the catalogue's rules (its owner's yes, on sale by the
    night, with a city and a price). No lastmod: no date here tells when a page last changed."""
    catalog = SqlCatalogRepository(session)
    flats = await catalog.flats(None, limit=SITEMAP_FLATS)
    cities = [_CITY_SLUGS.get(c.name.casefold()) for c in merge_cities(await catalog.cities())]
    urls = [_link(""), *(_link(slug) for slug in cities if slug)]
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
    cities = merge_cities(await SqlCatalogRepository(session).cities())
    lines = [
        "# Day", "", f"> Квартиры посуточно. {CITY_DESCRIPTION}", "", "## Гостям", "",
        f"- [Квартиры посуточно]({_link('')}): {CATALOG_LEAD}",
        *(f"- [Квартиры посуточно — {c.name}]({_city_link(c.name)}): "
          f"{c.flats} {plural(c.flats, 'квартира', 'квартиры', 'квартир')}" for c in cities),
        "", "Как забронировать: выберите квартиру и даты — цена за все ночи видна сразу. Оплатите залог в Kaspi. "
        "Код двери появится на странице брони после полной оплаты, ближе к заезду.",
        "", "## Хозяевам", "",
        f"- [Сдаёте квартиры посуточно?]({_link('host')}): {HOST_TEXT}",
    ]
    return PlainTextResponse("\n".join(lines) + "\n", headers=_CACHE)
