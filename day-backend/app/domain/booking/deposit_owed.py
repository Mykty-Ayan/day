"""The deposit a booking still waits for: the home screen marks it "deposit not received"."""

from collections.abc import Iterable
from decimal import Decimal

from app.domain.booking.entities import Booking
from app.domain.booking.value_objects import BookingStatus, DepositStatus, RentalMode
from app.domain.property.entities import PricingConfig

# A deposit in any of these was in the host's hands at some point; a pending one was only written down.
RECEIVED = {DepositStatus.PAID, DepositStatus.HELD, DepositStatus.PARTIALLY_HELD, DepositStatus.RETURNED}
# A stay that is over or called off waits for no deposit.
_DONE = {BookingStatus.CHECKED_OUT, BookingStatus.COMPLETED, BookingStatus.CANCELLED}


def mode_deposit(pricing: PricingConfig | None, rental_mode: RentalMode) -> Decimal:
    """The flat's deposit for a stay of this mode; 0 when none is set."""
    if pricing is None:
        return Decimal("0")
    return pricing.hourly_deposit if rental_mode == RentalMode.HOURLY else pricing.default_deposit


def deposit_owed(booking: Booking, pricing: PricingConfig | None, statuses: Iterable[DepositStatus]) -> Decimal:
    """The flat's deposit for the booking's mode while none was received; 0 when none is set."""
    if booking.status in _DONE or any(status in RECEIVED for status in statuses):
        return Decimal("0")
    return mode_deposit(pricing, booking.rental_mode)
