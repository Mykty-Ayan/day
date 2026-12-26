"""What a flat's page for guests shows. Every field is named here on purpose: a new
field on the flat stays private until it is added to this list."""

from __future__ import annotations

import math
import uuid
from datetime import date, datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.application.booking.guest_hold import OfferBooking
from app.application.booking.guest_offers import PublicOffer, greeting, mask_phone
from app.application.property.public_stay import PublicStay
from app.application.property.search_title import flat_search_title
from app.config import settings
from app.domain.booking.value_objects import RentalMode
from app.presentation.schemas.booking import NamedPromoCode
from app.presentation.schemas.offers import full_phone
from app.presentation.schemas.property import NearbyPlace


class PublicAmenity(BaseModel):
    name: str
    category: str


def _set(amount) -> float | None:
    """A deposit the host filled in; 0 is "not set"."""
    return float(amount) if amount > 0 else None


class PublicPrices(BaseModel):
    # Nights only: hours are sold by the host and the CRM's personal links, not on the page.
    night: float | None = None
    # The night's price is for so many guests; each one over it adds this much a night.
    # None where a full flat costs the same.
    base_guests: int | None = None
    extra_guest: float | None = None
    # The deposit of a stay by the night and by the hour, each only where the flat takes it:
    # a personal link by the hour (/o/) reads the hourly one here.
    deposit: float | None = None
    hour_deposit: float | None = None
    # The nights the weekend prices are for, Monday 0 (Friday 4, Saturday 5, Sunday 6).
    weekend_nights: list[int] = [4, 5]


class PublicNightResponse(BaseModel):
    date: date
    price: float
    free: bool


class PublicStayCompany(BaseModel):
    """The company behind the flat, when it has set up its site: the page links to it."""

    slug: str
    title: str
    logo_url: str | None = None
    accent_color: str | None = None
    # Digits for wa.me: the guest asks about the flat before booking.
    whatsapp: str | None = None


class PublicStayResponse(BaseModel):
    code: str
    name: str
    description: str | None = None
    type: str
    rental_mode: str
    rooms: int | None = None
    beds: int | None = None
    bathrooms: int | None = None
    max_guests: int | None = None
    area_total: float | None = None
    floor: int | None = None
    floors_total: int | None = None
    complex_name: str | None = None
    check_in_hour: int | None = None
    check_out_hour: int | None = None
    check_in_method: str | None = None
    house_rules: str | None = None
    parking: str | None = None
    # Shops, a park, the airport and how far: the place without the address.
    nearby: list[NearbyPlace] = []
    min_nights: int | None = None
    # No map link and no video: the map pins the building (as Airbnb, the place is
    # told after booking), and an owner's video may be the one of the lock.
    photos: list[str] = []
    amenities: list[PublicAmenity] = []
    prices: PublicPrices
    nights: list[PublicNightResponse] = []
    company: PublicStayCompany | None = None
    # The page's title for a search, in Russian: the flat, that it is let by the night, the city, the complex.
    search_title: str | None = None

    @classmethod
    def from_stay(cls, stay: PublicStay) -> PublicStayResponse:
        p, pricing = stay.property, stay.pricing
        extra = bool(
            stay.by_night and pricing and pricing.extra_adult_price > 0
            and (p.max_guests is None or p.max_guests > pricing.base_guests)
        )
        return cls(
            code=p.public_code,
            name=p.name,
            description=p.description,
            type=p.type.value,
            rental_mode=p.rental_mode.value,
            rooms=p.rooms,
            beds=p.beds,
            bathrooms=p.bathrooms,
            max_guests=p.max_guests,
            area_total=p.area_total,
            floor=p.floor,
            floors_total=p.floors_total,
            complex_name=p.complex_name,
            # A flat with no hours of its own keeps the company's, as a booking does.
            check_in_hour=settings.DEFAULT_CHECK_IN_HOUR if p.check_in_hour is None else p.check_in_hour,
            check_out_hour=settings.DEFAULT_CHECK_OUT_HOUR if p.check_out_hour is None else p.check_out_hour,
            check_in_method=p.check_in_method.value if p.check_in_method else None,
            house_rules=p.house_rules,
            parking=p.parking,
            nearby=p.nearby,
            min_nights=p.min_nights,
            photos=stay.photos,
            amenities=[PublicAmenity(name=a.name, category=a.category.value) for a in stay.amenities],
            # The night's price only, for a flat that takes nights.
            prices=PublicPrices(
                night=float(pricing.base_price) if stay.by_night and pricing else None,
                base_guests=pricing.base_guests if extra else None,
                extra_guest=float(pricing.extra_adult_price) if extra else None,
                # By the kind of stay the flat takes, not by its price: a flat priced by its
                # calendar alone still takes the nightly deposit when booked by a link.
                deposit=_set(pricing.default_deposit) if pricing and p.rental_mode != RentalMode.HOURLY else None,
                hour_deposit=_set(pricing.hourly_deposit) if pricing and p.rental_mode != RentalMode.DAILY else None,
                weekend_nights=list(stay.weekend_nights),
            ),
            nights=[PublicNightResponse(date=n.date, price=float(n.price), free=n.free) for n in stay.nights],
            search_title=flat_search_title(p),
        )


class PublicOfferFlat(BaseModel):
    code: str
    name: str
    complex_name: str | None = None
    rooms: int | None = None
    max_guests: int | None = None
    area_total: float | None = None
    floor: int | None = None
    photo: str | None = None
    # The stay's price for the offer's dates and guests, as a booking would count it.
    total: float | None = None
    free: bool
    # The deposit a booking from the link asks; None when the flat has none.
    deposit: float | None = None


class PublicOfferCompany(BaseModel):
    """Who sent the link, once the company has set up its site."""

    # The site's address: a flat's page is /<slug>/<the flat's code>.
    slug: str
    title: str
    logo_url: str | None = None


class PublicOfferBook(BaseModel):
    """A guest books one flat of the link. Name and phone only when they are not the
    link's: it was forwarded, or someone else pays."""

    flat: str = Field(min_length=1, max_length=16)
    guests: int = Field(ge=1, le=50)
    name: str | None = Field(default=None, max_length=255)
    phone: str | None = Field(default=None, max_length=50)

    @field_validator("phone")
    @classmethod
    def _a_phone_number(cls, value: str | None) -> str | None:
        return full_phone(value) if value else None


class PublicStayQuote(BaseModel):
    """What a stay costs for the guests asked, as the booking counts it: extra guests
    above the flat's base and the best discount included."""

    nights: int
    total: float
    extra_guests: float = 0
    discount: float = 0
    # The code asked for, as stored, when it is in the total; what it took (inside discount).
    promo_code: str | None = None
    # "promo": the host's code; "day": a Day code; "friend": a guest's personal code, for a first
    # booking in Day only; "reward": the signed-in guest's rewards for friends.
    # The quote knows no phone: the booking checks that.
    promo_kind: str | None = None
    promo_discount: float = 0
    # Why the code takes nothing, the total then being without it: "unknown", "expired",
    # "unavailable" (used up, or used by this guest: one answer for both), "min_nights",
    # "dates", or "long_stay" (the long-stay discount is as big or bigger).
    promo_refusal: str | None = None
    promo_min_nights: int | None = None
    # Only for a guest signed in to the cabinet; absent for everyone else. How many rewards for
    # friends the guest has, null at a host that does not accept invited guests; and how many
    # the price asked with rewards=true takes (promo_kind is then "reward", promo_code null).
    rewards_available: int | None = None
    rewards_used: int | None = None


class PublicStayBook(BaseModel):
    """A guest books the flat from its own page, by the night: hours are the host's to sell
    (the owner's decision of 27 Nov 2026), so "hourly" is refused here."""

    rental_mode: Literal["daily"] = "daily"
    check_in: date
    check_out: date
    guests: int = Field(ge=1, le=50)
    name: str = Field(min_length=1, max_length=255)
    phone: str = Field(min_length=5, max_length=50)
    # A host's promo code, in any case. One that cannot be taken answers 422 ("promo_refused").
    promo: NamedPromoCode = None
    # The guest came from Day's catalogue; an old page that does not send it books as `site`.
    from_catalog: bool = False
    # The signed-in guest spends rewards for friends: as few as give the most. Refused with 422
    # "rewards_refused" (sign_in, other_number, not_accepted, none_left) or "rewards_with_promo",
    # never booked without them.
    use_rewards: bool = False
    # The company's services picked with the nights: one order on the new booking. A service
    # that cannot be had answers 409 ("service_unavailable") and nothing is booked.
    services: list[uuid.UUID] = Field(default_factory=list, max_length=20)

    @field_validator("phone")
    @classmethod
    def _a_phone_number(cls, value: str) -> str:
        return full_phone(value)

    @field_validator("services")
    @classmethod
    def _each_once(cls, value: list[uuid.UUID]) -> list[uuid.UUID]:
        return list(dict.fromkeys(value))



class PublicOfferBooking(BaseModel):
    """The link's booking as the guest sees it: which flat, until when the dates
    are held, the deposit to pay and the masked number the invoice goes to."""

    flat: str
    # pending: waiting for the deposit; confirmed: the dates are the guest's.
    status: str
    expires_at: datetime | None = None
    deposit: float | None = None
    phone: str
    guests: int
    # What the nights cost for the guests booked, paid before check-in; none when the flat has no price.
    total: float | None = None
    # The guest's own booking page, /g/<code>: only in the answer to the booking itself, to the
    # one who just made it, and only for a number the company did not know (or the offer's own):
    # the page shows the guest's name. Opening the offer link again does not give it.
    guest_code: str | None = None

    @classmethod
    def from_hold(cls, held: OfferBooking, *, with_page: bool = False) -> PublicOfferBooking:
        b = held.booking
        return cls(
            guest_code=b.guest_code if with_page and held.page_for_booker else None,
            flat=held.flat,
            status=b.status.value,
            expires_at=b.expires_at.replace(tzinfo=timezone.utc) if b.expires_at else None,
            deposit=float(held.deposit) if held.deposit is not None else None,
            phone=mask_phone(held.phone),
            guests=b.adults_count + b.children_count,
            total=float(b.total_price) if b.total_price and b.total_price > 0 else None,
        )


class PublicOfferResponse(BaseModel):
    """A guest's personal link: the first name and a masked phone, never more."""

    code: str
    guest: str | None = None
    phone: str
    check_in: date
    check_out: date
    nights: int
    # hourly: the stay is from starts_at to ends_at on check_in's day; nights is 0.
    rental_mode: str = "daily"
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    hours: int | None = None
    guests: int
    flats: list[PublicOfferFlat]
    booking: PublicOfferBooking | None = None
    company: PublicOfferCompany | None = None

    @classmethod
    def from_offer(cls, public: PublicOffer, held: OfferBooking | None = None) -> PublicOfferResponse:
        o = public.offer
        hourly = o.rental_mode == RentalMode.HOURLY
        return cls(
            code=o.code,
            guest=greeting(o.guest_name),
            phone=mask_phone(o.guest_phone),
            check_in=o.check_in,
            check_out=o.check_out,
            nights=0 if hourly else (o.check_out - o.check_in).days,
            rental_mode=o.rental_mode.value,
            starts_at=o.starts_at,
            ends_at=o.ends_at,
            # As the price counts them: a part of an hour is an hour.
            hours=math.ceil((o.ends_at - o.starts_at).total_seconds() / 3600) if hourly else None,
            guests=o.guests,
            flats=[
                PublicOfferFlat(
                    code=f.property.public_code,
                    name=f.property.name,
                    complex_name=f.property.complex_name,
                    rooms=f.property.rooms,
                    max_guests=f.property.max_guests,
                    area_total=f.property.area_total,
                    floor=f.property.floor,
                    photo=f.photo,
                    total=float(f.total) if f.total is not None else None,
                    free=f.free,
                    deposit=float(f.deposit) if f.deposit is not None else None,
                )
                for f in public.flats
            ],
            booking=PublicOfferBooking.from_hold(held) if held else None,
        )


class StayHereResponse(BaseModel):
    """Whether anyone stays in the flat now: the page offers "I am staying here" then."""

    staying: bool
    by_phone: bool
    mine: bool
    # The phones of the stays going on now, last 4 digits hidden: "+7 (702) 377 ****".
    hints: list[str] = Field(default_factory=list)


class StayKeyBody(BaseModel):
    """The last 4 digits of the phone on the booking, and the secret of the sticker in the flat."""

    digits: str = Field(pattern=r"^\d{4}$")
    key: str = Field(max_length=64)


class StayKeyResponse(BaseModel):
    """The guest's own page: /g/<guest_code>."""

    guest_code: str
