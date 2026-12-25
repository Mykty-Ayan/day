from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from decimal import Decimal

from app.application.booking.blocks import ensure_not_blocked
from app.application.booking.create_booking import (
    apply_default_times,
    settle_boundary,
    validate_hold_expiry,
    validate_rental_mode_allowed,
)
from app.application.booking.price_calculator import PriceCalculatorService
from app.application.booking.stay_rules import company_now, overlapping_stays, overridden_rules, stay_rule_breaches
from app.application.cleaning.create_task import follow_stay
from app.domain.booking.entities import Booking, BookingAuditLog
from app.domain.booking.exceptions import BookingOverlapError, StayRulesError
from app.domain.booking.repositories import (
    BookingAuditLogRepository,
    BookingRepository,
)
from app.domain.booking.stay_rules import check_stay_length
from app.domain.booking.value_objects import (
    BookingAuditAction,
    BookingSource,
    BookingStatus,
    RentalMode,
)
from app.domain.cleaning.entities import CleaningTask
from app.domain.cleaning.repositories import CleaningTaskRepository
from app.domain.property.repositories import PropertyRepository
from app.domain.property.value_objects import PropertyStatus
from app.domain.settings.repositories import CompanySettingsRepository

_UNSET = object()


@dataclass
class UpdateBookingInput:
    booking_id: uuid.UUID
    company_id: uuid.UUID
    changed_by: uuid.UUID | None = None
    # Another flat of the company: checked there with the stay's new dates, in one save.
    property_id: object = field(default=_UNSET)
    check_in: object = field(default=_UNSET)
    check_out: object = field(default=_UNSET)
    rental_mode: object = field(default=_UNSET)
    source: object = field(default=_UNSET)
    agent_id: object = field(default=_UNSET)
    gantt_color: object = field(default=_UNSET)
    gantt_icon: object = field(default=_UNSET)
    adults_count: object = field(default=_UNSET)
    children_count: object = field(default=_UNSET)
    total_price: object = field(default=_UNSET)
    notes: object = field(default=_UNSET)
    # Trimmed; None or empty clears it. Its history row carries no values: the code stays out of it.
    door_code: object = field(default=_UNSET)
    # Naive UTC; None releases the hold.
    expires_at: object = field(default=_UNSET)
    # The operator confirmed new dates that break the apartment's stay rules.
    override_rules: bool = False


class UpdateBookingService:
    def __init__(
        self,
        booking_repo: BookingRepository,
        property_repo: PropertyRepository,
        audit_repo: BookingAuditLogRepository,
        price_calculator: PriceCalculatorService,
        settings_repo: CompanySettingsRepository | None = None,
        task_repo: CleaningTaskRepository | None = None,
        tell_cleaner: Callable[[CleaningTask], Awaitable[None]] | None = None,
    ) -> None:
        self._booking_repo = booking_repo
        self._property_repo = property_repo
        self._audit_repo = audit_repo
        self._price_calculator = price_calculator
        # The stay's cleaning follows new dates, and its maid hears of it.
        self._task_repo = task_repo
        self._tell_cleaner = tell_cleaner
        # The company's clock for the lead-time rule; without it, the default zone.
        self._settings_repo = settings_repo

    async def execute(self, inp: UpdateBookingInput) -> Booking:
        # Locked: the save below writes the whole row, and a stale read would put
        # back whatever another request changed meanwhile.
        booking = await self._booking_repo.get_for_update(inp.booking_id)
        if booking is None:
            raise ValueError("Booking not found")
        if booking.company_id != inp.company_id:
            raise ValueError("Booking does not belong to company")

        changes: list[tuple[str, str | None, str | None]] = []

        def _track(field_name: str, old_val, new_val):
            if old_val != new_val:
                changes.append((field_name, str(old_val), str(new_val)))

        dates_changed = False
        # The web form sends the saved dates and mode back with any edit; only
        # a value that differs from these is new and gets the flat's hours.
        saved_in, saved_out, saved_mode = booking.check_in, booking.check_out, booking.rental_mode
        saved_guests = (booking.adults_count, booking.children_count)
        # A price the operator typed in by hand is their number and survives a
        # date change; one the system worked out should follow the new dates.
        price_was_system_set = booking.total_price == booking.calculated_price

        # First, so the mode, the overlaps, the closed nights and the rules below
        # are all checked on the flat the stay is going to.
        target = None
        if inp.property_id not in (_UNSET, None) and inp.property_id != booking.property_id:
            target = await self._property_repo.get_by_id(inp.property_id)  # type: ignore[arg-type]
            if target is None or target.company_id != inp.company_id:
                raise ValueError("Target property not found")
            if target.status != PropertyStatus.ACTIVE:
                raise ValueError("Target property is not active")
            _track("property_id", booking.property_id, inp.property_id)
            booking.property_id = inp.property_id  # type: ignore[assignment]
            dates_changed = True  # re-check the stay on the new flat

        # The guest's services keep the dates they were ordered for: the host sees them in the order.
        if inp.check_in is not _UNSET:
            _track("check_in", booking.check_in, inp.check_in)
            booking.check_in = inp.check_in  # type: ignore[assignment]
            dates_changed = True
        if inp.check_out is not _UNSET:
            _track("check_out", booking.check_out, inp.check_out)
            booking.check_out = inp.check_out  # type: ignore[assignment]
            dates_changed = True
        if inp.rental_mode is not _UNSET:
            new_mode = RentalMode(inp.rental_mode)  # type: ignore[arg-type]
            # The new mode must still be permitted by the property. Validate
            # BEFORE the price-recalc try/except below so the ValueError is not
            # swallowed and an invalid mode never persists.
            prop = await self._property_repo.get_by_id(booking.property_id)
            if prop is None:
                raise ValueError("Property not found")
            validate_rental_mode_allowed(new_mode, prop.rental_mode)
            _track("rental_mode", booking.rental_mode.value, new_mode.value)
            booking.rental_mode = new_mode
            dates_changed = True  # re-guard + recalculate price under the new mode
        if target is not None:
            # The stay's mode, new or kept, must be one the new flat allows.
            validate_rental_mode_allowed(booking.rental_mode, target.rental_mode)
        if inp.source is not _UNSET:
            _track("source", booking.source.value, inp.source)
            booking.source = BookingSource(inp.source)  # type: ignore[arg-type]
        if inp.agent_id is not _UNSET:
            _track("agent_id", booking.agent_id, inp.agent_id)
            booking.agent_id = inp.agent_id  # type: ignore[assignment]
        if inp.gantt_color is not _UNSET:
            _track("gantt_color", booking.gantt_color, inp.gantt_color)
            booking.gantt_color = inp.gantt_color  # type: ignore[assignment]
        if inp.gantt_icon is not _UNSET:
            _track("gantt_icon", booking.gantt_icon, inp.gantt_icon)
            booking.gantt_icon = inp.gantt_icon  # type: ignore[assignment]
        if inp.adults_count is not _UNSET:
            _track("adults_count", booking.adults_count, inp.adults_count)
            booking.adults_count = inp.adults_count  # type: ignore[assignment]
            dates_changed = True  # recalculate price
        if inp.children_count is not _UNSET:
            _track("children_count", booking.children_count, inp.children_count)
            booking.children_count = inp.children_count  # type: ignore[assignment]
            dates_changed = True
        if inp.total_price is not _UNSET:
            _track("total_price", str(booking.total_price), str(inp.total_price))
            booking.total_price = Decimal(str(inp.total_price))
        if inp.notes is not _UNSET:
            _track("notes", booking.notes, inp.notes)
            booking.notes = inp.notes  # type: ignore[assignment]
        if inp.door_code is not _UNSET:
            new_code = (inp.door_code or "").strip() or None  # type: ignore[union-attr]
            if new_code != booking.door_code:
                changes.append(("door_code", None, None))
                booking.door_code = new_code
        if inp.expires_at is not _UNSET:
            if inp.expires_at is not None and booking.status != BookingStatus.PENDING:
                raise ValueError("Only a pending booking can hold dates")
            validate_hold_expiry(inp.expires_at)  # type: ignore[arg-type]
            _track("expires_at", booking.expires_at, inp.expires_at)
            booking.expires_at = inp.expires_at  # type: ignore[assignment]

        # Re-check overlaps if dates changed
        if dates_changed and booking.check_in and booking.check_out:
            # A daily boundary on a new day takes the flat's hours, else the
            # default (14:00 / 12:00); one on its saved day keeps its saved time.
            prop = await self._property_repo.get_by_id(booking.property_id)
            check_in, check_out = apply_default_times(
                booking.check_in,
                booking.check_out,
                booking.rental_mode,
                check_in_hour=prop.check_in_hour if prop else None,
                check_out_hour=prop.check_out_hour if prop else None,
            )
            if booking.rental_mode != saved_mode or booking.rental_mode != RentalMode.DAILY:
                # An hourly boundary is an explicit time, midnight included.
                booking.check_in, booking.check_out = check_in, check_out
            else:
                booking.check_in = settle_boundary(booking.check_in, check_in, saved_in)
                booking.check_out = settle_boundary(booking.check_out, check_out, saved_out)
            if booking.check_out <= booking.check_in:
                raise ValueError("Check-out must be after check-in")
            now = await company_now(self._settings_repo, inp.company_id)
            if target is None:
                settled = (saved_in, saved_out)
            else:
                # A guest moved mid-stay lived the past nights in the other flat: only they
                # are let off, as with /move. A stay over, or not begun, is checked in full.
                settled = (saved_in, now) if saved_in < now < saved_out else None
            overlapping = await overlapping_stays(
                self._booking_repo,
                booking.property_id,
                booking.check_in,
                booking.check_out,
                now=now,
                exclude_id=booking.id,
                settled=settled,
            )
            if overlapping:
                raise BookingOverlapError()
            # The form sends the saved dates back with any edit: only a stay that
            # really moved is checked, and the lead time only for a new check-in.
            new_dates = (booking.check_in, booking.check_out, booking.rental_mode) != (saved_in, saved_out, saved_mode)
            if new_dates:
                # Here as well as in the price: a price that cannot be worked out is let pass below.
                check_stay_length(booking.check_in, booking.check_out)
            # Marked as left, and the stay made longer past this moment: the guest is still in. No
            # status leads back by itself; without this the flat shows empty and their page is closed.
            if (
                booking.status == BookingStatus.CHECKED_OUT
                and booking.check_out > saved_out
                and booking.check_in <= now < booking.check_out
            ):
                _track("status", booking.status.value, BookingStatus.CHECKED_IN.value)
                booking.status = BookingStatus.CHECKED_IN
            moved = new_dates or target is not None
            if moved and prop is not None:
                await ensure_not_blocked(
                    self._booking_repo, prop, booking.check_in, booking.check_out, booking.source.value
                )
                breaches = await stay_rule_breaches(
                    prop,
                    booking.property_id,
                    booking.check_in,
                    booking.check_out,
                    booking.rental_mode,
                    company_id=inp.company_id,
                    booking_repo=self._booking_repo,
                    settings_repo=self._settings_repo,
                    exclude_id=booking.id,
                    with_lead_time=booking.check_in != saved_in,
                )
                if breaches and not inp.override_rules:
                    raise StayRulesError(breaches)
                if breaches:
                    changes.append(("stay_rules_overridden", None, overridden_rules(breaches)))
            # The new dates clash with nothing, so an OTA overbooking is resolved.
            booking.overbooking = False

            # Recalculate price, only for new dates or guests: the form sends the saved
            # ones back with any edit, and a price set since (a calendar price) must
            # not change a stay booked before it.
            # Another flat alone keeps the price, as a move on the chessboard does.
            repriced = new_dates or (booking.adults_count, booking.children_count) != saved_guests
            if repriced:
                try:
                    breakdown = await self._price_calculator.calculate(
                        booking.property_id,
                        booking.check_in,
                        booking.check_out,
                        booking.adults_count,
                        booking.children_count,
                        booking.rental_mode,
                        # The code's terms as booked: neither a change to the code since nor
                        # its uses matter. Terms that cover none of the new nights take 0.
                        promo=booking.promo_terms,
                    )
                    booking.calculated_price = breakdown.total
                    booking.promo_discount = breakdown.promo_discount
                    # Without this an extra night is added for free: the charge
                    # stays on the old dates while the stay grows.
                    if price_was_system_set and inp.total_price is _UNSET:
                        _track("total_price", str(booking.total_price), str(breakdown.total))
                        booking.total_price = breakdown.total
                except ValueError:
                    pass  # No pricing config, keep existing calculated_price

        updated = await self._booking_repo.update(booking)

        # On another flat the cleanings are not followed: follow_stay looks in the new flat
        # and would take its own guest's cleaning for this one's. They stay where they were,
        # as with a move on the chessboard.
        if self._task_repo is not None and updated.check_out != saved_out and target is None:
            for task in await follow_stay(self._task_repo, updated, saved_out):
                changes.append(("cleaning_moved", str(task.id), str(task.scheduled_date)))
                if self._tell_cleaner is not None:
                    await self._tell_cleaner(task)

        for field_name, old_val, new_val in changes:
            await self._audit_repo.create(
                BookingAuditLog(
                    booking_id=updated.id,
                    changed_by=inp.changed_by,
                    field_name=field_name,
                    old_value=old_val,
                    new_value=new_val,
                    action=BookingAuditAction.UPDATE,
                )
            )

        return updated
