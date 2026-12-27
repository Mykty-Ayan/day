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
from app.application.property.guest_pages import (
    COMPLEX_PAGES,
    GUIDES,
    ComplexPage,
    PageLanguage,
    flats_by_complex,
    guide,
)
from app.application.property.page_words import say, tenge
from app.application.property.public_stay import GetPublicStayService
from app.application.property.search_title import by_the_night, flat_search_title
from app.config import settings
from app.domain.booking.value_objects import RentalMode
from app.domain.property.value_objects import CheckInMethod
from app.domain.site.entities import CITY_IN, CITY_KK, CITY_PAGES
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
from app.presentation.schemas.site import PublicPageNotes, PublicStayAnswers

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


def plural(n: int, one: str, few: str, many: str) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return one
    return few if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14 else many


def json_ld(data: dict) -> str:
    # The HTML parser ends a script at "</script>" whatever the JSON says, and names and words here
    # are typed by owners: <, > and & go as JSON's own escapes, which read back the same.
    text = json.dumps(data, ensure_ascii=False)
    return text.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")


_LOCALES = {"ru": "ru_RU", "kk": "kk_KZ", "en": "en_US"}


def render(
    title: str, description: str, image: str | None, url: str, body: str | None = None, data: list[dict] | None = None,
    search: tuple[str, str] | None = None, lang: PageLanguage = "ru", twins: dict[str, str] | None = None,
) -> str:
    """`title` and `description` are for a link's card in a chat; `search` is the pair a search shows
    instead, with the words a guest looks for («посуточно», the city). `twins`: the same page in each
    language it is written in, by the language, this one among them."""
    e = html.escape
    page_title, page_description = search or (title, description)
    tags = [
        f'<meta property="og:title" content="{e(title)}">',
        f'<meta property="og:description" content="{e(description)}">',
        f'<meta property="og:url" content="{e(url)}">',
        '<meta property="og:type" content="website">',
        f'<meta property="og:locale" content="{_LOCALES[lang]}">',
        f'<meta name="description" content="{e(page_description)}">',
        # A search may show the page's photo in full width, not as a stamp.
        '<meta name="robots" content="max-image-preview:large">',
        f'<link rel="canonical" href="{e(url)}">',
        # A search shows a site's icon beside its name.
        f'<link rel="icon" type="image/svg+xml" href="{_link("favicon.svg")}">',
    ]
    if twins:
        # A search shows a guest the page in their language, and the Russian one for any other.
        tags += [f'<link rel="alternate" hreflang="{code}" href="{e(link)}">' for code, link in twins.items()]
        tags.append(f'<link rel="alternate" hreflang="x-default" href="{e(twins["ru"])}">')
    if image:
        tags += [
            f'<meta property="og:image" content="{e(image)}">',
            '<meta name="twitter:card" content="summary_large_image">',
        ]
    tags += [f'<script type="application/ld+json">{json_ld(d)}</script>' for d in data or []]
    if body is None:
        body = f'<a href="{e(url)}">{e(title)}</a>'
    return (
        f'<!doctype html><html lang="{lang}"><head><meta charset="utf-8">'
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


def _facts(rooms: int | None, guests: int | None, area: float | None, night: float | None,
           lang: PageLanguage = "ru") -> list[str]:
    """A flat's facts as its page and its card tell them; a price only for a flat let by the night."""
    facts = []
    if rooms:
        facts.append(say(lang, "guest.rooms", count=rooms))
    if guests:
        facts.append(say(lang, "guest.guests", count=guests))
    if area:
        facts.append(say(lang, "guest.area", area=f"{area:g}"))
    if night:
        facts.append(f"{tenge(night)} {say(lang, 'guest.perNight')}")
    return facts


def _photo(url: str | None, alt: str) -> str:
    """A photo as a search finds it: in the page's text, with its words (Google reads no other)."""
    small = preview_image(url)
    return f'<img src="{html.escape(small)}" alt="{html.escape(alt)}">' if small else ""


def _flat_item(slug: str, flat, company: str | None = None, lang: PageLanguage = "ru") -> str:
    """A flat in a list with its photo, a link to its page; in the catalogue, the company it is from, a link to
    its site."""
    e = html.escape
    words = [w for w in (_city(getattr(flat, "city", None), lang), flat.complex_name) if w]
    photo = _photo(flat.photo, ", ".join((flat.name, *words)))
    words += _facts(flat.rooms, flat.max_guests, flat.area_total, flat.night_price, lang)
    item = f'{photo}<a href="{e(_link(slug, flat.code))}">{e(flat.name)}</a>'
    if words:
        item += f" — {e(' · '.join(words))}"
    if company:
        item += f' · <a href="{e(_link(slug))}">{e(company)}</a>'
    return f"<li>{item}</li>"


def _breadcrumbs(*steps: tuple[str, str], lang: PageLanguage = "ru") -> dict:
    """Where a page stands, for a search to show instead of its address: a flat's is a random code."""
    return {
        "@context": "https://schema.org", "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": n, "name": name, "item": url}
            for n, (name, url) in enumerate((("Day", _day_link(lang)), *steps), start=1)
        ],
    }


def _shortened(text: str, limit: int = 200) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 3].rstrip() + "…"


# How a guest gets in, in the app's words (guest.checkIn* of its Russian locale; tests/test_link_preview.py
# holds the two together).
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


def _how_to_book(lang: PageLanguage = "ru") -> str:
    hints = ("guestCompany.how1Hint", "guestBook.holdNote", "guestCompany.how3Hint")
    steps = "".join(
        f"<li>{say(lang, f'guestCompany.how{n}')}. {say(lang, hint)}</li>" for n, hint in enumerate(hints, start=1)
    )
    return f"<h2>{say(lang, 'guestCompany.howTitle')}</h2><ol>{steps}</ol>"


def _notes(notes: PublicPageNotes | None) -> str:
    """What Day tells on its first page and a city's, as PageNotes.tsx shows it."""
    if notes is None:
        return ""
    e = html.escape
    items = ""
    for item in notes.items:
        items += f"<h3>{e(item.heading)}</h3>" + "".join(f"<p>{e(text)}</p>" for text in item.text)
        if item.link:
            items += f'<p><a href="{e(item.link.url)}">{e(item.link.name)}</a></p>'
    return f"<h2>{e(notes.title)}</h2>{items}"


def _questions(a: PublicStayAnswers | None, lang: PageLanguage = "ru") -> str:
    """The same questions in the same order as GuestQuestions.tsx shows them to a guest."""
    if a is None:
        return ""
    asked: list[tuple[str, str]] = []
    if a.price_from:
        asked.append(("faqPrice", say(lang, "guestCompany.faqPriceA", price=tenge(a.price_from))))
    if a.cities:
        cities = ", ".join(_city(name, lang) for name in a.cities)
        place = cities + (f": {', '.join(a.complexes)}" if a.complexes else "") + "."
        after = {"deposit": "guest.addressAfter", "confirm": "guest.addressAfterConfirm"}.get(a.address_after or "")
        asked.append(("faqWhere", " ".join(w for w in (place, say(lang, after) if after else None) if w)))
    if a.check_in_hour is not None and a.check_out_hour is not None:
        hours = {"from": a.check_in_hour, "until": a.check_out_hour}
        asked.append(("faqHours", say(lang, "guestCompany.faqHoursA", **hours)))
    if a.self_check_in:
        asked.append(("faqEntry", say(lang, "guestCompany.faqEntryA")))
    if a.deposit_from:
        key = "faqDepositA" if a.deposit_same else "faqDepositFrom"
        asked.append(("faqDeposit", say(lang, f"guestCompany.{key}", price=tenge(a.deposit_from))))
    # The host's own words, in Russian: a page in another language leaves them to the flat's page.
    if a.parking and lang == "ru":
        asked.append(("faqParking", a.parking[0].upper() + a.parking[1:]))
    answers = "".join(f"<h3>{say(lang, f'guestCompany.{key}')}</h3><p>{html.escape(text)}</p>" for key, text in asked)
    return f"<h2>{say(lang, 'guestCompany.faqTitle')}</h2>{answers}" if answers else ""


_NOT_FOUND = render("Day", "Ссылка не найдена или больше не действует.", None, settings.PUBLIC_APP_URL)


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
    photos = [preview_image(photo) for photo in stay.photos]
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
    named = ", ".join(w for w in (p.name, where) if w)
    lines += [_photo(photo, f"{named}, фото {n}") for n, photo in enumerate(stay.photos, start=1)]
    if stay.amenities:
        lines.append(f"<h2>Удобства</h2><p>{e(', '.join(a.name for a in stay.amenities))}</p>")
    after = "guest.addressAfter" if prices.deposit else "guest.addressAfterConfirm"
    lines.append(f"<h2>Где находится</h2><p>{say('ru', after)}</p>")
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


_CITY_SLUGS = {name.casefold(): slug for slug, name in CITY_PAGES.items()}
_LANGUAGES: dict[PageLanguage, str] = {"ru": "Русский", "kk": "Қазақша", "en": "English"}


def _day_link(lang: PageLanguage, path: str = "") -> str:
    """A page of Day's own in a language: /almaty, /kk/almaty, /en/almaty. A company's pages are in Russian alone:
    their words are the host's."""
    return _link(path) if lang == "ru" else _link(*(word for word in (lang, path) if word))


def _twins(path: str) -> dict[str, str]:
    return {lang: _day_link(lang, path) for lang in _LANGUAGES}


def _in_languages(path: str, lang: PageLanguage) -> str:
    """The links to the same page in the other languages, as the app's language button."""
    return "<p>" + " · ".join(
        f'<a href="{html.escape(link)}" hreflang="{code}">{_LANGUAGES[code]}</a>'
        for code, link in _twins(path).items() if code != lang
    ) + "</p>"


def _city(name: str | None, lang: PageLanguage) -> str | None:
    """A city's name in a language, as cityLabel in src/lib/cities.ts."""
    slug = _CITY_SLUGS.get((name or "").strip().casefold())
    if lang == "ru" or not slug:
        return name
    return CITY_KK[slug] if lang == "kk" else slug.capitalize()


def _city_link(name: str, lang: PageLanguage = "ru") -> str:
    # As the app links a city (catalogHref in src/lib/cities.ts): its own page, or the catalogue by name.
    slug = _CITY_SLUGS.get(name.casefold())
    return _day_link(lang, slug) if slug else _link("catalog") + "?city=" + quote(name)


def _near(places, lang: PageLanguage = "ru") -> str:
    ways = {"car": "guest.byCar", "walk": "guest.onFoot"}
    return "<ul>" + "".join(
        f"<li>{html.escape(place.name)} — {say(lang, ways[place.by], minutes=place.minutes)}</li>" for place in places
    ) + "</ul>"


async def _catalog_page(
    session: AsyncSession, slug: str | None, home: ComplexPage | None = None, lang: PageLanguage = "ru",
) -> str | None:
    """The catalogue as a guest first sees it, of all cities, of one or of a residential complex there: the
    cities, the flats on sale by the night (the catalogue's own cut, its first MAX_CATALOG_FLATS), each with
    its company. None for a complex with no flats now: an empty page is of no use to a search."""
    city = CITY_PAGES.get(slug) if slug else None
    catalog = await public_catalog(
        city=city, check_in=None, check_out=None, guests=1, promo=None, complex=home.slug if home else None,
        lang=lang, session=session,
    )
    if home and not catalog.flats:
        return None
    place = {"city": _city(city, lang), "inCity": CITY_IN.get(slug or ""), "name": home.name if home else None}
    kind = "Complex" if home else "City" if city else "Home"
    title = say(lang, {"Complex": "guestCatalog.complexTitle", "City": "guestCatalog.cityTitle",
                       "Home": "guestCatalog.title"}[kind], **place)
    path = home.path if home else slug or ""
    e = html.escape
    lines = [_in_languages(path, lang), f"<h1>{e(title)}</h1>", f"<p>{say(lang, 'guestCatalog.lead')}</p>"]
    # A city's page does not list itself; a complex's leads up to its city.
    cities = [c for c in catalog.cities if home or c.name != city]
    if cities:
        lines.append(f"<h2>{say(lang, 'cities')}</h2><ul>" + "".join(
            f'<li><a href="{e(_city_link(c.name, lang))}">{e(_city(c.name, lang))}</a> — '
            f"{say(lang, 'flat', count=c.flats)}</li>"
            for c in cities
        ) + "</ul>")
    if catalog.flats:
        items = "".join(_flat_item(f.company.slug, f, f.company.title, lang) for f in catalog.flats)
        lines.append(f"<h2>{say(lang, 'flats')}</h2><ul>{items}</ul>")
    else:
        lines.append(f"<p>{say(lang, 'guestCatalog.empty')}</p>")
    if catalog.complexes:
        lines.append(f"<h2>{say(lang, 'guestCatalog.complexes')}</h2><ul>" + "".join(
            f'<li><a href="{e(_day_link(lang, f"{c.city}/{c.slug}"))}">'
            f"{e(say(lang, 'guestCatalog.complexTitle', name=c.name))}</a> — {say(lang, 'flat', count=c.flats)}</li>"
            for c in catalog.complexes
        ) + "</ul>")
    if catalog.complex:
        told = "".join(f"<p>{e(text)}</p>" for text in catalog.complex.about)
        lines.append(f"<h2>{say(lang, 'guestCatalog.complexAbout')}</h2>{told}"
                     f"<h2>{say(lang, 'guestCatalog.complexNearby')}</h2>{_near(catalog.complex.nearby, lang)}")
    # The first page, a city's and a complex's show the same flats while Day has one city. To a search, pages of
    # one text are one page, so each part is said once: how Day works here on the first page, the questions about
    # the flats on the other two. A guest sees all of it on each.
    if not city:
        lines.append(f"<h2>{say(lang, 'guestCatalog.aboutTitle')}</h2><p>{say(lang, 'guestCatalog.aboutText')}</p>")
    lines.append(_notes(catalog.notes))
    if catalog.flats:
        lines.append(_questions(catalog.answers, lang) if city else _how_to_book(lang))
    lines.append(_guides(lang))
    if city:
        lines.append(f'<p><a href="{e(_day_link(lang))}">{say(lang, "guestCatalog.title")}</a></p>')
    else:
        lines.append(f"<h2>{say(lang, 'guestCatalog.hostTitle')}</h2><p>{say(lang, 'guestCatalog.hostText')}</p>"
                     f'<p><a href="{e(_link("host"))}">{say(lang, "guestCatalog.hostJoin")}</a></p>')
    # A link without a picture is a grey card in a chat: the first flat of the page stands for them all.
    photo = next((f.photo for f in catalog.flats if f.photo), None)
    # Each page's own line for a search: how many flats, from what price, in which complexes.
    prices = [f.night_price for f in catalog.flats if f.night_price]
    count = len(catalog.flats) if home else sum(c.flats for c in catalog.cities if city is None or c.name == city)
    found = f"{title}: {say(lang, 'flat', count=count)}" if count else title
    if prices:
        found = say(lang, "fromNight", what=found, price=tenge(min(prices)))
    shown = say(lang, f"search{kind}", **place)
    if home:
        line = f"{found}. {catalog.complex.about[1]}"
        shown += f": {say(lang, 'option', count=count)}"
        if prices:
            shown = say(lang, "from", what=shown, price=tenge(min(prices)))
    else:
        where = ", ".join(dict.fromkeys(f.complex_name for f in catalog.flats if f.complex_name)) if city else ""
        line = ". ".join(w for w in (found, where, say(lang, "promise")) if w)
        shown += " · Day"
    return render(say(lang, f"card{kind}", **place), say(lang, "card"), preview_image(photo), _day_link(lang, path),
                  "".join(lines), _catalog_data(catalog, slug, home, lang), search=(shown, _shortened(line)), lang=lang,
                  twins=_twins(path))


def _day() -> dict:
    """Who Day is, for a search and an assistant: the name alone is a common word."""
    return {
        "@type": "Organization", "name": "Day", "url": _link(""), "logo": _link("favicon.svg"),
        "parentOrganization": {
            "@type": "Organization", "name": "Daiyn Solutions", "url": "https://daiynsolutions.com/",
        },
    }


def _catalog_data(catalog, slug: str | None, home: ComplexPage | None, lang: PageLanguage) -> list[dict]:
    if not slug:
        # The name a search writes over the page's address.
        return [{"@context": "https://schema.org", "@type": "WebSite", "name": "Day",
                 "alternateName": f"Day — {say(lang, 'guestCatalog.title').lower()}", "url": _day_link(lang),
                 "inLanguage": lang, "description": say(lang, "guestCatalog.aboutText"), "publisher": _day()}]
    city = _city(CITY_PAGES[slug], lang)
    trail = [(city, _day_link(lang, slug))]
    if not home:
        return [_breadcrumbs(*trail, lang=lang)]
    url = _day_link(lang, home.path)
    return [
        _breadcrumbs(*trail, (home.name, url), lang=lang),
        {
            "@context": "https://schema.org", "@type": "ApartmentComplex", "name": home.name, "url": url,
            "description": catalog.complex.about[0],
            "address": {"@type": "PostalAddress", "addressLocality": city, "addressCountry": "KZ"},
            "containsPlace": [
                {"@type": "Apartment", "name": f.name, "url": _link(f.company.slug, f.code)} for f in catalog.flats
            ],
        },
    ]


def _guides(lang: PageLanguage = "ru", but: str | None = None) -> str:
    """The links to Day's articles, on the catalogue's pages and under an article."""
    items = "".join(
        f'<li><a href="{_day_link(lang, page.path)}">{html.escape(page.texts[lang]["title"])}</a></li>'
        for page in GUIDES if page.slug != but
    )
    return f"<h2>{say(lang, 'guestCatalog.guides')}</h2><ul>{items}</ul>" if items else ""


# Day's own pages by language, which nginx asks for here: /day/ru/almaty/zhk-… for /almaty/zhk-…, /day/en for /en.
@preview_router.get("/day/{lang}", response_class=HTMLResponse, include_in_schema=False)
async def day_preview(lang: PageLanguage, session: AsyncSession = Depends(get_session)):
    return _page(await _catalog_page(session, None, lang=lang))


@preview_router.get("/day/{lang}/{city}", response_class=HTMLResponse, include_in_schema=False)
async def city_preview(lang: PageLanguage, city: str, session: AsyncSession = Depends(get_session)):
    if city not in CITY_PAGES:
        return _page(_NOT_FOUND, 404)
    return _page(await _catalog_page(session, city, lang=lang))


# Before the complexes' route, or «guide» would be a city there.
@preview_router.get("/day/{lang}/guide/{slug}", response_class=HTMLResponse, include_in_schema=False)
async def guide_preview(slug: str, lang: PageLanguage):
    """An article for guests, /guide/<slug>, in full: it has no other text than the app's page."""
    page = guide(slug)
    if page is None:
        return _page(_NOT_FOUND, 404)
    e = html.escape
    words = page.texts[lang]
    lines = [_in_languages(page.path, lang), f"<h1>{e(words['title'])}</h1>", f"<p>{e(words['lead'])}</p>"]
    for section in words["sections"]:
        lines.append(f"<h2>{e(section['heading'])}</h2>")
        lines += [f"<p>{e(text)}</p>" for text in section["text"]]
        if section["points"]:
            lines.append("<ul>" + "".join(f"<li>{e(point)}</li>" for point in section["points"]) + "</ul>")
    if page.source:
        lines.append(f'<p>{say(lang, "source")}: <a href="{e(page.source["url"])}">{e(page.source["name"])}</a></p>')
    lines.append(f'<p><a href="{e(_day_link(lang))}">{say(lang, "guestCatalog.findFlat")}</a></p>'
                 f"{_guides(lang, but=slug)}")
    url = _day_link(lang, page.path)
    day = _day()
    data = {
        "@context": "https://schema.org", "@type": "Article", "headline": words["title"], "url": url,
        "description": words["description"], "datePublished": page.published, "inLanguage": lang,
        "author": day, "publisher": day,
    }
    card = {**words, **words.get("card", {})}
    return _page(render(card["title"], card["description"], None, url, "".join(lines),
                        [data, _breadcrumbs((words["title"], url), lang=lang)],
                        search=(f"{words['title']} · Day", words["description"]), lang=lang,
                        twins=_twins(page.path)))


@preview_router.get("/day/{lang}/{city}/{slug}", response_class=HTMLResponse, include_in_schema=False)
async def complex_preview(city: str, slug: str, lang: PageLanguage, session: AsyncSession = Depends(get_session)):
    """The catalogue's page of a residential complex, /<city>/zhk-<name>."""
    home = next((p for p in COMPLEX_PAGES if (p.city, p.slug) == (city, slug)), None)
    page = await _catalog_page(session, city, home, lang) if home else None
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
    """The pages a robot may find on its own: the first page, the cities and complexes with flats and the
    articles, each in its languages, the page for hosts, then the catalogue's companies and flats, by the
    catalogue's rules (its owner's yes, on sale by the night, with a city and a price). No lastmod: no date
    here tells when a page last changed."""
    catalog = SqlCatalogRepository(session)
    flats = await catalog.flats(None, limit=SITEMAP_FLATS)
    cities = [_CITY_SLUGS.get(c.name.casefold()) for c in merge_cities(await catalog.cities())]
    paths = ["", *(slug for slug in cities if slug)]
    paths += [page.path for page, _ in flats_by_complex(await catalog.complexes())] + [page.path for page in GUIDES]
    # Each of Day's own pages in each of its languages; a company's and a flat's in one.
    urls = [_day_link(lang, path) for path in paths for lang in _LANGUAGES] + [_link("host")]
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
        "# Day", "", f"> {say('ru', 'guestCatalog.aboutText')} Day — сервис Daiyn Solutions.", "", "## Гостям", "",
        f"- [Квартиры посуточно]({_link('')}): {say('ru', 'guestCatalog.lead')}",
        *(f"- [Квартиры посуточно — {c.name}]({_city_link(c.name)}): "
          f"{say('ru', 'flat', count=c.flats)}" for c in cities),
        *(f"- [Квартиры посуточно в {page.name}, {CITY_PAGES[page.city]}]({_link(page.path)}): "
          f"{say('ru', 'flat', count=n)}" for page, n in complexes),
        f"- In English: {_day_link('en')}", f"- Қазақша: {_day_link('kk')}",
        "", "Как забронировать: выберите квартиру и даты — цена за все ночи видна сразу. Оплатите залог в Kaspi. "
        "Код двери появится на странице брони после полной оплаты, ближе к заезду.",
        "", "## Советы гостям", "",
        *(f"- [{page.texts['ru']['title']}]({_link(page.path)}): {page.texts['ru']['description']}" for page in GUIDES),
        "", "## Хозяевам", "",
        f"- [Сдаёте квартиры посуточно?]({_link('host')}): {say('ru', 'guestCatalog.hostText')}",
    ]
    return PlainTextResponse("\n".join(lines) + "\n", headers=_CACHE)
