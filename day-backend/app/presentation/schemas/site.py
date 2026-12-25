from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.domain.site.entities import COLOR, RESERVED_SLUGS, SLUG
from app.presentation.schemas.property import WebLink


class SiteUpdate(BaseModel):
    # The site's address: /<slug>.
    slug: str = Field(min_length=3, max_length=40)
    title: str = Field(min_length=1, max_length=120)
    tagline: str | None = Field(default=None, max_length=120)
    about: str | None = Field(default=None, max_length=2000)
    logo_url: WebLink | None = None
    cover_url: WebLink | None = None
    accent_color: str | None = None
    # The number guests write to, any format: only its digits are kept.
    whatsapp: str | None = Field(default=None, max_length=30)
    instagram: str | None = Field(default=None, max_length=60)
    # The owner's yes to Day's common catalogue. A save that does not name it is a no.
    # Day's answer (catalog_review) is not taken from the body: a field named so is ignored.
    in_catalog: bool = False

    @field_validator("slug")
    @classmethod
    def _an_address(cls, value: str) -> str:
        value = value.strip().lower()
        if not SLUG.match(value):
            raise ValueError("Latin letters, digits and hyphens, 3 to 40, not starting or ending with a hyphen")
        if value in RESERVED_SLUGS:
            raise ValueError("This address is reserved")
        return value

    @field_validator("title")
    @classmethod
    def _a_title(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("A title is required")
        return value.strip()

    @field_validator("accent_color")
    @classmethod
    def _a_color(cls, value: str | None) -> str | None:
        if value and not COLOR.match(value):
            raise ValueError("A color as #RRGGBB")
        return value.lower() if value else None

    @field_validator("whatsapp")
    @classmethod
    def _a_number(cls, value: str | None) -> str | None:
        if not value or not value.strip():
            return None
        digits = re.sub(r"\D", "", value)
        if len(digits) == 11 and digits.startswith("8"):
            digits = "7" + digits[1:]  # a Kazakh number written the local way
        if not 10 <= len(digits) <= 15:
            raise ValueError("A phone holds 10 to 15 digits")
        return digits

    @field_validator("instagram")
    @classmethod
    def _a_handle(cls, value: str | None) -> str | None:
        if not value or not value.strip():
            return None
        # A handle, @handle or the profile's link as copied from the app.
        handle = re.sub(r"^(https?://)?(www\.|m\.)?instagram\.com/", "", value.strip())
        handle = handle.split("?")[0].strip("/").lstrip("@")
        if not re.fullmatch(r"[A-Za-z0-9._]{1,30}", handle):
            raise ValueError("An Instagram name: letters, digits, dots and underscores")
        return handle

    @field_validator("tagline", "about")
    @classmethod
    def _about(cls, value: str | None) -> str | None:
        return value.strip() or None if value else None


class SiteResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    slug: str
    title: str
    tagline: str | None = None
    about: str | None = None
    logo_url: str | None = None
    cover_url: str | None = None
    accent_color: str | None = None
    whatsapp: str | None = None
    instagram: str | None = None
    in_catalog: bool = False
    # Day's answer to the wish to be in the catalogue, read only: a save of the site cannot set it.
    catalog_review: str = "none"
    catalog_review_note: str | None = None
    updated_at: datetime | None = None


class PublicCompanyFlat(BaseModel):
    code: str
    name: str
    complex_name: str | None = None
    rooms: int | None = None
    max_guests: int | None = None
    area_total: float | None = None
    photo: str | None = None
    # By the kind of stay the flat takes; none when not let that way or not priced.
    night_price: float | None = None
    # The deposit of a stay by the night; None is "not set".
    deposit: float | None = None
    # The first free night from today within FREE_AHEAD_DAYS, for a flat let by the night;
    # None when it is taken all that time or let only by the hour.
    free_from: date | None = None
    # How many listing photos the flat's page has.
    photos: int = 0
    # Only when the guest asked for dates: free for all those nights (and as many as the flat
    # takes at least), and what they cost together, as the flat's page counts them.
    stay_free: bool | None = None
    stay_total: float | None = None


class PublicStayAnswers(BaseModel):
    """What guests ask before booking, one answer for every flat the page lists; None where they differ."""

    model_config = ConfigDict(from_attributes=True)

    price_from: float | None = None
    cities: list[str] = []
    # The complexes the flats are in, when they are in one city.
    complexes: list[str] = []
    check_in_hour: int | None = None
    check_out_hour: int | None = None
    # Every flat opens with a code: nobody has to meet the guest.
    self_check_in: bool = False
    # Set when every flat takes a deposit: the least of them, the same everywhere or not.
    deposit_from: float | None = None
    deposit_same: bool = False
    # When the booking page shows the address: "deposit" (once it is paid) or "confirm".
    address_after: str | None = None
    parking: str | None = None


class PublicCompanyResponse(BaseModel):
    """A company's page for guests: who it is, how to reach it, its rules and its flats on sale."""

    slug: str
    title: str
    tagline: str | None = None
    about: str | None = None
    logo_url: str | None = None
    cover_url: str | None = None
    accent_color: str | None = None
    whatsapp: str | None = None
    instagram: str | None = None
    # The company's rules for anyone (pets, smoking, documents); never a rule for staying guests.
    rules: list[str] = []
    flats: list[PublicCompanyFlat] = []
    # The page's title for a search, in Russian: the company, what it lets by the night and the city.
    search_title: str | None = None
    answers: PublicStayAnswers | None = None
    # The company's own day: a flat free from it is free tonight.
    today: date | None = None




class PublicCatalogCompany(BaseModel):
    # The company's site, /<slug>, and its name: whose flat it is.
    slug: str
    title: str


class PublicCatalogFlat(PublicCompanyFlat):
    city: str
    company: PublicCatalogCompany


class PublicCatalogCity(BaseModel):
    name: str
    # How many flats of the catalogue are in the city.
    flats: int


class PublicCatalogComplex(BaseModel):
    """A residential complex with a page of its own, /<city>/<slug>."""

    city: str
    slug: str
    name: str
    flats: int


class PublicNearbyPlace(BaseModel):
    name: str
    minutes: int
    by: Literal["walk", "car"]


class PublicComplexPage(BaseModel):
    """What Day tells of the complex whose page is asked for, in the language asked for."""

    name: str
    about: list[str]
    nearby: list[PublicNearbyPlace] = []


class PublicPageLink(BaseModel):
    name: str
    url: str


class PublicPageNote(BaseModel):
    heading: str
    text: list[str]
    link: PublicPageLink | None = None


class PublicPageNotes(BaseModel):
    """What Day tells on its first page or a city's, in the language asked for."""

    title: str
    items: list[PublicPageNote]


class PublicCatalogPromo(BaseModel):
    """The Day code a catalogue was opened with, for its heading: the code as stored and its discount.
    Nothing of its limits, its uses or who takes part."""

    code: str
    discount_percent: Decimal | None = None
    discount_fixed: Decimal | None = None


class PublicCatalogResponse(BaseModel):
    """Day's common catalogue for guests: the cities it has flats in, and the flats asked for."""

    cities: list[PublicCatalogCity] = []
    flats: list[PublicCatalogFlat] = []
    # The complexes with a page, of the city asked for or of all; without the one whose page this is.
    complexes: list[PublicCatalogComplex] = []
    # Set when a complex's page was asked for: then the flats are those in it.
    complex: PublicComplexPage | None = None
    # Of the first page or of the city asked for; none on a complex's page, which has its own.
    notes: PublicPageNotes | None = None
    # Set only when the catalogue was opened with a live Day code: then the flats are those of the
    # companies that take part in it. Null for any other text, so the route tells nothing of codes.
    promo: PublicCatalogPromo | None = None
    # Of the flats of the city asked for, whatever the dates.
    answers: PublicStayAnswers | None = None
    # Day's day: the first date a guest may search from.
    today: date
