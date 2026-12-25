"""A company's public site: the owner sets it up, a guest opens it at /<slug>."""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.property.catalog import merge_cities
from app.application.property.guest_pages import PageLanguage, complex_page, flats_by_complex
from app.application.property.page_notes import page_notes
from app.application.property.public_stay import public_nights, taken_nights
from app.application.property.search_title import search_title
from app.application.property.stay_answers import stay_answers
from app.config import settings
from app.domain.auth.permissions import Permission
from app.domain.booking.value_objects import RentalMode
from app.domain.promo.entities import PromoCode, normalise_code
from app.domain.property.entities import Property
from app.domain.property.value_objects import FactAudience, PropertyStatus
from app.domain.settings.entities import DEFAULT_TIME_ZONE, DEFAULT_WEEKEND_NIGHTS, CompanySettings
from app.domain.site.entities import CITY_PAGES, CompanySite
from app.domain.site.repositories import SlugTakenError
from app.infrastructure.database import get_session
from app.infrastructure.messaging.catalog_notice import notify_catalog_requested
from app.infrastructure.repositories.booking import SqlBookingRepository
from app.infrastructure.repositories.promo import SqlPromoCodeRepository
from app.infrastructure.repositories.property import (
    SqlCompanyFactRepository,
    SqlDayPriceRepository,
    SqlPricingConfigRepository,
    SqlPropertyPhotoRepository,
    SqlPropertyRepository,
    SqlSeasonalPriceRepository,
)
from app.infrastructure.repositories.settings import SqlCompanySettingsRepository
from app.infrastructure.repositories.site import SqlCatalogRepository, SqlCompanySiteRepository
from app.presentation.api.deps import get_company_id, require
from app.presentation.api.v1.public import public_prices
from app.presentation.schemas.site import (
    PublicCatalogCity,
    PublicCatalogCompany,
    PublicCatalogComplex,
    PublicCatalogFlat,
    PublicCatalogPromo,
    PublicCatalogResponse,
    PublicCompanyFlat,
    PublicCompanyResponse,
    PublicComplexPage,
    SiteResponse,
    SiteUpdate,
)

site_router = APIRouter(prefix="/site", tags=["site"])
public_company_router = APIRouter(prefix="/public/companies", tags=["public"])
public_catalog_router = APIRouter(prefix="/public/catalog", tags=["public"])

# A company page lists its flats on one screen; more is a catalogue, not a page.
MAX_FLATS = 100


@site_router.get("", response_model=SiteResponse | None, dependencies=[Depends(require(Permission.SETTINGS_READ))])
async def get_site(
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """The company's site, or null before the owner sets one up."""
    site = await SqlCompanySiteRepository(session).get(company_id)
    return SiteResponse.model_validate(site, from_attributes=True) if site else None


@site_router.put("", response_model=SiteResponse, dependencies=[Depends(require(Permission.SETTINGS_WRITE))])
async def save_site(
    body: SiteUpdate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """Set up or change the site. 409 when another company has the address."""
    sites = SqlCompanySiteRepository(session)
    try:
        await sites.save(CompanySite(company_id=company_id, **body.model_dump()))
    except SlugTakenError:
        await session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This address is taken")
    # The box decides only the request for Day's look, which save() never writes.
    if await sites.apply_tick(company_id, body.in_catalog, auto_approve=settings.CATALOG_AUTO_APPROVE):
        await notify_catalog_requested(session, company_id)
    site = await sites.get(company_id)
    await session.commit()
    return SiteResponse.model_validate(site, from_attributes=True)


# How far ahead «free from» looks: a flat taken longer says nothing.
FREE_AHEAD_DAYS = 60
# A search by dates: as many nights as a stay on the site holds, and no further than the
# flat's page shows nights (WINDOW_NIGHTS in PublicStayPage.tsx): a stay found here can be booked there.
MAX_SEARCH_NIGHTS = 30
MAX_SEARCH_AHEAD_DAYS = 119


def company_today(company: CompanySettings | None) -> date:
    zone = ZoneInfo(company.time_zone if company and company.time_zone else DEFAULT_TIME_ZONE)
    return datetime.now(tz=zone).date()


def _days(first: date, count: int) -> list[date]:
    return [first + timedelta(days=n) for n in range(count)]


def _check_dates(today: date, check_in: date | None, check_out: date | None) -> None:
    """A search takes both dates or neither, and only dates a flat's page lets a guest book."""
    if (check_in is None) != (check_out is None):
        raise HTTPException(status_code=422, detail="Both check_in and check_out, or neither")
    if check_in and check_out:
        if not (today <= check_in < check_out <= check_in + timedelta(days=MAX_SEARCH_NIGHTS)):
            raise HTTPException(status_code=422, detail=f"From today, 1 to {MAX_SEARCH_NIGHTS} nights")
        if check_out > today + timedelta(days=MAX_SEARCH_AHEAD_DAYS):
            raise HTTPException(status_code=422, detail=f"Check-out within {MAX_SEARCH_AHEAD_DAYS} days from today")


async def _flat_card(
    session: AsyncSession, prop: Property, today: date, weekend: tuple[int, ...], stay: tuple[date, date, int] | None
) -> dict:
    """A flat as a list of flats shows it, on a company's site and in the catalogue alike:
    its cover, its price of a night, when it is free; with the guest's stay (check-in,
    check-out, guests), whether it is free for it and what the stay costs."""
    photos, bookings = SqlPropertyPhotoRepository(session), SqlBookingRepository(session)
    shown = sorted(
        (p for p in await photos.list_by_property(prop.id) if p.audience == FactAudience.PUBLIC),
        key=lambda p: (not p.is_cover, p.sort_order),
    )
    price = await SqlPricingConfigRepository(session).get_by_property(prop.id)
    taken = await taken_nights(bookings, prop, today, today + timedelta(days=FREE_AHEAD_DAYS))
    free_from = next((d for d in _days(today, FREE_AHEAD_DAYS) if d not in taken), None)
    stay_free, stay_total = None, None
    if stay:
        check_in, check_out, guests = stay
        # Free for the dates: every night free, as many nights as the flat takes, priced by the night.
        stay_free = False
        if price and price.base_price > 0:
            nights = await public_nights(
                prop, price, SqlSeasonalPriceRepository(session), SqlDayPriceRepository(session), bookings,
                check_in, check_out, weekend,
            )
            fits = (prop.min_nights is None or len(nights) >= prop.min_nights) and (
                prop.max_nights is None or len(nights) <= prop.max_nights
            )
            fits = fits and (prop.max_guests is None or guests <= prop.max_guests)
            if fits and all(n.free for n in nights):
                # What the booking will cost: extra guests and discounts, not the nights alone.
                cost = await public_prices(session).calculate(prop.id, check_in, check_out, guests, 0, RentalMode.DAILY)
                stay_free, stay_total = True, float(cost.total)
    return dict(
        code=prop.public_code,
        name=prop.name,
        complex_name=prop.complex_name,
        rooms=prop.rooms,
        max_guests=prop.max_guests,
        area_total=prop.area_total,
        photo=shown[0].url if shown else None,
        photos=len(shown),
        free_from=free_from,
        stay_free=stay_free,
        stay_total=stay_total,
        night_price=float(price.base_price) if price and price.base_price > 0 else None,
        deposit=float(price.default_deposit) if price and price.default_deposit > 0 else None,
    )


@public_company_router.get("/{slug}", response_model=PublicCompanyResponse)
async def public_company(
    slug: str,
    check_in: date | None = Query(default=None),
    check_out: date | None = Query(default=None),
    guests: int = Query(default=1, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
):
    """The company's page for guests, with no sign-in: the slug is the key. With the guest's
    dates each flat let by the night says whether it is free for them and what all the nights cost."""
    site = await SqlCompanySiteRepository(session).get_by_slug(slug.lower())
    if site is None:
        raise HTTPException(status_code=404, detail="Not found")
    properties = SqlPropertyRepository(session)
    # «Free tonight» is the company's night: its own day, whatever the server's zone.
    company = await SqlCompanySettingsRepository(session).get_by_company(site.company_id)
    today = company_today(company)
    _check_dates(today, check_in, check_out)
    weekend = company.weekend_nights if company else DEFAULT_WEEKEND_NIGHTS
    stay = (check_in, check_out, guests) if check_in and check_out else None
    flats, listed = [], []
    # A few queries a flat; a company has a handful of them.
    for prop in await properties.list_by_company(site.company_id, status=PropertyStatus.ACTIVE, limit=MAX_FLATS):
        # The site sells nights only: a flat let by the hour alone is the host's to offer.
        if prop.rental_mode == RentalMode.HOURLY:
            continue
        card = await _flat_card(session, prop, today, weekend, stay)
        listed.append((prop, card["night_price"], card["deposit"]))
        flats.append(PublicCompanyFlat(**card))
    rules = [
        f.text
        for f in await SqlCompanyFactRepository(session).list_by_company(site.company_id)
        if f.audience == FactAudience.PUBLIC
    ]
    return PublicCompanyResponse(
        **SiteResponse.model_validate(site, from_attributes=True).model_dump(exclude={"updated_at"}),
        rules=rules,
        flats=flats,
        search_title=search_title(site.title, [prop for prop, _, _ in listed]),
        answers=stay_answers(listed),
        today=today,
    )


# The catalogue shows one screen of flats of a city; more needs pages.
MAX_CATALOG_FLATS = 60


async def _live_day_code(session: AsyncSession, text: str | None, today: date) -> PromoCode | None:
    """The Day code a guest's link carries, when a booking could still use it: a Day code, on, not past
    its last day (by Day's default zone, the catalogue has no host) and, with a limit of uses in all, not
    used up. Anything else is None, whichever way it is not alive, so the route tells nothing of codes."""
    code = normalise_code(text or "")
    if not code:
        return None
    repo = SqlPromoCodeRepository(session)
    promo = await repo.get_day_by_code(code)
    if promo is None or not promo.is_active or (promo.book_until is not None and promo.book_until < today):
        return None
    if promo.max_uses is not None and await repo.count_day_uses(promo.id, now=datetime.utcnow()) >= promo.max_uses:
        return None
    return promo


@public_catalog_router.get("", response_model=PublicCatalogResponse)
async def public_catalog(
    city: str | None = Query(default=None, max_length=100),
    check_in: date | None = Query(default=None),
    check_out: date | None = Query(default=None),
    guests: int = Query(default=1, ge=1, le=50),
    promo: str | None = Query(default=None, max_length=64),
    # A complex's page of that city (zhk-…): only the flats in it. What Day tells on the page is in `lang`.
    complex: str | None = Query(default=None, max_length=60),
    lang: PageLanguage = Query(default="ru"),
    session: AsyncSession = Depends(get_session),
):
    """Day's common catalogue, with no sign-in: the flats on sale by the night of every company
    whose owner said yes, of one city or of all. With the guest's dates, only the flats free
    for them, each with what the stay costs. A flat leads to its own page, where it is booked.
    Opened with a live Day code in `promo`, only the flats of the companies that take part in it, and
    the code to name in the heading; any other text gives the catalogue as it is and tells nothing."""
    today = company_today(None)
    _check_dates(today, check_in, check_out)
    page = complex_page(city, complex) if complex else None
    if complex and page is None:
        raise HTTPException(status_code=404, detail="Not found")
    catalog = SqlCatalogRepository(session)
    day_code = await _live_day_code(session, promo, today)
    cities = merge_cities(await catalog.cities(day_code=day_code.id if day_code else None))
    if day_code and not cities:
        # Nobody that is in the catalogue takes part: an empty catalogue would look broken, and the
        # code is of no use to a guest. As for a code that is not alive.
        day_code = None
        cities = merge_cities(await catalog.cities())
    day_id = day_code.id if day_code else None
    spellings = None
    if city and city.strip():
        asked = " ".join(city.split()).casefold()
        # A city no flat bears is an empty list, not an error: the guest picks another.
        spellings = next((c.spellings for c in cities if c.name.casefold() == asked), ())
    stay = (check_in, check_out, guests) if check_in and check_out else None
    companies = SqlCompanySettingsRepository(session)
    days: dict[uuid.UUID, tuple[date, tuple[int, ...]]] = {}
    flats, priced = [], []
    # A few queries a flat, as on a company's site, and at most MAX_CATALOG_FLATS of them.
    # The way up, when a city outgrows it: pages, and the nights of all the flats in one query.
    listed = []
    if spellings != ():
        listed = await catalog.flats(
            spellings, limit=MAX_CATALOG_FLATS, day_code=day_id, complexes=page.spellings if page else None
        )
    for prop, site in listed:
        if prop.company_id not in days:
            company = await companies.get_by_company(prop.company_id)
            weekend = company.weekend_nights if company else DEFAULT_WEEKEND_NIGHTS
            # Each company's own day and its own weekend: the prices are the ones its site shows.
            days[prop.company_id] = (company_today(company), weekend)
        card = await _flat_card(session, prop, *days[prop.company_id], stay)
        priced.append((prop, card["night_price"], card["deposit"]))
        if stay and not card["stay_free"]:
            continue
        flats.append(
            PublicCatalogFlat(**card, city=prop.city, company=PublicCatalogCompany(slug=site.slug, title=site.title))
        )
    if stay:
        flats.sort(key=lambda f: f.stay_total)
    asked_city = city.strip().casefold() if city and city.strip() else None
    return PublicCatalogResponse(
        cities=[PublicCatalogCity(name=c.name, flats=c.flats) for c in cities],
        flats=flats,
        complexes=[
            PublicCatalogComplex(city=p.city, slug=p.slug, name=p.name, flats=count)
            for p, count in flats_by_complex(await catalog.complexes())
            if p is not page and asked_city in (None, CITY_PAGES[p.city].casefold())
        ],
        complex=PublicComplexPage(name=page.name, about=page.about[lang], nearby=page.places(lang)) if page else None,
        notes=None if page else page_notes(city if asked_city else None, lang, priced),
        today=today,
        answers=stay_answers(priced),
        promo=PublicCatalogPromo(
            code=day_code.code, discount_percent=day_code.discount_percent, discount_fixed=day_code.discount_fixed
        )
        if day_code
        else None,
    )
