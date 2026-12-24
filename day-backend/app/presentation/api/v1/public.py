"""Pages for guests, opened by a link with no sign-in (no company in the request:
the code in the link is the key, and it names one flat of one company)."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.booking.create_booking import CreateBookingService
from app.application.booking.guest_checkout import GuestCheckoutService, NotStayingError
from app.application.booking.guest_hold import GuestHoldService, OfferBooking, OfferTakenError
from app.application.booking.guest_offers import OfferExpiredError
from app.application.booking.guest_panel import GuestPanelService
from app.application.booking.price_calculator import PriceCalculatorService
from app.application.booking.stay_key import NobodyStayingError, StayKeyService, WrongDigitsError
from app.application.inventory.guest_orders import (
    GuestOrderService,
    MinibarClosedError,
    OutOfStockError,
    TooManyOrdersError,
)
from app.application.inventory.guest_services import ServiceUnavailableError, StayServicesService
from app.application.promo.check_code import CheckPromoCodeService
from app.application.promo.rewards import RewardsService, price_with_rewards
from app.application.property.public_stay import GetPublicStayService
from app.config import settings
from app.domain.booking.exceptions import BookingOverlapError, PropertyBlockedError, StayRulesError
from app.domain.booking.value_objects import RentalMode
from app.domain.guest_app.entities import GuestAccount
from app.domain.inventory.entities import GuestOrder, ProductKind
from app.domain.messaging.value_objects import NotificationEvent
from app.domain.phone import phone_e164
from app.domain.promo.entities import PromoRefusedError, PromoTerms
from app.domain.promo.rewards import RewardsRefusedError, reward_terms
from app.domain.property.value_objects import PropertyStatus
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.infrastructure.database import get_session
from app.infrastructure.login_throttle import StayKeyThrottle, get_stay_key_throttle
from app.infrastructure.messaging.booking_notice import notify_guest_hold
from app.infrastructure.messaging.factory import build_notification_service
from app.infrastructure.repositories.booking import (
    SqlBookingAuditLogRepository,
    SqlBookingDepositRepository,
    SqlBookingPaymentRepository,
    SqlBookingRepository,
    SqlGuestOfferRepository,
    SqlGuestRepository,
)
from app.infrastructure.repositories.cleaning import SqlCleaningTaskRepository
from app.infrastructure.repositories.inventory import (
    SqlGuestOrderRepository,
    SqlProductRepository,
    SqlStockMovementRepository,
)
from app.infrastructure.repositories.leads import SqlBlacklistRepository
from app.infrastructure.repositories.promo import (
    SqlFriendCodeRepository,
    SqlPromoCodeRepository,
    SqlRewardRepository,
)
from app.infrastructure.repositories.property import (
    SqlAmenityRepository,
    SqlDayPriceRepository,
    SqlDiscountRuleRepository,
    SqlPricingConfigRepository,
    SqlPropertyFactRepository,
    SqlPropertyPhotoRepository,
    SqlPropertyRepository,
    SqlSeasonalPriceRepository,
)
from app.infrastructure.repositories.settings import SqlCompanySettingsRepository
from app.infrastructure.repositories.site import SqlCompanySiteRepository
from app.infrastructure.storage.s3 import signed_photo_url
from app.presentation.api.guest_deps import optional_guest
from app.presentation.api.v1.bookings import promo_refused
from app.presentation.api.v1.offers import offers_service
from app.presentation.schemas.guest_app import PublicConfig
from app.presentation.schemas.guest_orders import GuestOrderCreate, GuestOrderPlaced
from app.presentation.schemas.guest_panel import GuestPanelResponse, GuestServiceOffer
from app.presentation.schemas.public import (
    PublicOfferBook,
    PublicOfferBooking,
    PublicOfferCompany,
    PublicOfferResponse,
    PublicStayBook,
    PublicStayCompany,
    PublicStayQuote,
    PublicStayResponse,
    StayHereResponse,
    StayKeyBody,
    StayKeyResponse,
)

public_router = APIRouter(prefix="/public", tags=["public"])

# Two months on screen and a bit; more is a crawl, not a guest.
_MAX_NIGHTS = 120
_DEFAULT_NIGHTS = 62
# From yesterday (the server's day may lag the company's), two years ahead at most:
# the flat's past is its bookings, not a guest's business.
_HORIZON_DAYS = 730


@public_router.get("/config", response_model=PublicConfig)
async def public_config():
    """What the pages need to know of the server: the guests' bot to link to, None while it is off."""
    on = settings.GUEST_BOT_USERNAME and settings.GUEST_BOT_TOKEN
    return PublicConfig(guest_bot=settings.GUEST_BOT_USERNAME if on else None)


@public_router.get("/stays/{code}", response_model=PublicStayResponse)
async def public_stay(
    code: str,
    date_from: date | None = Query(None),
    date_to: date | None = Query(None),
    session: AsyncSession = Depends(get_session),
):
    """A flat's page for guests: the flat, its prices and its nights in [date_from, date_to)."""
    today = date.today()
    start = date_from or today
    if not today - timedelta(days=1) <= start <= today + timedelta(days=_HORIZON_DAYS):
        raise HTTPException(status_code=422, detail="date_from must be from today, within two years")
    end = date_to or start + timedelta(days=_DEFAULT_NIGHTS)
    if not 0 < (end - start).days <= _MAX_NIGHTS:
        raise HTTPException(status_code=422, detail=f"date_to must be after date_from, at most {_MAX_NIGHTS} nights")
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
    try:
        stay = await service.execute(code, start, end)
    except ValueError:
        # The same answer for a wrong code and a flat not on sale: the code is the key.
        raise HTTPException(status_code=404, detail="Not found")
    page = PublicStayResponse.from_stay(stay)
    site = await SqlCompanySiteRepository(session).get(stay.property.company_id)
    if site is not None:
        page.company = PublicStayCompany(
            slug=site.slug, title=site.title, logo_url=site.logo_url, accent_color=site.accent_color,
            whatsapp=site.whatsapp,
        )
    return page


@public_router.get("/offers/{code}", response_model=PublicOfferResponse)
async def public_offer(code: str, session: AsyncSession = Depends(get_session)):
    """A guest's personal link: the flats for the guest's dates, each with the stay's
    price and whether it is still free. 410 once the check-in day has passed."""
    try:
        offer = await offers_service(session).public(code)
    except OfferExpiredError:
        raise HTTPException(status_code=410, detail="Expired")
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found")
    page = PublicOfferResponse.from_offer(offer, await _holds(session).current(offer.offer))
    site = await SqlCompanySiteRepository(session).get(offer.offer.company_id)
    if site is not None:
        page.company = PublicOfferCompany(slug=site.slug, title=site.title, logo_url=site.logo_url)
    return page


def public_prices(session: AsyncSession) -> PriceCalculatorService:
    """The price a booking from a public page is made at: the guest is shown the same."""
    return PriceCalculatorService(
        SqlPricingConfigRepository(session),
        SqlSeasonalPriceRepository(session),
        SqlDiscountRuleRepository(session),
        SqlDayPriceRepository(session),
        SqlPropertyRepository(session),
        SqlCompanySettingsRepository(session),
    )


def _promo_checker(session: AsyncSession) -> CheckPromoCodeService:
    return CheckPromoCodeService(
        SqlPromoCodeRepository(session),
        SqlGuestRepository(session),
        SqlCompanySettingsRepository(session),
        SqlFriendCodeRepository(session),
    )


def _for_guest(error: PromoRefusedError) -> PromoRefusedError:
    """The refusal a guest on a public page reads: a code used up and a code this phone has
    used read the same, so an anonymous form cannot learn that a number has booked before."""
    return PromoRefusedError("unavailable") if error.reason in ("used_up", "guest_used") else error


def _holds(session: AsyncSession) -> GuestHoldService:
    bookings, guests = SqlBookingRepository(session), SqlGuestRepository(session)
    properties, pricing = SqlPropertyRepository(session), SqlPricingConfigRepository(session)
    prices = public_prices(session)
    audit, settings_repo = SqlBookingAuditLogRepository(session), SqlCompanySettingsRepository(session)
    return GuestHoldService(
        SqlGuestOfferRepository(session),
        properties,
        bookings,
        guests,
        pricing,
        SqlBookingDepositRepository(session),
        CreateBookingService(bookings, guests, properties, audit, prices, settings_repo, _promo_checker(session)),
        settings_repo,
        sites=SqlCompanySiteRepository(session),
        blacklist=SqlBlacklistRepository(session),
        rewards=RewardsService(SqlRewardRepository(session)),
    )


def rewards_refused(error: RewardsRefusedError) -> HTTPException:
    """Why a booking may not spend the guest's rewards; the page shows the booking was not made."""
    if error.reason == "with_promo":
        return HTTPException(status_code=422, detail={"code": "rewards_with_promo"})
    return HTTPException(status_code=422, detail={"code": "rewards_refused", "reason": error.reason})


@public_router.post("/offers/{code}/book", response_model=PublicOfferBooking, status_code=201)
async def book_from_offer(code: str, body: PublicOfferBook, session: AsyncSession = Depends(get_session)):
    """The guest books one flat of the link: the dates are held for 30 minutes and
    the host is asked to send a Kaspi invoice for the deposit. 409 while the link
    has a booking that holds its dates, or when the flat was taken meanwhile."""
    try:
        held = await _holds(session).book(code, flat=body.flat, guests=body.guests, name=body.name, phone=body.phone)
        await notify_guest_hold(
            session,
            held,
            SqlPropertyRepository(session),
            SqlCompanySettingsRepository(session),
        )
    except OfferExpiredError:
        await session.rollback()
        raise HTTPException(status_code=410, detail="Expired")
    except OfferTakenError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except (BookingOverlapError, PropertyBlockedError):
        await session.rollback()
        raise HTTPException(status_code=409, detail="The flat is taken for these dates")
    except StayRulesError as e:
        await session.rollback()
        raise HTTPException(status_code=422, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=404 if str(e) == "Not found" else 422, detail=str(e))
    await session.commit()
    return PublicOfferBooking.from_hold(held, with_page=True)


@public_router.post("/stays/{code}/book", response_model=PublicOfferBooking, status_code=201)
async def book_from_stay(
    code: str,
    body: PublicStayBook,
    session: AsyncSession = Depends(get_session),
    guest: GuestAccount | None = Depends(optional_guest),
):
    """The guest books the flat from its own page: the nights are held for 30 minutes and
    the host is asked for the Kaspi invoice. 409 when the dates were taken meanwhile or
    this phone holds a booking from a flat's page already.

    A guest signed in with Telegram who types their own number gets the booking page's code.
    The code is withheld from an anonymous form because anyone can type someone's number;
    here Telegram has proved the number is the guest's own. No token, a made-up or expired
    one, a host's token and another number all answer as an anonymous form does, and nothing
    else of the booking depends on the token."""
    try:
        held = await _holds(session).book_stay(
            code,
            check_in=body.check_in,
            check_out=body.check_out,
            guests=body.guests,
            name=body.name,
            phone=body.phone,
            promo=body.promo,
            from_catalog=body.from_catalog,
            page_for_booker=guest is not None and phone_e164(body.phone) == guest.phone,
            account=guest,
            use_rewards=body.use_rewards,
        )
        order = await _order_services(session, held, body.services) if body.services else None
        await notify_guest_hold(
            session, held, SqlPropertyRepository(session), SqlCompanySettingsRepository(session), order=order
        )
    except OfferTakenError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except (BookingOverlapError, PropertyBlockedError):
        await session.rollback()
        raise HTTPException(status_code=409, detail="The flat is taken for these dates")
    except StayRulesError as e:
        await session.rollback()
        raise HTTPException(status_code=422, detail=str(e))
    except PromoRefusedError as e:
        # Before ValueError, which it is.
        await session.rollback()
        raise promo_refused(_for_guest(e))
    except RewardsRefusedError as e:
        # Before ValueError, which it is too.
        await session.rollback()
        raise rewards_refused(e)
    except ServiceUnavailableError as e:
        # Never booked without what the guest picked: they book again without it.
        await session.rollback()
        raise service_unavailable(e)
    except (MinibarClosedError, OutOfStockError, TooManyOrdersError) as e:
        # Not for a new hold's services, kept off a 500 all the same.
        await session.rollback()
        raise HTTPException(status_code=422, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=404 if str(e) == "Not found" else 422, detail=str(e))
    await session.commit()
    return PublicOfferBooking.from_hold(held, with_page=True)


async def _order_services(session: AsyncSession, held: OfferBooking, services: list[uuid.UUID]) -> GuestOrder:
    """The services picked with the nights, one order on the new hold, paid the company's
    first way. The flat's company's active services only: `place` would take goods for
    a minibar order."""
    booking = held.booking
    offered = {
        p.id for p in await SqlProductRepository(session).list(booking.company_id)
        if p.kind == ProductKind.SERVICE and p.is_active
    }
    if not offered.issuperset(services):
        raise ValueError("No such service")
    placed = await guest_orders(session).place(booking.guest_code, [(s, 1) for s in services], None)
    return placed.order


def _stay_key(session: AsyncSession) -> StayKeyService:
    return StayKeyService(
        SqlPropertyRepository(session),
        SqlBookingRepository(session),
        SqlGuestRepository(session),
        SqlCompanySettingsRepository(session),
    )


@public_router.get("/stays/{code}/quote", response_model=PublicStayQuote, response_model_exclude_unset=True)
async def stay_quote(
    code: str,
    check_in: date = Query(),
    check_out: date = Query(),
    guests: int = Query(ge=1, le=50),
    promo: str | None = Query(None, max_length=64),
    rewards: bool = Query(False),
    session: AsyncSession = Depends(get_session),
    guest: GuestAccount | None = Depends(optional_guest),
):
    """What a stay by the night costs for this many guests, counted as the booking will be:
    extra guests and discounts included. The flat's page shows it before the guest books.
    promo: a host's code; one that cannot be taken never fails the quote, which then comes
    without it and says why.

    A signed-in guest also reads `rewards_available` (null at a host that does not accept
    invited guests); rewards=true prices the stay with them. No number is asked here: the
    booking checks the form's number against the account's again, as anyone may type another."""
    prop = await SqlPropertyRepository(session).get_by_public_code(code)
    if prop is None or prop.status != PropertyStatus.ACTIVE or prop.rental_mode == RentalMode.HOURLY:
        raise HTTPException(status_code=404, detail="Not found")
    if not (check_in < check_out <= check_in + timedelta(days=_MAX_NIGHTS)):
        raise HTTPException(status_code=422, detail=f"check_out must be after check_in, at most {_MAX_NIGHTS} nights")
    # Without a token not a key more than before: the reward fields are left out, not null.
    signed_in: dict = {}
    if guest is not None:
        company = await SqlCompanySettingsRepository(session).get_by_company(prop.company_id)
        available = None
        if company is not None and company.accepts_referrals:
            mine = await RewardsService(SqlRewardRepository(session)).rewards(
                guest.id, company.time_zone or DEFAULT_TIME_ZONE
            )
            available = mine.balance.available
        signed_in = {"rewards_available": available, "rewards_used": 0}
        if rewards and promo and promo.strip():
            raise rewards_refused(RewardsRefusedError("with_promo"))
        rewards = rewards and available is not None

    def price(terms: PromoTerms | None):
        return public_prices(session).calculate(prop.id, check_in, check_out, guests, 0, RentalMode.DAILY, promo=terms)

    found, refused = None, None
    if promo and promo.strip():
        # The flat's own company only; not locked: nothing is booked here. No phone: the
        # guest is not known yet, and the booking checks once per guest.
        try:
            found = await _promo_checker(session).execute(prop.company_id, promo, None, lock=False)
        except PromoRefusedError as e:
            refused = _for_guest(e).reason
    try:
        if guest is not None and rewards:
            quote, used = await price_with_rewards(price, signed_in["rewards_available"])
            signed_in["rewards_used"] = used
        else:
            quote = await price(found.terms if found else None)
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found")
    refused = refused or quote.promo_refusal
    used = signed_in.get("rewards_used", 0)
    taken = found.terms if found is not None else reward_terms(used) if used else None
    return PublicStayQuote(
        nights=quote.nights,
        total=float(quote.total),
        extra_guests=float(quote.extra_guest_surcharge),
        discount=float(quote.discount_amount),
        promo_code=found.code if found is not None and refused is None else None,
        promo_kind=taken.kind if taken is not None and refused is None else None,
        promo_discount=float(quote.promo_discount),
        promo_refusal=refused,
        promo_min_nights=found.min_nights if found is not None and refused == "min_nights" else None,
        **signed_in,
    )


@public_router.get("/stays/{code}/services", response_model=list[GuestServiceOffer])
async def stay_services(
    code: str,
    check_in: date = Query(),
    check_out: date = Query(),
    session: AsyncSession = Depends(get_session),
):
    """The company's services for such a stay, before booking: the price, the whole for
    these dates, and whether it can be had (too_late, taken). For a flat that books from
    its page only."""
    if not (check_in < check_out <= check_in + timedelta(days=_MAX_NIGHTS)):
        raise HTTPException(status_code=422, detail=f"check_out must be after check_in, at most {_MAX_NIGHTS} nights")
    service = StayServicesService(
        SqlPropertyRepository(session),
        SqlCompanySiteRepository(session),
        SqlCompanySettingsRepository(session),
        SqlProductRepository(session),
        SqlGuestOrderRepository(session),
    )
    try:
        offers = await service.execute(code, check_in, check_out)
    except LookupError:
        raise HTTPException(status_code=404, detail="Not found")
    return [GuestServiceOffer.from_offer(o) for o in offers]


@public_router.get("/stays/{code}/here", response_model=StayHereResponse)
async def stay_here(
    code: str,
    key: str = Query("", max_length=64),
    mine: str | None = Query(None, max_length=16),
    session: AsyncSession = Depends(get_session),
):
    """Whether anyone stays in the flat now, for the page opened from a tag or a QR code
    in the flat; key: the sticker's secret, without it nobody does; mine: the booking code
    this device remembers is one of them."""
    try:
        here = await _stay_key(session).here(code, key, mine)
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found")
    return StayHereResponse(staying=here.staying, by_phone=here.by_phone, mine=here.mine, hints=here.hints)


@public_router.post("/stays/{code}/here", response_model=StayKeyResponse)
async def stay_key(
    code: str,
    body: StayKeyBody,
    session: AsyncSession = Depends(get_session),
    throttle: StayKeyThrottle = Depends(get_stay_key_throttle),
):
    """The guest staying now opens their own page by the last 4 digits of their phone.
    A few wrong tries lock the flat for a while, the right digits included; so does
    Redis being down, as 4 digits cannot stand a guesser unbraked."""
    # By the secret too: tries without it never lock the page for the guest at the sticker.
    door = f"{code}:{body.key}"
    wait = throttle.attempt(door)
    if wait:
        return JSONResponse(status_code=429, content={"detail": "Too many tries"}, headers={"Retry-After": str(wait)})
    try:
        guest_code = await _stay_key(session).unlock(code, body.key, body.digits)
    except NobodyStayingError:
        raise HTTPException(status_code=409, detail="Nobody is staying now")
    except WrongDigitsError:
        raise HTTPException(status_code=403, detail="Wrong digits")
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found")
    throttle.succeeded(door)
    return StayKeyResponse(guest_code=guest_code)


@public_router.get("/guest/{code}", response_model=GuestPanelResponse)
async def guest_panel(code: str, session: AsyncSession = Depends(get_session)):
    """A guest's own page for their booking. How to get in (instructions, Wi-Fi,
    the flat's guest facts) only for a confirmed or checked-in stay paid in full;
    the path to the door without the full payment."""
    service = GuestPanelService(
        SqlBookingRepository(session),
        SqlBookingPaymentRepository(session),
        SqlGuestRepository(session),
        SqlPropertyRepository(session),
        SqlPropertyFactRepository(session),
        SqlCompanySiteRepository(session),
        SqlCompanySettingsRepository(session),
        SqlProductRepository(session),
        SqlGuestOrderRepository(session),
        photos=SqlPropertyPhotoRepository(session),
        deposits=SqlBookingDepositRepository(session),
    )
    try:
        panel = await service.execute(code)
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found")
    return GuestPanelResponse.from_panel(panel, sign=signed_photo_url)


@public_router.post("/guest/{code}/checked-out")
async def guest_checked_out(code: str, session: AsyncSession = Depends(get_session)):
    """The guest says they left: the host is told in the bot, and the flat gets a
    cleaning task if none is open. The booking's status stays the host's to change."""
    service = GuestCheckoutService(
        SqlBookingRepository(session),
        SqlGuestRepository(session),
        SqlPropertyRepository(session),
        SqlCleaningTaskRepository(session),
        SqlCompanySettingsRepository(session),
        audit=SqlBookingAuditLogRepository(session),
    )
    try:
        left = await service.execute(code)
        if left.first:
            await build_notification_service(session).notify_company(
                left.booking.company_id,
                NotificationEvent.GUEST_CHECKED_OUT,
                {
                    "property_name": left.flat_name or "—",
                    "guest_name": left.guest_name or "—",
                    "cleaning_created": left.cleaning_created,
                    "booking_id": str(left.booking.id),
                },
            )
    except LookupError:
        await session.rollback()
        raise HTTPException(status_code=404, detail="Not found")
    except NotStayingError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    await session.commit()
    return {"cleaning_created": left.cleaning_created}


def service_unavailable(error: ServiceUnavailableError) -> HTTPException:
    """409 that names the service and why it cannot be had; nothing was made."""
    detail = {"code": "service_unavailable", "reason": error.reason.value, "product_id": str(error.product_id)}
    return HTTPException(status_code=409, detail={**detail, "message": str(error)})


def guest_orders(session: AsyncSession) -> GuestOrderService:
    return GuestOrderService(
        SqlGuestOrderRepository(session),
        SqlProductRepository(session),
        SqlStockMovementRepository(session),
        SqlBookingRepository(session),
        SqlPropertyRepository(session),
        SqlCompanySiteRepository(session),
        SqlCompanySettingsRepository(session),
        SqlBookingAuditLogRepository(session),
    )


@public_router.post("/guest/{code}/orders", response_model=GuestOrderPlaced, status_code=201)
async def place_guest_order(code: str, body: GuestOrderCreate, session: AsyncSession = Depends(get_session)):
    """A minibar order from the guest's page, during the stay, or an order of services
    while the booking is live. The host is told in the bot; the answer holds the
    WhatsApp link with the order's text."""
    try:
        placed = await guest_orders(session).place(
            code,
            [(line.product_id, line.quantity) for line in body.items],
            body.note,
            body.language,
            billing=body.billing,
        )
        order = placed.order
        if not placed.repeated:
            await build_notification_service(session).notify_company(
                order.company_id,
                NotificationEvent.GUEST_ORDER,
                {
                    "number": order.number,
                    "kind": order.kind.value,
                    "property_name": placed.flat_name or "—",
                    "lines": [i.label for i in order.items],
                    "total": str(order.total),
                    "note": order.guest_note,
                    "billing": order.billing.value,
                    "order_id": str(order.id),
                },
            )
    except LookupError:
        await session.rollback()
        raise HTTPException(status_code=404, detail="Not found")
    except (MinibarClosedError, OutOfStockError) as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except ServiceUnavailableError as e:
        await session.rollback()
        raise service_unavailable(e)
    except TooManyOrdersError as e:
        await session.rollback()
        raise HTTPException(status_code=429, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=422, detail=str(e))
    await session.commit()
    return GuestOrderPlaced(number=order.number, total=float(order.total), whatsapp_url=placed.whatsapp_url)


@public_router.post("/guest/{code}/orders/{number}/cancel")
async def cancel_guest_order(code: str, number: int, session: AsyncSession = Depends(get_session)):
    """The guest calls off their own order while it is new or awaiting the invoice's
    payment and unpaid; 409 once it is paid or on its way. The host is told in the bot."""
    try:
        done = await guest_orders(session).cancel_by_guest(code, number)
        await build_notification_service(session).notify_company(
            done.order.company_id,
            NotificationEvent.GUEST_ORDER_CANCELLED,
            {"number": done.order.number, "property_name": done.flat_name or "—", "order_id": str(done.order.id)},
        )
    except LookupError:
        await session.rollback()
        raise HTTPException(status_code=404, detail="Not found")
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    await session.commit()
    return {"number": done.order.number, "status": done.order.status.value}
