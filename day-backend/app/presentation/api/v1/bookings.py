"""Booking API endpoints."""

from __future__ import annotations

import hashlib
import json
import logging
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.booking.booking_feed import BookingFeedService, FeedPosition
from app.application.booking.change_booking_status import ChangeBookingStatusService
from app.application.booking.check_availability import CheckAvailabilityService
from app.application.booking.create_booking import (
    CreateBookingInput,
    CreateBookingService,
)
from app.application.booking.get_booking import GetBookingService
from app.application.booking.get_gantt_data import GetGanttDataService
from app.application.booking.list_bookings import ListBookingsService
from app.application.booking.manage_deposits import ManageDepositsService
from app.application.booking.manage_payments import ManagePaymentsService
from app.application.booking.move_booking import MoveBookingService
from app.application.booking.price_calculator import PriceCalculatorService
from app.application.booking.stay_rules import company_day_utc, company_now
from app.application.booking.update_booking import (
    UpdateBookingInput,
    UpdateBookingService,
)
from app.application.booking.update_guest import (
    GuestNotFound,
    GuestPhoneTaken,
    UpdateGuestInput,
    UpdateGuestService,
)
from app.application.promo.check_code import CheckPromoCodeService
from app.config import settings
from app.domain.auth.permissions import Permission
from app.domain.booking.deposit_owed import deposit_owed, mode_deposit
from app.domain.booking.entities import Booking, BookingComment, BookingFile
from app.domain.booking.exceptions import (
    BookingOverlapError,
    DepositAlreadyOpenError,
    DepositNotFoundError,
    IdempotencyKeyReusedError,
    IdempotencyKeyTakenError,
    IdempotencyKeyVoidedError,
    PropertyBlockedError,
    StayRulesError,
)
from app.domain.booking.value_objects import BookingSource, BookingStatus, PaymentStatus, RentalMode
from app.domain.messaging.value_objects import NotificationEvent
from app.domain.phone import phone_digits
from app.domain.promo.entities import PromoRefusedError
from app.domain.property.value_objects import FactAudience
from app.domain.settings.entities import CompanySettings
from app.infrastructure.database import get_session
from app.infrastructure.messaging.booking_notice import notify_booking
from app.infrastructure.messaging.cleaning_notice import notify_cleaner
from app.infrastructure.repositories.agents import SqlAgentRepository
from app.infrastructure.repositories.auth import SqlUserRepository
from app.infrastructure.repositories.booking import (
    SqlBookingAuditLogRepository,
    SqlBookingCommentRepository,
    SqlBookingContractRepository,
    SqlBookingDepositRepository,
    SqlBookingFileRepository,
    SqlBookingPaymentRepository,
    SqlBookingRepository,
    SqlGuestRepository,
)
from app.infrastructure.repositories.cleaning import SqlCleaningTaskRepository
from app.infrastructure.repositories.inventory import SqlGuestOrderRepository
from app.infrastructure.repositories.promo import SqlFriendCodeRepository, SqlPromoCodeRepository
from app.infrastructure.repositories.property import (
    SqlDayPriceRepository,
    SqlDiscountRuleRepository,
    SqlPricingConfigRepository,
    SqlPropertyPhotoRepository,
    SqlPropertyRepository,
    SqlSeasonalPriceRepository,
)
from app.infrastructure.repositories.settings import SqlCompanySettingsRepository
from app.infrastructure.storage.s3 import (
    FileTooLargeError,
    delete_booking_file,
    deposit_photo_prefix,
    download_booking_file,
    signed_photo_url,
    upload_booking_file,
    upload_deposit_photo,
)
from app.presentation.api.deps import Principal, get_company_id, get_principal, get_user_id, require
from app.presentation.api.v1.properties import _sniff_photo
from app.presentation.schemas.booking import (
    AvailabilityResponse,
    AvailablePhotoResponse,
    AvailablePropertyResponse,
    BookingAuditLogResponse,
    BookingCommentCreate,
    BookingCommentResponse,
    BookingCreate,
    BookingDetailResponse,
    BookingFeedItem,
    BookingFeedResponse,
    BookingFileResponse,
    BookingKeyVoidResponse,
    BookingListResponse,
    BookingMove,
    BookingResponse,
    BookingStatusChange,
    BookingUpdate,
    BusyPropertyResponse,
    DepositAction,
    DepositCreate,
    DepositPhotoResponse,
    DepositResponse,
    GanttBlockResponse,
    GanttBookingResponse,
    GanttDataResponse,
    GanttDayPriceResponse,
    GanttPropertyResponse,
    GuestListResponse,
    GuestResponse,
    GuestUpdate,
    PaymentCreate,
    PaymentKeyVoidResponse,
    PaymentResponse,
    PriceCalculateRequest,
    PriceCalculateResponse,
    StayRuleBreachResponse,
    TodayBookingItem,
    TodayCheckResponse,
)

logger = logging.getLogger(__name__)

booking_router = APIRouter(prefix="/bookings", tags=["bookings"])
guest_router = APIRouter(prefix="/guests", tags=["guests"])
gantt_router = APIRouter(prefix="/gantt", tags=["gantt"])


# ---------- helpers ----------


def _repos(session: AsyncSession):
    return {
        "booking": SqlBookingRepository(session),
        "guest": SqlGuestRepository(session),
        "property": SqlPropertyRepository(session),
        "payment": SqlBookingPaymentRepository(session),
        # Minibar orders on the guest's tab: owed on top of the stay.
        "orders": SqlGuestOrderRepository(session),
        "deposit": SqlBookingDepositRepository(session),
        "file": SqlBookingFileRepository(session),
        "comment": SqlBookingCommentRepository(session),
        "contract": SqlBookingContractRepository(session),
        "audit": SqlBookingAuditLogRepository(session),
        "pricing": SqlPricingConfigRepository(session),
        "seasonal": SqlSeasonalPriceRepository(session),
        "discount": SqlDiscountRuleRepository(session),
        "day_price": SqlDayPriceRepository(session),
        "settings": SqlCompanySettingsRepository(session),
        "photo": SqlPropertyPhotoRepository(session),
    }


def _utcnow() -> datetime:
    return datetime.utcnow()


def _naive_utc(value: datetime) -> datetime:
    """Day stores instants as naive UTC; a naive input is taken to be UTC."""
    if value.tzinfo is None:
        return value
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _request_hash(body) -> str:
    """What an Idempotency-Key retry must repeat: the body, defaults filled in.

    Not override_rules: a request refused for the rules made nothing, and a key
    saved before the flag existed must still match its retry. No agent is left
    out too: a key saved before agents existed must still match its retry, and
    so is no price of one's own, nor a promo code, nor a door code, for a key saved
    before any of them could be sent.
    """
    dump = body.model_dump(mode="json", exclude={"override_rules"})
    for optional in ("agent_id", "total_price", "promo_code", "door_code"):
        if dump.get(optional) is None:
            dump.pop(optional, None)
    return hashlib.sha256(json.dumps(dump, sort_keys=True).encode()).hexdigest()


def _price_calculator(repos):
    return PriceCalculatorService(
        repos["pricing"], repos["seasonal"], repos["discount"], repos["day_price"], repos["property"], repos["settings"]
    )


def _promo_checker(session: AsyncSession, repos) -> CheckPromoCodeService:
    return CheckPromoCodeService(
        SqlPromoCodeRepository(session), repos["guest"], repos["settings"], SqlFriendCodeRepository(session)
    )


def _to_booking_response(
    b,
    guest_name: str | None = None,
    guest_phone: str | None = None,
    property_name: str | None = None,
    property_internal_name: str | None = None,
    paid_amount: Decimal | None = None,
    orders_due: Decimal | None = None,
    deposit_owed: Decimal | None = None,
    with_link: bool = False,
    with_door_code: bool = False,
) -> BookingResponse:
    return BookingResponse(
        id=b.id,
        company_id=b.company_id,
        property_id=b.property_id,
        guest_id=b.guest_id,
        group_booking_id=b.group_booking_id,
        check_in=b.check_in,
        check_out=b.check_out,
        rental_mode=b.rental_mode,
        source=b.source,
        status=b.status,
        gantt_color=b.gantt_color,
        gantt_icon=b.gantt_icon,
        total_price=b.total_price,
        calculated_price=b.calculated_price,
        paid_amount=paid_amount if paid_amount is not None else Decimal("0"),
        orders_due=orders_due if orders_due is not None else Decimal("0"),
        deposit_owed=deposit_owed if deposit_owed is not None else Decimal("0"),
        adults_count=b.adults_count,
        children_count=b.children_count,
        notes=b.notes,
        guest_name=guest_name,
        guest_phone=guest_phone,
        property_name=property_name,
        property_internal_name=property_internal_name,
        external_id=b.external_id,
        agent_id=b.agent_id,
        expires_at=b.expires_at.replace(tzinfo=timezone.utc) if b.expires_at else None,
        overbooking=b.overbooking,
        guest_url=guest_url(b) if with_link else None,
        door_code=b.door_code if with_door_code else None,
        promo_code=b.promo_terms.code or None if b.promo_terms else None,
        promo_kind=b.promo_terms.kind if b.promo_terms else None,
        promo_discount=b.promo_discount,
        created_at=b.created_at,
        updated_at=b.updated_at,
    )


def guest_url(b) -> str | None:
    """The guest's own page for the booking (/g/<code>)."""
    return f"{settings.PUBLIC_APP_URL.rstrip('/')}/g/{b.guest_code}" if b.guest_code else None


def _may_see_secrets(principal: Principal) -> bool:
    return Permission.PROPERTY_SECRETS_READ in principal.permissions


def _need_secrets_for_door_code(principal: Principal) -> None:
    """Setting a door code takes the permission that shows it: nothing is changed without it."""
    if not _may_see_secrets(principal):
        raise HTTPException(status_code=403, detail="A door code needs the permission to see secrets")


def _shows_link(principal: Principal) -> bool:
    """The guest's page shows the door code once the stay is paid: its link goes
    to those who may hand codes to guests, as the check-in instructions do."""
    return Permission.PROPERTY_SECRETS_READ in principal.permissions


def _public_file_url(url: str) -> str:
    if not url:
        return url

    if settings.S3_PUBLIC_ENDPOINT:
        base = settings.S3_PUBLIC_ENDPOINT.rstrip("/")
        path = urlparse(url).path
        return f"{base}{path}"

    parsed = urlparse(url)
    if parsed.hostname == "minio" and parsed.port == 9000:
        return parsed._replace(netloc="localhost:9000").geturl()

    return url


def _to_file_response(f: BookingFile) -> BookingFileResponse:
    return BookingFileResponse(
        id=f.id,
        booking_id=f.booking_id,
        file_url=_public_file_url(f.file_url),
        file_name=f.file_name,
        file_type=f.file_type,
        created_at=f.created_at,
    )


def _content_disposition(filename: str) -> str:
    safe = re.sub(r'[\x00-\x1f\x7f"]+', "", filename).strip()
    if not safe:
        safe = "download"
    fallback = safe.encode("ascii", "ignore").decode("ascii")
    if not fallback:
        fallback = "download"
    encoded = quote(safe)
    return f'attachment; filename="{fallback}"; filename*=UTF-8\'\'{encoded}'


# ---------- Booking CRUD ----------


def _stay_rules_refused(error: StayRulesError) -> HTTPException:
    """422 that names every broken rule: the client shows them and may send the
    same request again with override_rules once the operator confirms."""
    return HTTPException(
        status_code=422,
        detail={
            "code": "stay_rules",
            "message": str(error),
            "breaches": [{"rule": b.rule, "limit": b.limit, "actual": b.actual} for b in error.breaches],
        },
    )


def promo_refused(error: PromoRefusedError) -> HTTPException:
    """422 that says why the code cannot go on the booking; nothing was made."""
    detail = {"code": "promo_refused", "reason": error.reason, "message": str(error)}
    if error.reason == "min_nights":
        detail["min_nights"] = error.min_nights
    return HTTPException(status_code=422, detail=detail)


async def _notify_booking(
    session: AsyncSession,
    company_id: uuid.UUID,
    event: NotificationEvent,
    booking,
    repos: dict,
) -> None:
    await notify_booking(session, company_id, event, booking, repos["property"], repos["guest"])


async def _check_agent(session: AsyncSession, company_id: uuid.UUID, agent_id: uuid.UUID | None) -> None:
    """A booking names an agent of its own company only; another's answers as none."""
    if agent_id is not None and await SqlAgentRepository(session).get(company_id, agent_id) is None:
        raise HTTPException(status_code=422, detail="No such agent in the company")


@booking_router.post(
    "",
    response_model=BookingResponse,
    status_code=201,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def create_booking(
    body: BookingCreate,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", min_length=1, max_length=255),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
    principal: Principal = Depends(get_principal),
):
    """Create a pending booking.

    With an `Idempotency-Key` header a retry of the same request answers 200
    with the booking the first one made (header `Idempotent-Replayed: true`),
    and the same key with a different body answers 422.
    """
    await _check_agent(session, company_id, body.agent_id)
    if body.door_code is not None:
        _need_secrets_for_door_code(principal)
    repos = _repos(session)
    svc = CreateBookingService(
        repos["booking"],
        repos["guest"],
        repos["property"],
        repos["audit"],
        _price_calculator(repos),
        repos["settings"],
        _promo_checker(session, repos),
    )
    request_hash = _request_hash(body) if idempotency_key else None

    async def replayed() -> BookingResponse | None:
        if not idempotency_key:
            return None
        try:
            booking = await svc.replay(company_id, idempotency_key, request_hash)
        except IdempotencyKeyReusedError as e:
            raise HTTPException(status_code=422, detail=str(e))
        except IdempotencyKeyVoidedError as e:
            raise HTTPException(status_code=409, detail=str(e))
        if booking is None:
            return None
        response.status_code = 200
        response.headers["Idempotent-Replayed"] = "true"
        return _to_booking_response(
            booking, with_link=_shows_link(principal), with_door_code=_may_see_secrets(principal)
        )

    if (answer := await replayed()) is not None:
        return answer
    try:
        result = await svc.execute(
            CreateBookingInput(
                company_id=company_id,
                property_id=body.property_id,
                guest_name=body.guest_name,
                guest_phone=body.guest_phone,
                guest_email=body.guest_email,
                check_in=body.check_in,
                check_out=body.check_out,
                rental_mode=body.rental_mode,
                source=body.source,
                adults_count=body.adults_count,
                children_count=body.children_count,
                gantt_color=body.gantt_color,
                notes=body.notes,
                door_code=body.door_code,
                changed_by=user_id,
                external_id=body.external_id,
                agent_id=body.agent_id,
                idempotency_key=idempotency_key,
                idempotency_hash=request_hash,
                expires_at=_naive_utc(body.expires_at) if body.expires_at else None,
                override_rules=body.override_rules,
                total_price=body.total_price,
                promo_code=body.promo_code,
            )
        )
        await _notify_booking(session, company_id, NotificationEvent.BOOKING_CREATED, result, repos)
        await session.commit()
        return _to_booking_response(
            result, with_link=_shows_link(principal), with_door_code=_may_see_secrets(principal)
        )
    except (BookingOverlapError, IdempotencyKeyTakenError) as e:
        await session.rollback()
        # A request with the same key may have committed while this one ran;
        # then this one is its retry and gets the same answer.
        if (answer := await replayed()) is not None:
            return answer
        raise HTTPException(status_code=409, detail=str(e) or "Conflict")
    except StayRulesError as e:
        await session.rollback()
        raise _stay_rules_refused(e)
    except PromoRefusedError as e:
        await session.rollback()
        raise promo_refused(e)
    except PropertyBlockedError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@booking_router.post(
    "/idempotency-key/void",
    response_model=BookingKeyVoidResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def void_booking_key(
    key: str = Header(alias="Idempotency-Key", min_length=1, max_length=255),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """Settle a create whose answer was lost; the key goes in the same header as on POST /bookings.

    Answers with the booking the Idempotency-Key made, or closes the key: a
    request with it still on its way then gets 409 and makes nothing. Waits for
    a request with the key that is running. Only after `voided: true` may the
    client book the same stay under a new key.
    """
    repos = _repos(session)
    svc = CreateBookingService(
        repos["booking"],
        repos["guest"],
        repos["property"],
        repos["audit"],
        _price_calculator(repos),
    )
    booking = await svc.void(company_id, key)
    await session.commit()
    if booking is not None:
        return BookingKeyVoidResponse(voided=False, booking=_to_booking_response(booking))
    return BookingKeyVoidResponse(voided=True)


async def _listed(repos, company_id: uuid.UUID, bookings, principal: Principal) -> list[BookingResponse]:
    """Bookings as the list shows them: guest and property names, plus what has been received —
    one aggregate query for all of them rather than one per booking. A guest or a property is read
    once however many bookings name it (one read per guest: a batch read would be the next step)."""
    paid = await repos["payment"].sum_paid_by_bookings([b.id for b in bookings])
    due = await repos["orders"].due_by_bookings(company_id, [b.id for b in bookings])
    owed = await _deposits_owed(repos, bookings)
    guests: dict = {}
    props: dict = {}
    items = []
    for b in bookings:
        if b.guest_id not in guests:
            guests[b.guest_id] = await repos["guest"].get_by_id(b.guest_id)
        if b.property_id not in props:
            props[b.property_id] = await repos["property"].get_by_id(b.property_id)
        guest, prop = guests[b.guest_id], props[b.property_id]
        items.append(
            _to_booking_response(
                b,
                guest_name=guest.name if guest else None,
                guest_phone=guest.phone if guest else None,
                property_name=prop.name if prop else None,
                property_internal_name=prop.internal_name if prop else None,
                paid_amount=paid.get(b.id),
                orders_due=due.get(b.id),
                deposit_owed=owed[b.id],
                with_link=_shows_link(principal),
            )
        )
    return items


async def _deposits_owed(repos, bookings) -> dict[uuid.UUID, Decimal]:
    """Each booking's deposit still to come: one read for the deposits, one per flat for its prices."""
    statuses = await repos["deposit"].statuses_by_bookings([b.id for b in bookings])
    pricing: dict = {}
    for b in bookings:
        if b.property_id not in pricing:
            pricing[b.property_id] = await repos["pricing"].get_by_property(b.property_id)
    return {b.id: deposit_owed(b, pricing[b.property_id], statuses.get(b.id, [])) for b in bookings}


# More than this asks for a narrower filter: the answer is one read, kept in memory.
EXPORT_MAX = 10_000


@booking_router.get(
    "/export",
    response_model=list[BookingResponse],
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def export_bookings(
    status: BookingStatus | None = None,
    property_id: uuid.UUID | None = None,
    source: BookingSource | None = None,
    search: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    agent_id: uuid.UUID | None = None,
    created_from: date | None = None,
    created_to: date | None = None,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    """Every booking the list finds with these filters, in one read: an export put together from
    pages could repeat a stay or miss one while bookings change between the pages."""
    repos = _repos(session)
    found = await repos["booking"].list_by_company(
        company_id,
        offset=0,
        limit=EXPORT_MAX + 1,
        status=status,
        property_id=property_id,
        source=source,
        search=search,
        date_from=date_from,
        date_to=date_to,
        agent_id=agent_id,
        created_from=created_from,
        created_to=created_to,
    )
    if len(found) > EXPORT_MAX:
        raise HTTPException(status_code=422, detail=f"More than {EXPORT_MAX} bookings: narrow the filter")
    return await _listed(repos, company_id, found, principal)


@booking_router.get("", response_model=BookingListResponse, dependencies=[Depends(require(Permission.BOOKINGS_READ))])
async def list_bookings(
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=50, ge=1, le=100),
    status: BookingStatus | None = None,
    property_id: uuid.UUID | None = None,
    source: BookingSource | None = None,
    search: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    # The bookings an agent brought: what their commission is paid for.
    agent_id: uuid.UUID | None = None,
    # The days the booking was made on (UTC), both whole: what was sold in a period.
    created_from: date | None = None,
    created_to: date | None = None,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    repos = _repos(session)
    svc = ListBookingsService(repos["booking"])
    offset = (page - 1) * per_page
    result = await svc.execute(
        company_id,
        offset=offset,
        limit=per_page,
        status=status,
        property_id=property_id,
        source=source,
        search=search,
        date_from=date_from,
        date_to=date_to,
        agent_id=agent_id,
        created_from=created_from,
        created_to=created_to,
    )

    items = await _listed(repos, company_id, result.items, principal)

    pages = (result.total + per_page - 1) // per_page if result.total > 0 else 1
    return BookingListResponse(
        items=items,
        total=result.total,
        page=page,
        per_page=per_page,
        pages=pages,
    )


@booking_router.get(
    "/feed",
    response_model=BookingFeedResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def booking_feed(
    updated_since: datetime | None = None,
    cursor: str | None = None,
    limit: int = Query(default=100, ge=1, le=200),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    """Every change to the company's bookings, oldest first, cancelled ones included.

    Start with `updated_since` (or nothing, for the whole history), then pass
    back `next_cursor` from each answer. A booking appears again every time it
    changes. Changes show up about 30 s after they happen.
    """
    if updated_since is not None and cursor is not None:
        raise HTTPException(status_code=400, detail="Pass updated_since or cursor, not both")
    after = None
    if cursor is not None:
        try:
            after = FeedPosition.decode(cursor)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    elif updated_since is not None:
        after = FeedPosition.since(_naive_utc(updated_since))

    repos = _repos(session)
    page = await BookingFeedService(repos["booking"]).execute(
        company_id, after=after, limit=limit, now=_utcnow()
    )

    company_settings = await repos["settings"].get_by_company(company_id) or CompanySettings()
    paid = await repos["payment"].sum_paid_by_bookings([b.id for b in page.items])
    # A page usually holds a few properties and guests many times over.
    guests: dict = {}
    props: dict = {}
    items = []
    for b in page.items:
        if b.guest_id not in guests:
            guests[b.guest_id] = await repos["guest"].get_by_id(b.guest_id)
        if b.property_id not in props:
            props[b.property_id] = await repos["property"].get_by_id(b.property_id)
        guest, prop = guests[b.guest_id], props[b.property_id]
        phone = guest.phone if guest else None
        items.append(
            BookingFeedItem(
                id=b.id,
                property_id=b.property_id,
                property_name=prop.name if prop else None,
                guest_id=b.guest_id,
                guest_name=guest.name if guest else None,
                guest_phone=phone,
                guest_phone_e164=phone_digits(phone),
                check_in=b.check_in,
                check_out=b.check_out,
                rental_mode=b.rental_mode,
                status=b.status,
                source=b.source,
                total_price=b.total_price,
                paid_amount=paid.get(b.id, Decimal("0")),
                adults_count=b.adults_count,
                children_count=b.children_count,
                external_id=b.external_id,
                expires_at=b.expires_at.replace(tzinfo=timezone.utc) if b.expires_at else None,
                overbooking=b.overbooking,
                guest_url=guest_url(b) if _shows_link(principal) else None,
                promo_code=b.promo_terms.code or None if b.promo_terms else None,
                promo_kind=b.promo_terms.kind if b.promo_terms else None,
                promo_discount=b.promo_discount,
                created_at=b.created_at.replace(tzinfo=timezone.utc),
                updated_at=b.updated_at.replace(tzinfo=timezone.utc),
            )
        )

    return BookingFeedResponse(
        items=items,
        next_cursor=page.next_position.encode(),
        has_more=page.has_more,
        currency=company_settings.default_currency.value,
        time_zone=company_settings.time_zone,
    )


@booking_router.get(
    "/today",
    response_model=TodayCheckResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def get_today(
    date_value: date | None = Query(default=None, alias="date"),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    repos = _repos(session)
    today = date_value or (await company_now(repos["settings"], company_id)).date()
    yesterday = today - timedelta(days=1)
    tomorrow = today + timedelta(days=1)

    # Include yesterday->tomorrow overlap so check_out == today is not dropped
    # by half-open interval logic in list_by_company_date_range.
    all_bookings = await repos["booking"].list_by_company_date_range(
        company_id,
        yesterday,
        tomorrow,
    )

    ended = await repos["booking"].list_ended_owing(
        company_id, today, await repos["orders"].booking_ids_with_due(company_id)
    )
    unclosed = await repos["booking"].list_unclosed(company_id, today)

    check_ins = []
    check_outs = []
    in_house = []

    ids = list({b.id for b in [*all_bookings, *ended, *unclosed]})
    paid = await repos["payment"].sum_paid_by_bookings(ids)
    due = await repos["orders"].due_by_bookings(company_id, ids)
    owed = await _deposits_owed(repos, list({b.id: b for b in [*all_bookings, *ended, *unclosed]}.values()))

    async def row(b: Booking) -> TodayBookingItem:
        guest = await repos["guest"].get_by_id(b.guest_id)
        prop = await repos["property"].get_by_id(b.property_id)
        return TodayBookingItem(
            **_to_booking_response(
                b,
                guest_name=guest.name if guest else None,
                guest_phone=guest.phone if guest else None,
                property_name=prop.name if prop else None,
                property_internal_name=prop.internal_name if prop else None,
                paid_amount=paid.get(b.id),
                orders_due=due.get(b.id),
                deposit_owed=owed[b.id],
            ).model_dump(),
            property_status=prop.status if prop else None,
        )

    for b in all_bookings:
        item = await row(b)
        # check_in/check_out are datetimes; compare on their calendar date.
        check_in_date = b.check_in.date() if b.check_in is not None else None
        check_out_date = b.check_out.date() if b.check_out is not None else None
        if (
            check_in_date == today
            and b.status in {BookingStatus.PENDING, BookingStatus.CONFIRMED}
        ):
            check_ins.append(item)
        # A guest who has already left stays here: their flat still needs a cleaning.
        if check_out_date == today and b.status in {
            BookingStatus.CONFIRMED,
            BookingStatus.CHECKED_IN,
            BookingStatus.CHECKED_OUT,
        }:
            check_outs.append(item)
        if (
            b.status == BookingStatus.CHECKED_IN
            and check_in_date is not None
            and check_out_date is not None
            and check_in_date <= today
            # Hours end the day they are sold: the guest is in until then.
            and (today < check_out_date or (today == check_out_date and b.rental_mode == RentalMode.HOURLY))
        ):
            in_house.append(item)

    received_today = None
    if Permission.ANALYTICS_READ in principal.permissions:
        start, end = await company_day_utc(repos["settings"], company_id, today)
        received_today = await repos["payment"].sum_received_between(company_id, start, end)

    return TodayCheckResponse(
        check_ins=check_ins,
        check_outs=check_outs,
        in_house=in_house,
        past_debts=[await row(b) for b in ended],
        unclosed=[await row(b) for b in unclosed],
        received_today=received_today,
    )


@booking_router.get(
    "/{booking_id:uuid}",
    response_model=BookingDetailResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def get_booking(
    booking_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    principal: Principal = Depends(get_principal),
):
    repos = _repos(session)
    svc = GetBookingService(
        repos["booking"],
        repos["guest"],
        repos["property"],
        repos["payment"],
        repos["deposit"],
        repos["file"],
        repos["comment"],
        repos["contract"],
        repos["audit"],
        SqlUserRepository(session),
    )
    try:
        detail = await svc.execute(booking_id, company_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Booking not found")

    return BookingDetailResponse(
        booking=_to_booking_response(
            detail.booking,
            guest_name=detail.guest.name if detail.guest else None,
            guest_phone=detail.guest.phone if detail.guest else None,
            property_name=detail.property_name,
            property_internal_name=detail.property_internal_name,
            orders_due=(await repos["orders"].due_by_bookings(company_id, [booking_id])).get(booking_id),
            deposit_owed=deposit_owed(
                detail.booking,
                await repos["pricing"].get_by_property(detail.booking.property_id),
                [d.status for d in detail.deposits],
            ),
            with_link=_shows_link(principal),
            with_door_code=_may_see_secrets(principal),
        ),
        guest=GuestResponse.model_validate(detail.guest, from_attributes=True) if detail.guest else None,
        payments=[PaymentResponse.model_validate(p, from_attributes=True) for p in detail.payments],
        deposits=[_deposit_response(d) for d in detail.deposits],
        files=[_to_file_response(f) for f in detail.files],
        comments=[BookingCommentResponse.model_validate(c, from_attributes=True) for c in detail.comments],
        audit_logs=[BookingAuditLogResponse.model_validate(a, from_attributes=True) for a in detail.audit_logs],
        guest_stays=detail.guest_stays,
        people=detail.people,
    )


@booking_router.patch(
    "/{booking_id:uuid}",
    response_model=BookingResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def update_booking(
    booking_id: uuid.UUID,
    body: BookingUpdate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
    principal: Principal = Depends(get_principal),
):
    repos = _repos(session)
    svc = UpdateBookingService(
        repos["booking"],
        repos["property"],
        repos["audit"],
        _price_calculator(repos),
        repos["settings"],
        SqlCleaningTaskRepository(session),
        lambda task: notify_cleaner(session, task, repos["property"], NotificationEvent.CLEANING_MOVED),
    )

    provided = body.model_dump(exclude_unset=True)
    if "door_code" in provided:
        _need_secrets_for_door_code(principal)
    await _check_agent(session, company_id, provided.get("agent_id"))
    inp = UpdateBookingInput(booking_id=booking_id, company_id=company_id, changed_by=user_id)
    for field_name, value in provided.items():
        if field_name == "expires_at" and value is not None:
            value = _naive_utc(value)
        setattr(inp, field_name, value)

    try:
        result = await svc.execute(inp)
        await session.commit()
        return _to_booking_response(result, with_door_code=_may_see_secrets(principal))
    except BookingOverlapError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except StayRulesError as e:
        await session.rollback()
        raise _stay_rules_refused(e)
    except PropertyBlockedError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@booking_router.post(
    "/{booking_id:uuid}/status",
    response_model=BookingResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def change_booking_status(
    booking_id: uuid.UUID,
    body: BookingStatusChange,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
    principal: Principal = Depends(get_principal),
):
    repos = _repos(session)
    svc = ChangeBookingStatusService(
        repos["booking"],
        repos["audit"],
        task_repo=SqlCleaningTaskRepository(session),
        property_repo=repos["property"],
        settings_repo=repos["settings"],
    )
    try:
        result = await svc.execute(booking_id, company_id, body.target_status, changed_by=user_id)
        if body.target_status == BookingStatus.CANCELLED:
            await _notify_booking(
                session, company_id, NotificationEvent.BOOKING_CANCELLED, result, repos
            )
        await session.commit()
        return _to_booking_response(result, with_door_code=_may_see_secrets(principal))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@booking_router.post(
    "/{booking_id:uuid}/move",
    response_model=BookingResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def move_booking(
    booking_id: uuid.UUID,
    body: BookingMove,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
):
    repos = _repos(session)
    svc = MoveBookingService(repos["booking"], repos["property"], repos["audit"], repos["settings"])
    try:
        result = await svc.execute(
            booking_id, company_id, body.target_property_id, changed_by=user_id, override_rules=body.override_rules
        )
        await session.commit()
        return _to_booking_response(result)
    except BookingOverlapError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except StayRulesError as e:
        await session.rollback()
        raise _stay_rules_refused(e)
    except PropertyBlockedError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(e))


# ---------- Price Calculator ----------


@booking_router.get(
    "/availability",
    response_model=AvailabilityResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def get_availability(
    check_in: datetime = Query(...),
    check_out: datetime = Query(...),
    adults_count: int = Query(default=1, ge=1),
    children_count: int = Query(default=0, ge=0),
    rental_mode: RentalMode = Query(default=RentalMode.DAILY),
    include_rule_breaches: bool = Query(default=False),
    include_busy: bool = Query(default=False),
    source: BookingSource | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """Properties free for the period, cheapest first, with a quote each.

    Used by the Mini App and the bots, and available to any integration holding
    a `bookings:read` key. Only what booking would accept: a flat whose stay rules
    the stay breaks is left out, unless include_rule_breaches asks for it with
    the rules (an operator may book it by confirming). include_busy adds the flats
    taken then, each with when that ends (the Mini App's "busy until").
    """
    repos = _repos(session)
    svc = CheckAvailabilityService(repos["property"], repos["booking"], _price_calculator(repos), repos["settings"])
    try:
        available, busy = await svc.search(
            company_id,
            check_in,
            check_out,
            adults_count=adults_count,
            children_count=children_count,
            rental_mode=rental_mode,
            with_rule_breaches=include_rule_breaches,
            source=source.value if source else None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    # One query per free flat, one after another: a session runs one statement at a time.
    photos = [await repos["photo"].list_by_property(item.property.id) for item in available]
    deposits = [
        mode_deposit(await repos["pricing"].get_by_property(item.property.id), rental_mode) for item in available
    ]
    return AvailabilityResponse(
        check_in=check_in,
        check_out=check_out,
        rental_mode=rental_mode,
        items=[
            AvailablePropertyResponse(
                property_id=item.property.id,
                name=item.property.name,
                internal_name=item.property.internal_name,
                rental_mode=item.property.rental_mode,
                rooms=item.property.rooms,
                beds=item.property.beds,
                max_guests=item.property.max_guests,
                bathrooms=item.property.bathrooms,
                total_price=item.total_price,
                price_error=item.price_error,
                tariff=item.tariff,
                tariff_reason=item.tariff_reason,
                tariff_check_out=item.tariff_check_out,
                check_in=item.check_in,
                check_out=item.check_out,
                photos=[
                    AvailablePhotoResponse(url=p.url, caption=p.caption, is_cover=p.is_cover, sort_order=p.sort_order)
                    for p in sorted(flat_photos, key=lambda p: (not p.is_cover, p.sort_order))
                    # Offered to people who have not booked: never a check-in photo.
                    if p.audience != FactAudience.GUEST
                ],
                rule_breaches=[
                    StayRuleBreachResponse(rule=b.rule, limit=b.limit, actual=b.actual) for b in item.rule_breaches
                ],
                position=item.property.position,
                deposit=deposit,
            )
            for item, flat_photos, deposit in zip(available, photos, deposits)
        ],
        busy=[
            BusyPropertyResponse(
                property_id=flat.property.id,
                name=flat.property.name,
                internal_name=flat.property.internal_name,
                position=flat.property.position,
                busy_until=flat.until,
            )
            for flat in busy
        ]
        if include_busy
        else [],
    )


@booking_router.post(
    "/calculate-price",
    response_model=PriceCalculateResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def calculate_price(
    body: PriceCalculateRequest,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    prop = await repos["property"].get_by_id(body.property_id)
    if prop is None or prop.company_id != company_id:
        raise HTTPException(status_code=404, detail="Property not found")
    calc = _price_calculator(repos)
    # A refused code answers the price without it and says why: the CRM asks with the code
    # a guest named. Not locked: nothing is booked here.
    promo, refused = None, None
    terms = None
    if body.booking_id is not None:
        booking = await repos["booking"].get_by_id(body.booking_id)
        if booking is None or booking.company_id != company_id:
            raise HTTPException(status_code=404, detail="Booking not found")
        terms = booking.promo_terms
    elif body.promo_code is not None:
        try:
            promo = await _promo_checker(session, repos).execute(
                company_id, body.promo_code, body.guest_phone, lock=False
            )
        except PromoRefusedError as e:
            refused = e.reason
    try:
        result = await calc.calculate(
            body.property_id,
            body.check_in,
            body.check_out,
            body.adults_count,
            body.children_count,
            body.rental_mode,
            promo=promo.terms if promo else terms,
        )
        refused = refused or result.promo_refusal
        used = promo.terms if promo else terms
        return PriceCalculateResponse(
            nights=result.nights,
            hours=result.units if result.unit_label == "hours" else 0,
            unit_label=result.unit_label,
            base_total=result.base_total,
            weekend_surcharge=result.weekend_surcharge,
            seasonal_adjustment=result.seasonal_adjustment,
            extra_guest_surcharge=result.extra_guest_surcharge,
            discount_amount=result.discount_amount,
            total=result.total,
            tariff=result.tariff,
            tariff_reason=result.tariff_reason,
            tariff_check_out=result.tariff_check_out,
            promo_discount=result.promo_discount,
            promo_refusal=refused,
            promo_min_nights=(promo or terms).min_nights if refused == "min_nights" else None,
            promo_kind=used.kind if used is not None and refused is None else None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# ---------- Payments ----------


@booking_router.post(
    "/{booking_id:uuid}/payments",
    response_model=PaymentResponse,
    status_code=201,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def add_payment(
    booking_id: uuid.UUID,
    body: PaymentCreate,
    response: Response,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", min_length=1, max_length=255),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
):
    """Record money for a booking. A completed payment confirms a pending booking.

    Idempotency-Key works as on POST /bookings: a retry answers 200 with the
    first payment (Idempotent-Replayed: true), another body with the key is 422.
    """
    repos = _repos(session)
    svc = ManagePaymentsService(repos["booking"], repos["payment"], repos["audit"])
    request_hash = _request_hash(body) if idempotency_key else None

    async def replayed() -> PaymentResponse | None:
        if not idempotency_key:
            return None
        try:
            payment = await svc.replay_payment(booking_id, company_id, idempotency_key, request_hash)
        except IdempotencyKeyReusedError as e:
            raise HTTPException(status_code=422, detail=str(e))
        except IdempotencyKeyVoidedError as e:
            raise HTTPException(status_code=409, detail=str(e))
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        if payment is None:
            return None
        response.status_code = 200
        response.headers["Idempotent-Replayed"] = "true"
        return PaymentResponse.model_validate(payment, from_attributes=True)

    if (answer := await replayed()) is not None:
        return answer
    try:
        result = await svc.add_payment(
            booking_id,
            company_id,
            body.amount,
            body.type,
            body.method,
            body.note,
            status=PaymentStatus(body.status),
            external_id=body.external_id,
            idempotency_key=idempotency_key,
            idempotency_hash=request_hash,
            changed_by=user_id,
        )
        await session.commit()
        return PaymentResponse.model_validate(result, from_attributes=True)
    except IdempotencyKeyTakenError:
        await session.rollback()
        if (answer := await replayed()) is not None:
            return answer
        raise HTTPException(status_code=409, detail="Conflict")
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@booking_router.post(
    "/{booking_id:uuid}/payments/idempotency-key/void",
    response_model=PaymentKeyVoidResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def void_payment_key(
    booking_id: uuid.UUID,
    key: str = Header(alias="Idempotency-Key", min_length=1, max_length=255),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """Settle a payment whose answer was lost, as POST /bookings/idempotency-key/void."""
    repos = _repos(session)
    svc = ManagePaymentsService(repos["booking"], repos["payment"], repos["audit"])
    try:
        payment = await svc.void_payment_key(booking_id, company_id, key)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    await session.commit()
    if payment is None:
        return PaymentKeyVoidResponse(voided=True)
    return PaymentKeyVoidResponse(voided=False, payment=PaymentResponse.model_validate(payment, from_attributes=True))


@booking_router.post(
    "/{booking_id:uuid}/payments/{payment_id:uuid}/confirm",
    response_model=PaymentResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def confirm_payment(
    booking_id: uuid.UUID,
    payment_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
):
    """The money of a pending payment arrived; a pending booking becomes confirmed."""
    repos = _repos(session)
    svc = ManagePaymentsService(repos["booking"], repos["payment"], repos["audit"])
    try:
        result = await svc.confirm_payment(booking_id, payment_id, company_id, changed_by=user_id)
        await session.commit()
        return PaymentResponse.model_validate(result, from_attributes=True)
    except ValueError as e:
        await session.rollback()
        status = 404 if str(e) in ("Booking not found", "Payment not found") else 400
        raise HTTPException(status_code=status, detail=str(e))


@booking_router.get(
    "/{booking_id:uuid}/payments",
    response_model=list[PaymentResponse],
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def list_payments(
    booking_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    svc = ManagePaymentsService(repos["booking"], repos["payment"], repos["audit"])
    try:
        result = await svc.list_payments(booking_id, company_id)
        return [PaymentResponse.model_validate(p, from_attributes=True) for p in result]
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


# ---------- Deposits ----------


def _deposit_response(deposit) -> DepositResponse:
    """A deposit as the owner reads it: the photos of what was kept as links that expire."""
    response = DepositResponse.model_validate(deposit, from_attributes=True)
    for line in response.deductions:
        line.photos = [signed_photo_url(url) for url in line.photos]
    return response


@booking_router.post(
    "/{booking_id:uuid}/deposits/{deposit_id}/photos",
    response_model=DepositPhotoResponse,
    status_code=201,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def upload_deposit_hold_photo(
    booking_id: uuid.UUID,
    deposit_id: uuid.UUID,
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    """A photo of what a hold is for (a broken glass), before the hold that links to it.

    Known limit: a photo whose line was dropped, or whose hold was refused, stays stored
    (private, unread). A sweep of deposits/ against the holds' lines would clear them."""
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    deposit = await repos["deposit"].get_by_id(deposit_id)
    if booking is None or booking.company_id != company_id or deposit is None or deposit.booking_id != booking_id:
        raise HTTPException(status_code=404, detail="Not found")
    head = file.file.read(16)
    file.file.seek(0)
    content_type = _sniff_photo(head)
    if content_type is None:
        raise HTTPException(status_code=415, detail="Only JPEG, PNG or WebP photos")
    size = file.size
    if size is None:
        file.file.seek(0, 2)
        size = file.file.tell()
        file.file.seek(0)
    if size > settings.S3_MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413, detail=f"Photo too large (max {settings.S3_MAX_UPLOAD_BYTES // (1024 * 1024)} MB)"
        )
    try:
        url = await upload_deposit_photo(booking_id=booking_id, file_obj=file.file, content_type=content_type)
    except Exception:
        logger.exception("A deposit photo could not be stored")
        raise HTTPException(status_code=500, detail="Failed to upload photo")
    return DepositPhotoResponse(url=url, preview_url=signed_photo_url(url))


@booking_router.post(
    "/{booking_id:uuid}/deposits",
    response_model=DepositResponse,
    status_code=201,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def create_deposit(
    booking_id: uuid.UUID,
    body: DepositCreate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    svc = ManageDepositsService(repos["booking"], repos["deposit"])
    try:
        result = await svc.create_deposit(booking_id, company_id, body.amount, unless_open=body.unless_open)
        await session.commit()
        return _deposit_response(result)
    except DepositAlreadyOpenError as e:
        await session.rollback()
        raise HTTPException(status_code=409, detail=str(e))
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@booking_router.post(
    "/{booking_id:uuid}/deposits/{deposit_id}/action",
    response_model=DepositResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def deposit_action(
    booking_id: uuid.UUID,
    deposit_id: uuid.UUID,
    body: DepositAction,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    # A line links only to this booking's own uploads: another company's stored file would
    # be signed and handed to this guest.
    # Exactly a name the upload gives (<uuid>.<ext>): no "../" walking out of the prefix.
    own = re.compile(re.escape(deposit_photo_prefix(booking_id)) + r"[0-9a-f-]{36}\.(?:jpg|png|webp)")
    for line in body.deductions or []:
        if any(not own.fullmatch(url) for url in line.photos):
            raise HTTPException(status_code=400, detail="A deduction's photo is uploaded for this deposit")
    repos = _repos(session)
    svc = ManageDepositsService(repos["booking"], repos["deposit"])
    try:
        result = await svc.perform_action(
            booking_id,
            deposit_id,
            company_id,
            body.action,
            body.held_amount,
            body.reason,
            [line.model_dump() for line in body.deductions] if body.deductions else None,
        )
        await session.commit()
        return _deposit_response(result)
    except DepositNotFoundError:
        await session.rollback()
        raise HTTPException(status_code=404, detail="Not found")
    except ValueError as e:
        await session.rollback()
        raise HTTPException(status_code=400, detail=str(e))


@booking_router.get(
    "/{booking_id:uuid}/deposits",
    response_model=list[DepositResponse],
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def list_deposits(
    booking_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    svc = ManageDepositsService(repos["booking"], repos["deposit"])
    try:
        result = await svc.list_deposits(booking_id, company_id)
        return [_deposit_response(d) for d in result]
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


# ---------- Files ----------

# Documents and photos of documents: contracts, IDs, receipts. Anything a
# browser would render or run (HTML, SVG, scripts) is refused.
_ALLOWED_FILE_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
    "text/plain",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


def _check_upload(file: UploadFile) -> None:
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in _ALLOWED_FILE_TYPES:
        raise HTTPException(status_code=415, detail="Only PDF, images and office documents can be attached")
    size = file.size
    if size is None:
        file.file.seek(0, 2)
        size = file.file.tell()
        file.file.seek(0)
    if size > settings.S3_MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413, detail=f"File too large (max {settings.S3_MAX_UPLOAD_BYTES // (1024 * 1024)} MB)"
        )


@booking_router.post(
    "/{booking_id:uuid}/files",
    response_model=BookingFileResponse,
    status_code=201,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def add_file(
    booking_id: uuid.UUID,
    file: UploadFile = File(...),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    if booking is None or booking.company_id != company_id:
        raise HTTPException(status_code=404, detail="Booking not found")
    _check_upload(file)

    try:
        file_url = await upload_booking_file(
            booking_id=booking_id,
            file_obj=file.file,
            filename=file.filename,
            content_type=file.content_type,
        )
    except Exception:
        logger.exception("A booking file could not be stored")
        raise HTTPException(status_code=500, detail="Failed to upload file")

    result = await repos["file"].create(
        BookingFile(
            booking_id=booking_id,
            file_url=file_url,
            file_name=file.filename or "file",
            file_type=file.content_type or "application/octet-stream",
        )
    )
    await session.commit()
    return _to_file_response(result)


@booking_router.get(
    "/{booking_id:uuid}/files",
    response_model=list[BookingFileResponse],
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def list_files(
    booking_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    if booking is None or booking.company_id != company_id:
        raise HTTPException(status_code=404, detail="Booking not found")
    result = await repos["file"].list_by_booking(booking_id)
    return [_to_file_response(f) for f in result]


@booking_router.get(
    "/{booking_id:uuid}/files/{file_id}/download",
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def download_file(
    booking_id: uuid.UUID,
    file_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    if booking is None or booking.company_id != company_id:
        raise HTTPException(status_code=404, detail="Booking not found")

    file_rec = await repos["file"].get_by_id(file_id)
    if file_rec is None or file_rec.booking_id != booking_id:
        raise HTTPException(status_code=404, detail="File not found")

    try:
        data, content_type = await download_booking_file(file_url=file_rec.file_url)
    except FileTooLargeError as exc:
        raise HTTPException(
            status_code=413,
            detail=f"File too large (max {exc.max_bytes} bytes)",
        )
    except Exception:
        logger.exception("A booking file could not be read from storage")
        raise HTTPException(status_code=500, detail="Failed to download file")

    filename = file_rec.file_name or "file"
    headers = {"Content-Disposition": _content_disposition(filename)}
    return Response(
        content=data,
        media_type=content_type or "application/octet-stream",
        headers=headers,
    )


@booking_router.delete(
    "/{booking_id:uuid}/files/{file_id}",
    status_code=204,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def delete_file(
    booking_id: uuid.UUID,
    file_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    if booking is None or booking.company_id != company_id:
        raise HTTPException(status_code=404, detail="Booking not found")
    file_rec = await repos["file"].get_by_id(file_id)
    if file_rec is None or file_rec.booking_id != booking_id:
        raise HTTPException(status_code=404, detail="File not found")
    # The bucket first: if it fails the record stays, and the file can be deleted again.
    try:
        await delete_booking_file(file_url=file_rec.file_url)
    except Exception:
        logger.exception("A booking file could not be deleted from storage")
        raise HTTPException(status_code=500, detail="Failed to delete file")
    await repos["file"].delete(file_id)
    await session.commit()


# ---------- Comments ----------


@booking_router.post(
    "/{booking_id:uuid}/comments",
    response_model=BookingCommentResponse,
    status_code=201,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def add_comment(
    booking_id: uuid.UUID,
    body: BookingCommentCreate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
):
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    if booking is None or booking.company_id != company_id:
        raise HTTPException(status_code=404, detail="Booking not found")

    result = await repos["comment"].create(
        BookingComment(
            booking_id=booking_id,
            author_id=user_id,
            content=body.content,
        )
    )
    await session.commit()
    return BookingCommentResponse.model_validate(result, from_attributes=True)


@booking_router.get(
    "/{booking_id:uuid}/comments",
    response_model=list[BookingCommentResponse],
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def list_comments(
    booking_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    if booking is None or booking.company_id != company_id:
        raise HTTPException(status_code=404, detail="Booking not found")
    result = await repos["comment"].list_by_booking(booking_id)
    return [BookingCommentResponse.model_validate(c, from_attributes=True) for c in result]


# ---------- Audit Log ----------


@booking_router.get(
    "/{booking_id:uuid}/audit-log",
    response_model=list[BookingAuditLogResponse],
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def get_audit_log(
    booking_id: uuid.UUID,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    booking = await repos["booking"].get_by_id(booking_id)
    if booking is None or booking.company_id != company_id:
        raise HTTPException(status_code=404, detail="Booking not found")
    logs = await repos["audit"].list_by_booking(booking_id, offset=offset, limit=limit)
    return [BookingAuditLogResponse.model_validate(entry, from_attributes=True) for entry in logs]


# ---------- Gantt ----------


def _build_gantt_response(result, paid: dict[uuid.UUID, Decimal] | None = None) -> GanttDataResponse:
    return GanttDataResponse(
        properties=[
            GanttPropertyResponse(
                id=p.id,
                name=p.name,
                internal_name=p.internal_name,
                type=p.type,
                status=p.status,
                bookings=[
                    GanttBookingResponse(
                        id=b.id,
                        guest_name=b.guest_name,
                        check_in=b.check_in,
                        check_out=b.check_out,
                        rental_mode=b.rental_mode,
                        status=b.status,
                        source=b.source,
                        gantt_color=b.gantt_color,
                        gantt_icon=b.gantt_icon,
                        adults_count=b.adults_count,
                        children_count=b.children_count,
                        total_price=b.total_price,
                        paid_amount=float((paid or {}).get(b.id, 0)),
                        overbooking=b.overbooking,
                    )
                    for b in p.bookings
                ],
                blocks=[
                    GanttBlockResponse(
                        id=b.id, start_date=b.start_date, end_date=b.end_date, reason=b.reason, clash=b.clash,
                        starts_at=b.starts_at, ends_at=b.ends_at,
                    )
                    for b in p.blocks
                ],
                rental_mode=p.rental_mode,
                day_prices=[GanttDayPriceResponse(date=d.date, price=float(d.price)) for d in p.day_prices],
                position=p.position,
                check_in_hour=p.check_in_hour,
                check_out_hour=p.check_out_hour,
            )
            for p in result.properties
        ]
    )


@booking_router.get(
    "/gantt",
    response_model=GanttDataResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
@gantt_router.get("", response_model=GanttDataResponse, dependencies=[Depends(require(Permission.BOOKINGS_READ))])
async def get_gantt_data(
    start_date: date = Query(...),
    end_date: date = Query(...),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    svc = GetGanttDataService(repos["property"], repos["booking"], repos["guest"], repos["day_price"])
    result = await svc.execute(company_id, start_date, end_date)
    # One aggregate query for every bar, as the booking list does.
    paid = await repos["payment"].sum_paid_by_bookings([b.id for p in result.properties for b in p.bookings])
    return _build_gantt_response(result, paid)


# ---------- Guests ----------


@guest_router.get("", response_model=GuestListResponse, dependencies=[Depends(require(Permission.BOOKINGS_READ))])
async def list_guests(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    search: str | None = None,
    phone: str | None = Query(default=None, description="Exact match: 8…, +7… and 7… are one number"),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    if phone is not None:
        found = await repos["guest"].list_by_phone(company_id, phone)
        items = []
        for g in found[offset : offset + limit]:
            stays = await repos["booking"].list_by_guest(company_id, g.id)
            item = GuestResponse.model_validate(g, from_attributes=True)
            item.bookings_count = sum(1 for b in stays if b.status != BookingStatus.CANCELLED)
            items.append(item)
        return GuestListResponse(
            items=items,
            total=len(found),
            offset=offset,
            limit=limit,
        )
    guests = await repos["guest"].get_by_company(
        company_id,
        offset=offset,
        limit=limit,
        search=search,
    )
    total = await repos["guest"].count_by_company(company_id, search=search)
    return GuestListResponse(
        items=[GuestResponse.model_validate(g, from_attributes=True) for g in guests],
        total=total,
        offset=offset,
        limit=limit,
    )


@guest_router.get(
    "/{guest_id}",
    response_model=GuestResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_READ))],
)
async def get_guest(
    guest_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    repos = _repos(session)
    guest = await repos["guest"].get_by_id(guest_id)
    if guest is None or guest.company_id != company_id:
        raise HTTPException(status_code=404, detail="Guest not found")
    return GuestResponse.model_validate(guest, from_attributes=True)


@guest_router.patch(
    "/{guest_id}",
    response_model=GuestResponse,
    dependencies=[Depends(require(Permission.BOOKINGS_WRITE))],
)
async def update_guest(
    guest_id: uuid.UUID,
    body: GuestUpdate,
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
    user_id: uuid.UUID | None = Depends(get_user_id),
):
    phone = None
    if "phone" in body.model_fields_set:
        phone = body.phone or ""
    repos = _repos(session)
    try:
        guest = await UpdateGuestService(repos["guest"], repos["booking"], repos["audit"]).execute(
            UpdateGuestInput(company_id=company_id, guest_id=guest_id, name=body.name, phone=phone, changed_by=user_id)
        )
    except GuestNotFound:
        raise HTTPException(status_code=404, detail="Guest not found")
    except GuestPhoneTaken as taken:
        raise HTTPException(status_code=409, detail=str(taken))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    await session.commit()
    return GuestResponse.model_validate(guest, from_attributes=True)
