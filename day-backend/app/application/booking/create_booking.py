from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, datetime, time
from decimal import Decimal

from app.application.booking.blocks import ensure_not_blocked
from app.application.booking.price_calculator import PriceBreakdown, PriceCalculatorService
from app.application.booking.stay_rules import company_now, overlapping_stays, overridden_rules, stay_rule_breaches
from app.application.promo.check_code import CheckPromoCodeService
from app.application.promo.rewards import price_with_rewards
from app.config import settings
from app.domain.booking.entities import Booking, BookingAuditLog, Guest
from app.domain.booking.exceptions import (
    BookingOverlapError,
    IdempotencyKeyReusedError,
    IdempotencyKeyVoidedError,
    StayRulesError,
)
from app.domain.booking.repositories import (
    BookingAuditLogRepository,
    BookingRepository,
    GuestRepository,
)
from app.domain.booking.value_objects import (
    BookingAuditAction,
    BookingSource,
    BookingStatus,
    RentalMode,
)
from app.domain.promo.entities import FriendCode, PromoCode, PromoRefusedError, PromoTerms
from app.domain.promo.rewards import reward_terms
from app.domain.property.repositories import PropertyRepository
from app.domain.property.value_objects import PropertyStatus
from app.domain.settings.repositories import CompanySettingsRepository


def _coerce_default_time(value: date | datetime | None, hour: int) -> datetime | None:
    """Attach a default clock time to a daily booking boundary.

    Bare dates and midnight datetimes get the configured default hour; a datetime
    that already carries a time of day is left untouched (hourly bookings).
    """
    if value is None:
        return None
    if isinstance(value, datetime):
        if (value.hour, value.minute, value.second, value.microsecond) == (0, 0, 0, 0):
            return value.replace(hour=hour)
        return value
    return datetime.combine(value, time(hour=hour))


def apply_default_times(
    check_in: date | datetime | None,
    check_out: date | datetime | None,
    rental_mode: RentalMode,
    *,
    check_in_hour: int | None = None,
    check_out_hour: int | None = None,
) -> tuple[datetime | None, datetime | None]:
    """Normalize daily-booking boundaries to carry check-in/out times: the flat's own, else the default."""
    if rental_mode != RentalMode.DAILY:
        return (
            check_in if check_in is None or isinstance(check_in, datetime)
            else datetime.combine(check_in, time()),
            check_out if check_out is None or isinstance(check_out, datetime)
            else datetime.combine(check_out, time()),
        )
    return (
        _coerce_default_time(check_in, settings.DEFAULT_CHECK_IN_HOUR if check_in_hour is None else check_in_hour),
        _coerce_default_time(check_out, settings.DEFAULT_CHECK_OUT_HOUR if check_out_hour is None else check_out_hour),
    )


def settle_boundary(
    given: date | datetime, normalised: datetime, saved: datetime | None
) -> datetime:
    """What to store for one boundary of an edited daily booking.

    Calendars (the web form, an OTA) send bare dates, so a midnight on the saved
    boundary's own day means "that day, as it was", not a new time — even after
    the flat's hours changed. A boundary on a new day takes the hours.
    """
    if saved is None:
        return normalised
    if given == saved:
        return saved
    if isinstance(given, datetime):
        bare = (given.hour, given.minute, given.second, given.microsecond) == (0, 0, 0, 0)
        day = given.date()
    else:
        bare, day = True, given
    return saved if bare and day == saved.date() else normalised


# A property's rental_mode describes what it allows; a booking's rental_mode
# must be a subset. ``both`` allows either concrete mode, ``daily``/``hourly``
# allow only themselves.
_ALLOWED_BOOKING_MODES: dict[RentalMode, set[RentalMode]] = {
    RentalMode.DAILY: {RentalMode.DAILY},
    RentalMode.HOURLY: {RentalMode.HOURLY},
    RentalMode.BOTH: {RentalMode.DAILY, RentalMode.HOURLY},
}


def validate_rental_mode_allowed(
    booking_mode: RentalMode, property_mode: RentalMode
) -> None:
    """Ensure a booking's rental mode is permitted by the property.

    Raises ValueError when the property does not allow the requested mode
    (e.g. an hourly booking on a daily-only property).
    """
    if booking_mode not in _ALLOWED_BOOKING_MODES.get(property_mode, set()):
        raise ValueError(
            f"Rental mode '{booking_mode.value}' is not allowed for a "
            f"'{property_mode.value}' property"
        )


@dataclass
class CreateBookingInput:
    company_id: uuid.UUID
    property_id: uuid.UUID
    guest_name: str
    guest_phone: str | None = None
    guest_email: str | None = None
    check_in: date | datetime | None = None
    check_out: date | datetime | None = None
    rental_mode: RentalMode = RentalMode.DAILY
    source: BookingSource = BookingSource.DIRECT
    adults_count: int = 1
    children_count: int = 0
    gantt_color: str = "#3B82F6"
    notes: str | None = None
    door_code: str | None = None
    changed_by: uuid.UUID | None = None
    external_id: str | None = None
    agent_id: uuid.UUID | None = None
    idempotency_key: str | None = None
    idempotency_hash: str | None = None
    # Naive UTC. Makes the booking a hold that lapses at this moment.
    expires_at: datetime | None = None
    # The operator confirmed a stay that breaks the apartment's stay rules.
    override_rules: bool = False
    # A price agreed with the guest; None takes the one Day works out.
    total_price: Decimal | None = None
    # A promo code as the guest named it. A code that cannot be taken refuses the booking.
    promo_code: str | None = None
    # A guest account spending its rewards for friends, and how many it has: set by the guest's
    # cabinet only, after its checks and with the account locked. Never with promo_code.
    rewards_account_id: uuid.UUID | None = None
    rewards_available: int = 0


def validate_hold_expiry(expires_at: datetime | None) -> None:
    if expires_at is not None and expires_at <= datetime.utcnow():
        raise ValueError("expires_at must be in the future")


class CreateBookingService:
    def __init__(
        self,
        booking_repo: BookingRepository,
        guest_repo: GuestRepository,
        property_repo: PropertyRepository,
        audit_repo: BookingAuditLogRepository,
        price_calculator: PriceCalculatorService,
        settings_repo: CompanySettingsRepository | None = None,
        promo_checker: CheckPromoCodeService | None = None,
    ) -> None:
        self._booking_repo = booking_repo
        self._guest_repo = guest_repo
        self._property_repo = property_repo
        self._audit_repo = audit_repo
        self._price_calculator = price_calculator
        # The company's clock for the lead-time rule; without it, the default zone.
        self._settings_repo = settings_repo
        # Without it a booking with a promo code is refused.
        self._promo_checker = promo_checker

    async def replay(self, company_id: uuid.UUID, key: str, request_hash: str) -> Booking | None:
        """The booking an earlier request with this Idempotency-Key created, if any.

        Takes a lock on the key first, so call it in the transaction that will
        create the booking.
        """
        await self._booking_repo.lock_idempotency_key(company_id, key)
        booking = await self._booking_repo.get_by_idempotency_key(company_id, key)
        if booking is not None and booking.idempotency_hash != request_hash:
            raise IdempotencyKeyReusedError()
        if booking is None and await self._booking_repo.idempotency_key_voided(company_id, key):
            raise IdempotencyKeyVoidedError()
        return booking

    async def void(self, company_id: uuid.UUID, key: str) -> Booking | None:
        """Settle a create whose answer was lost: the booking it made, or None.

        None closes the key: a request with it still on its way is refused when
        it lands. The key's lock makes this wait for a request already running.
        """
        await self._booking_repo.lock_idempotency_key(company_id, key)
        booking = await self._booking_repo.get_by_idempotency_key(company_id, key)
        if booking is None:
            await self._booking_repo.void_idempotency_key(company_id, key)
        return booking

    async def execute(self, inp: CreateBookingInput) -> Booking:
        # Validate property exists and is active
        prop = await self._property_repo.get_by_id(inp.property_id)
        if prop is None:
            raise ValueError("Property not found")
        if prop.status != PropertyStatus.ACTIVE:
            raise ValueError("Property is not active")
        if prop.company_id != inp.company_id:
            raise ValueError("Property does not belong to company")

        # The booking's rental mode must be one the property allows.
        validate_rental_mode_allowed(inp.rental_mode, prop.rental_mode)

        if inp.check_in is None or inp.check_out is None:
            raise ValueError("Check-in and check-out dates are required")
        validate_hold_expiry(inp.expires_at)

        # Daily bookings default their clock times (14:00 / 12:00) so the stored
        # datetime is a superset of the incoming date. Hourly bookings keep their
        # explicit times, so a sub-day range is legal as long as check-out is
        # still strictly after check-in.
        check_in, check_out = apply_default_times(
            inp.check_in,
            inp.check_out,
            inp.rental_mode,
            check_in_hour=prop.check_in_hour,
            check_out_hour=prop.check_out_hour,
        )
        if check_out <= check_in:
            raise ValueError("Check-out must be after check-in")

        # Check date overlaps
        overlapping = await overlapping_stays(
            self._booking_repo,
            inp.property_id,
            check_in,
            check_out,
            now=await company_now(self._settings_repo, inp.company_id),
        )
        if overlapping:
            raise BookingOverlapError()
        await ensure_not_blocked(self._booking_repo, prop, check_in, check_out, BookingSource(inp.source).value)

        breaches = await stay_rule_breaches(
            prop,
            prop.id,
            check_in,
            check_out,
            inp.rental_mode,
            company_id=inp.company_id,
            booking_repo=self._booking_repo,
            settings_repo=self._settings_repo,
        )
        if breaches and not inp.override_rules:
            raise StayRulesError(breaches)

        # The code and the price before the guest: a refused code makes nothing.
        promo = None
        if inp.promo_code is not None:
            if self._promo_checker is None:
                raise ValueError("Promo codes are not taken here")
            promo = await self._promo_checker.execute(inp.company_id, inp.promo_code, inp.guest_phone, lock=True)

        async def price(terms: PromoTerms | None) -> PriceBreakdown:
            return await self._price_calculator.calculate(
                inp.property_id,
                check_in,
                check_out,
                inp.adults_count,
                inp.children_count,
                inp.rental_mode,
                promo=terms,
            )

        rewards_used = 0
        if inp.rewards_account_id is not None:
            # As few as give the same discount; none when the long-stay discount is as big.
            price_breakdown, rewards_used = await price_with_rewards(price, inp.rewards_available)
        else:
            price_breakdown = await price(promo.terms if promo else None)
        # Who invited is kept whenever a friend's code was accepted: the long-stay discount
        # winning or a price typed by hand still counts the friend.
        invited_by = promo.inviter_id if isinstance(promo, FriendCode) else None
        if promo is not None and price_breakdown.promo_refusal == "long_stay":
            # The long-stay discount is as good: the booking is made without the code, which is not spent.
            promo = None
        elif promo is not None and price_breakdown.promo_refusal is not None:
            refusal = price_breakdown.promo_refusal
            raise PromoRefusedError(refusal, promo.min_nights if refusal == "min_nights" else None)

        # Auto-create or find guest
        guest = None
        if inp.guest_phone:
            guest = await self._guest_repo.find_by_phone(inp.company_id, inp.guest_phone)

        if guest is None:
            guest = await self._guest_repo.create(
                Guest(
                    company_id=inp.company_id,
                    name=inp.guest_name,
                    phone=inp.guest_phone,
                    email=inp.guest_email,
                )
            )

        booking = await self._booking_repo.create(
            Booking(
                company_id=inp.company_id,
                property_id=inp.property_id,
                guest_id=guest.id,
                check_in=check_in,
                check_out=check_out,
                rental_mode=inp.rental_mode,
                source=inp.source,
                status=BookingStatus.PENDING,
                gantt_color=inp.gantt_color,
                total_price=price_breakdown.total if inp.total_price is None else inp.total_price,
                # Day's own price stays: the difference reads "set by hand", and
                # new dates later do not reprice a price agreed with the guest.
                calculated_price=price_breakdown.total,
                adults_count=inp.adults_count,
                children_count=inp.children_count,
                notes=inp.notes,
                door_code=inp.door_code,
                external_id=inp.external_id,
                agent_id=inp.agent_id,
                idempotency_key=inp.idempotency_key,
                idempotency_hash=inp.idempotency_hash,
                expires_at=inp.expires_at,
                promo_code_id=promo.id if isinstance(promo, PromoCode) else None,
                promo_terms=promo.terms if promo else reward_terms(rewards_used) if rewards_used else None,
                promo_discount=price_breakdown.promo_discount,
                invited_by=invited_by,
                rewards_account_id=inp.rewards_account_id if rewards_used else None,
                rewards_used=rewards_used,
            )
        )

        await self._audit_repo.create(
            BookingAuditLog(
                booking_id=booking.id,
                changed_by=inp.changed_by,
                field_name="*",
                action=BookingAuditAction.CREATE,
            )
        )
        if booking.total_price != booking.calculated_price:
            # Who set a price of their own, and from what: the history reads it as a change.
            await self._audit_repo.create(
                BookingAuditLog(
                    booking_id=booking.id,
                    changed_by=inp.changed_by,
                    field_name="total_price",
                    old_value=str(booking.calculated_price),
                    new_value=str(booking.total_price),
                    action=BookingAuditAction.UPDATE,
                )
            )
        if breaches:
            # Who let a stay break the flat's rules, and which.
            await self._audit_repo.create(
                BookingAuditLog(
                    booking_id=booking.id,
                    changed_by=inp.changed_by,
                    field_name="stay_rules_overridden",
                    new_value=overridden_rules(breaches),
                    action=BookingAuditAction.CREATE,
                )
            )

        return booking
