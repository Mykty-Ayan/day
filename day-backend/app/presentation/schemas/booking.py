from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import (
    AliasChoices,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    NaiveDatetime,
    computed_field,
    field_serializer,
    field_validator,
    model_validator,
)

from app.domain.booking.value_objects import (
    BookingAuditAction,
    BookingSource,
    BookingStatus,
    DepositStatus,
    PaymentMethod,
    PaymentStatus,
    PaymentType,
    RentalMode,
)
from app.domain.phone import phone_digits
from app.domain.property.value_objects import PropertyStatus

# A promo code a guest named. An empty form field names none.
NamedPromoCode = Annotated[
    str | None,
    Field(max_length=64),
    BeforeValidator(lambda value: (value.strip() or None) if isinstance(value, str) else value),
]

# A door code as typed: trimmed, and an empty field means none.
DoorCode = Annotated[
    str | None,
    Field(max_length=32),
    BeforeValidator(lambda value: (value.strip() or None) if isinstance(value, str) else value),
]

# ---------- Guest ----------


class GuestCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    phone: str | None = None
    email: str | None = None
    notes: str | None = None


class GuestUpdate(BaseModel):
    """Only what is sent changes; a phone of null or "" removes it."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    phone: str | None = Field(default=None, max_length=50)


class GuestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    company_id: uuid.UUID
    name: str
    phone: str | None = None
    email: str | None = None
    notes: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    # Only on a lookup by phone: the guest's bookings not cancelled, for "a known guest, 3 bookings".
    bookings_count: int | None = None

    @computed_field
    @property
    def phone_e164(self) -> str | None:
        """The number's digits without the plus, any country; null when it is no number."""
        return phone_digits(self.phone)


class GuestListResponse(BaseModel):
    items: list[GuestResponse]
    total: int
    offset: int
    limit: int


# ---------- Booking ----------


class BookingCreate(BaseModel):
    property_id: uuid.UUID
    guest_name: str = Field(..., min_length=1, max_length=255)
    guest_phone: str | None = None
    guest_email: str | None = None
    # The company's local time, as everywhere in Day: a time with a zone is a 422.
    check_in: NaiveDatetime
    check_out: NaiveDatetime
    rental_mode: RentalMode = RentalMode.DAILY
    source: BookingSource = BookingSource.DIRECT
    adults_count: int = Field(default=1, ge=1)
    children_count: int = Field(default=0, ge=0)
    gantt_color: str = "#3B82F6"
    notes: str | None = None
    # Only for a caller who may see secrets (property_secrets:read); another gets 403.
    door_code: DoorCode = None
    # The id of this booking in the system that asks for it, e.g. a CRM deal.
    external_id: str | None = Field(default=None, max_length=255)
    # The agent who brought the guest (GET /agents).
    agent_id: uuid.UUID | None = None
    # Makes the booking a hold that Day cancels at this moment unless it is
    # confirmed first. Must carry its zone: a hold set at night for "09:00"
    # means the company's morning, not UTC's.
    expires_at: AwareDatetime | None = None
    # The operator confirmed a stay that breaks the apartment's stay rules
    # (nights, cleaning buffer, lead time); without it such a stay answers 422.
    override_rules: bool = False
    # A price agreed with the guest, in place of the one Day works out. That one is
    # still kept as calculated_price: the difference reads "set by hand".
    total_price: Decimal | None = Field(default=None, ge=0, le=Decimal("9999999999.99"))
    # A promo code the guest named, in any case. One that cannot be taken answers 422
    # (code "promo_refused"); one the long-stay discount beats is left off the booking.
    promo_code: NamedPromoCode = None


class BookingUpdate(BaseModel):
    agent_id: uuid.UUID | None = None
    # Another flat of the company, saved together with any new dates.
    property_id: uuid.UUID | None = None
    # The company's local time, as everywhere in Day: a time with a zone is a 422.
    check_in: NaiveDatetime | None = None
    check_out: NaiveDatetime | None = None
    rental_mode: RentalMode | None = None
    source: BookingSource | None = None
    gantt_color: str | None = None
    gantt_icon: str | None = None
    adults_count: int | None = None
    children_count: int | None = None
    # Set by hand; the column is Numeric(12, 2), and a negative total reads as money owed back.
    total_price: Decimal | None = Field(default=None, ge=0, le=Decimal("9999999999.99"))
    notes: str | None = None
    # Only for a caller who may see secrets (property_secrets:read); another gets 403. Null clears it.
    door_code: DoorCode = None
    # Extends a hold, or releases it with null. Pending bookings only.
    expires_at: AwareDatetime | None = None
    # New dates that break the apartment's stay rules, confirmed by the operator.
    override_rules: bool = False


class BookingResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    id: uuid.UUID
    company_id: uuid.UUID
    property_id: uuid.UUID
    guest_id: uuid.UUID
    group_booking_id: uuid.UUID | None = None
    check_in: datetime
    check_out: datetime
    rental_mode: RentalMode = RentalMode.DAILY
    source: BookingSource
    status: BookingStatus
    gantt_color: str
    gantt_icon: str | None = None
    total_price: Decimal
    calculated_price: Decimal
    # What has actually been received, so a list can show who still owes without
    # asking for every booking's payments one at a time.
    paid_amount: Decimal = Decimal("0")
    # Minibar orders owed with the stay (confirmed with the booking, or delivered on
    # the tab; unpaid): on top of it, apart from total_price and its payments.
    orders_due: Decimal = Decimal("0")
    # The flat's deposit while none was received for this stay; 0 when none is set or it came in.
    deposit_owed: Decimal = Decimal("0")
    adults_count: int
    children_count: int
    notes: str | None = None
    guest_name: str | None = None
    guest_phone: str | None = None
    property_name: str | None = None
    property_internal_name: str | None = None
    external_id: str | None = None
    agent_id: uuid.UUID | None = None
    # UTC, with its zone.
    expires_at: datetime | None = None
    # An OTA booking that landed on nights already taken: kept, not dropped,
    # and shown so someone moves or cancels one of the two.
    overbooking: bool = False
    # The guest's own page (/g/<code>), for whoever may hand out door codes.
    guest_url: str | None = None
    # The way in, only in the answers that make, show, change or move one booking and only for whoever may
    # see secrets. Left out of lists, today, the feed and the export on purpose.
    door_code: str | None = None
    # The promo code the booking was made with, and what it took off; inside calculated_price.
    promo_code: str | None = None
    # Whose code: "promo" (the host's own), "day" (a Day code, the host taking part pays it),
    # "friend" (a guest's personal code, the host's 10 % for a friend's first booking in Day)
    # or "reward" (the guest's rewards for friends, with promo_code null).
    promo_kind: str | None = None
    promo_discount: Decimal = Decimal("0")
    created_at: datetime | None = None
    updated_at: datetime | None = None


class BookingFeedItem(BaseModel):
    """One change in GET /bookings/feed.

    Written for integrations rather than the Day front end: instants carry
    their zone and money is a decimal string, so nothing is left to guess.
    check_in/check_out stay local times of the company, as everywhere in Day.
    """

    id: uuid.UUID
    property_id: uuid.UUID
    property_name: str | None = None
    guest_id: uuid.UUID
    guest_name: str | None = None
    guest_phone: str | None = None
    # The number's digits without the plus, any country ("77472455215",
    # "998901234567"); null when it is no number. A WhatsApp id is the same digits.
    guest_phone_e164: str | None = None
    check_in: datetime
    check_out: datetime
    rental_mode: RentalMode
    status: BookingStatus
    source: BookingSource
    total_price: Decimal
    paid_amount: Decimal
    adults_count: int
    children_count: int
    external_id: str | None = None
    expires_at: datetime | None = None
    # An OTA booking on nights already taken; see BookingResponse.
    overbooking: bool = False
    # The guest's own page, to send the guest; see BookingResponse.
    guest_url: str | None = None
    # See BookingResponse.
    promo_code: str | None = None
    promo_kind: str | None = None
    promo_discount: Decimal = Decimal("0")
    created_at: datetime
    updated_at: datetime

    @field_serializer("total_price", "paid_amount", "promo_discount")
    def _money(self, value: Decimal) -> str:
        return format(value.quantize(Decimal("0.01")), "f")


class BookingFeedResponse(BaseModel):
    items: list[BookingFeedItem]
    next_cursor: str
    has_more: bool
    currency: str
    # IANA zone the items' check_in/check_out are local to.
    time_zone: str


class BookingStatusChange(BaseModel):
    # Accept both `target_status` (current) and `status` (legacy tests/clients)
    target_status: BookingStatus = Field(
        validation_alias=AliasChoices("target_status", "status")
    )


class BookingMove(BaseModel):
    target_property_id: uuid.UUID
    # The target flat's stay rules broken, confirmed by the operator.
    override_rules: bool = False


class BookingListResponse(BaseModel):
    items: list[BookingResponse]
    total: int
    page: int
    per_page: int
    pages: int


# ---------- Payment ----------


class PaymentCreate(BaseModel):
    # The column is Numeric(12, 2): a larger figure fails in the database as a 500.
    amount: Decimal = Field(..., gt=0, le=Decimal("9999999999.99"))
    type: PaymentType = PaymentType.PAYMENT
    method: PaymentMethod = PaymentMethod.CASH
    note: str | None = None
    # pending: promised (a transfer still to check); confirm it when it lands.
    status: Literal["pending", "completed"] = "completed"
    # The id of this payment in the system that records it (CRM, bank).
    external_id: str | None = Field(default=None, max_length=255)


class PaymentResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    id: uuid.UUID
    booking_id: uuid.UUID
    amount: Decimal
    type: PaymentType
    method: PaymentMethod
    status: PaymentStatus
    note: str | None = None
    paid_at: datetime | None = None
    external_id: str | None = None
    created_at: datetime | None = None


class BookingKeyVoidResponse(BaseModel):
    """What came of a create sent with an Idempotency-Key: its booking, or the key is now closed."""

    voided: bool
    booking: BookingResponse | None = None


class PaymentKeyVoidResponse(BaseModel):
    """What came of a payment sent with an Idempotency-Key: its payment, or the key is now closed."""

    voided: bool
    payment: PaymentResponse | None = None


# ---------- Deposit ----------


class DepositCreate(BaseModel):
    amount: Decimal = Field(..., gt=0)
    # Take it only if the booking has no deposit that is not returned yet (409
    # otherwise): a retried press then cannot take the guest's deposit twice.
    unless_open: bool = False


class DepositDeductionIn(BaseModel):
    """One line of a hold, for the guest: what happened, how much, the photos of it."""

    amount: Decimal = Field(..., gt=0, le=10_000_000, decimal_places=2)
    reason: str = Field(..., min_length=1, max_length=200)
    # Photos uploaded with POST /deposits/{id}/photos: this booking's own, at most three.
    photos: list[str] = Field(default_factory=list, max_length=3)

    @field_validator("reason")
    @classmethod
    def _said(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("A deduction says what it is for")
        return value.strip()


class DepositDeductionResponse(BaseModel):
    amount: Decimal
    reason: str
    # Links that expire within the hour.
    photos: list[str] = []


class DepositAction(BaseModel):
    action: str = Field(..., pattern="^(pay|return|hold|partial_hold)$")
    held_amount: Decimal | None = None
    # The owner's own note; the guest never reads it.
    reason: str | None = None
    # With a hold: what is kept, line by line, as the guest will read it; their sum is what is held.
    deductions: list[DepositDeductionIn] | None = Field(default=None, max_length=10)


class DepositResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    id: uuid.UUID
    booking_id: uuid.UUID
    amount: Decimal
    status: DepositStatus
    held_amount: Decimal
    reason: str | None = None
    deductions: list[DepositDeductionResponse] = []
    created_at: datetime | None = None
    updated_at: datetime | None = None


class DepositPhotoResponse(BaseModel):
    # To send back in a deduction's photos.
    url: str
    # To show now: a link that expires.
    preview_url: str


# ---------- File ----------


class BookingFileCreate(BaseModel):
    file_url: str = Field(..., min_length=1, max_length=1024)
    file_name: str = Field(..., min_length=1, max_length=255)
    file_type: str = Field(..., min_length=1, max_length=100)


class BookingFileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    booking_id: uuid.UUID
    file_url: str
    file_name: str
    file_type: str
    created_at: datetime | None = None


# ---------- Comment ----------


class BookingCommentCreate(BaseModel):
    content: str = Field(..., min_length=1)


class BookingCommentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    booking_id: uuid.UUID
    author_id: uuid.UUID | None = None
    content: str
    created_at: datetime | None = None


# ---------- Price Calculator ----------


class PriceCalculateRequest(BaseModel):
    property_id: uuid.UUID
    check_in: datetime
    check_out: datetime
    rental_mode: RentalMode = RentalMode.DAILY
    adults_count: int = Field(default=1, ge=1)
    children_count: int = Field(default=0, ge=0)
    # A promo code the guest named, and the guest's phone for a code once per guest.
    # A code that cannot be taken does not fail the request: see promo_refusal.
    promo_code: NamedPromoCode = None
    guest_phone: str | None = None
    # New dates of a booking already made: priced with the code's terms as it was booked,
    # as PATCH then reprices it. A code's text would be refused (used up by this very
    # booking, expired since), so the two do not go together.
    booking_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _booking_or_code(self) -> PriceCalculateRequest:
        if self.booking_id is not None and self.promo_code is not None:
            raise ValueError("booking_id prices with the booking's own code: send no promo_code with it")
        return self


class AvailablePhotoResponse(BaseModel):
    url: str
    caption: str | None = None
    is_cover: bool
    sort_order: int


class StayRuleBreachResponse(BaseModel):
    rule: str
    limit: int
    actual: int


class AvailablePropertyResponse(BaseModel):
    model_config = ConfigDict(json_encoders={Decimal: float})

    property_id: uuid.UUID
    name: str
    internal_name: str
    rental_mode: RentalMode
    rooms: int | None = None
    beds: int | None = None
    max_guests: int | None = None
    bathrooms: int | None = None
    total_price: Decimal | None = None
    # Set when the unit is free but has no pricing configured, so the caller can
    # tell "costs nothing" apart from "cannot be quoted".
    price_error: str | None = None
    # By the hour: the tariff that priced the stay ("3h", "6h", "night", "day") and
    # why it is not the hours asked ("rounded_up", "late", "longer"), to tell the guest.
    tariff: str | None = None
    tariff_reason: str | None = None
    # When what was sold ends: the time to book and to tell the guest. None for whole days.
    tariff_check_out: datetime | None = None
    # The stay as this flat books it: its own check-in and check-out hours.
    check_in: datetime | None = None
    check_out: datetime | None = None
    # Cover first, then in the host's order: one answer is enough to offer a flat.
    photos: list[AvailablePhotoResponse] = []
    # Only with include_rule_breaches: the flat's stay rules this stay breaks.
    rule_breaches: list[StayRuleBreachResponse] = []
    # Its place as the company ordered the flats; None: by its name.
    position: int | None = None
    # The flat's deposit for a stay of the asked mode; 0 when none is set.
    deposit: Decimal = Decimal("0")


class BusyPropertyResponse(BaseModel):
    property_id: uuid.UUID
    name: str
    internal_name: str
    position: int | None = None
    # When the last stay or closed nights over the asked time end.
    busy_until: datetime


class AvailabilityResponse(BaseModel):
    check_in: datetime
    check_out: datetime
    rental_mode: RentalMode
    items: list[AvailablePropertyResponse]
    # Only with include_busy: the flats of this mode taken then, to say "busy until".
    busy: list[BusyPropertyResponse] = []


class PriceCalculateResponse(BaseModel):
    model_config = ConfigDict(json_encoders={Decimal: float})

    nights: int
    hours: int
    unit_label: str
    base_total: Decimal
    weekend_surcharge: Decimal
    seasonal_adjustment: Decimal
    extra_guest_surcharge: Decimal
    discount_amount: Decimal
    total: Decimal
    # The hourly tariff that priced the stay ("3h", "6h", "night", "day"), if any.
    tariff: str | None = None
    tariff_reason: str | None = None
    # When what was sold ends: the time to book and to tell the guest. None for whole days.
    tariff_check_out: datetime | None = None
    # What the promo code took; equals discount_amount when the code is used.
    promo_discount: Decimal = Decimal("0")
    # Why the code takes nothing, the total then being without it: "unknown", "expired",
    # "used_up", "guest_used", "unavailable" (a Day code used up; the price never checks the
    # number), "hourly", "min_nights", "dates", or "long_stay" (the long-stay discount is as big or
    # bigger; the booking is made without the code).
    promo_refusal: str | None = None
    # With "min_nights": the nights the code needs.
    promo_min_nights: int | None = None
    # Whose code is in the total: "promo" (the host's), "day" (a Day code), "friend" (a guest's personal
    # code) or "reward" (a booking's rewards for friends); None when none is.
    promo_kind: str | None = None


# ---------- Gantt ----------


class GanttBookingResponse(BaseModel):
    id: uuid.UUID
    guest_name: str
    check_in: datetime
    check_out: datetime
    rental_mode: RentalMode = RentalMode.DAILY
    status: str
    source: str
    gantt_color: str
    gantt_icon: str | None = None
    adults_count: int
    children_count: int
    total_price: float
    # Payments less refunds: with total_price, the chessboard marks who still owes.
    paid_amount: float = 0
    overbooking: bool = False


class GanttBlockResponse(BaseModel):
    id: uuid.UUID
    start_date: date
    end_date: date
    reason: str | None = None
    # A platform's booking over a Day booking: the same night sold twice.
    clash: bool = False
    # The exact span, from the check-out hour of its first day to that of its last.
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class GanttDayPriceResponse(BaseModel):
    date: date
    price: float


class GanttPropertyResponse(BaseModel):
    id: uuid.UUID
    name: str
    internal_name: str
    type: str
    status: PropertyStatus
    bookings: list[GanttBookingResponse]
    # Nights closed without a booking.
    blocks: list[GanttBlockResponse] = []
    rental_mode: RentalMode = RentalMode.DAILY
    # Nights priced on the calendar, replacing the flat's usual price.
    day_prices: list[GanttDayPriceResponse] = []
    # The flat's row as the company ordered them; None: by its name.
    position: int | None = None
    # Its own check-in and check-out hours, or the defaults: busy nights go by them.
    check_in_hour: int = 14
    check_out_hour: int = 12


class GanttDataResponse(BaseModel):
    properties: list[GanttPropertyResponse]


# ---------- Today ----------


class TodayBookingItem(BookingResponse):
    """A whole booking: the Mini App opens these rows as booking cards (money, guest, flat)."""

    property_status: PropertyStatus | None = None


class TodayCheckResponse(BaseModel):
    check_ins: list[TodayBookingItem]
    check_outs: list[TodayBookingItem]
    in_house: list[TodayBookingItem]
    # Stays that ended before this day with money still owed, the latest first.
    past_debts: list[TodayBookingItem] = []
    # Still marked in after the last day, or never marked in after the first.
    unclosed: list[TodayBookingItem] = []
    # Money received this day; null for a caller who may not read analytics.
    received_today: Decimal | None = None


# ---------- Audit ----------


class BookingAuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    booking_id: uuid.UUID
    changed_by: uuid.UUID | None = None
    field_name: str
    old_value: str | None = None
    new_value: str | None = None
    action: BookingAuditAction
    created_at: datetime | None = None


# ---------- Full detail ----------


class BookingDetailResponse(BaseModel):
    booking: BookingResponse
    guest: GuestResponse | None = None
    payments: list[PaymentResponse]
    deposits: list[DepositResponse]
    files: list[BookingFileResponse]
    comments: list[BookingCommentResponse]
    contract: None = None  # BookingContractResponse placeholder
    audit_logs: list[BookingAuditLogResponse]
    guest_stays: int = 0
    people: dict[uuid.UUID, str] = {}


class PropertyBlockCreate(BaseModel):
    """Nights to close: start_date is the first night, end_date the day after the
    last one (like a check-out)."""

    start_date: date
    end_date: date
    reason: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def _at_least_one_night(self):
        if self.end_date <= self.start_date:
            raise ValueError("end_date must be after start_date")
        # The flat's calendar counts a day before and after a block: at year 1 or 9999 there is none,
        # and the catalogue of every host's flats would answer with an error.
        if self.start_date.year < 2000 or self.end_date.year > 2100:
            raise ValueError("dates must be between 2000 and 2100")
        return self


class PropertyBlockResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    property_id: uuid.UUID
    start_date: date
    end_date: date
    reason: str | None = None
    created_at: datetime | None = None
    # Taken from a platform calendar: that calendar keeps it; source is that platform.
    feed_id: uuid.UUID | None = None
    source: str | None = None


class CalendarFeedCreate(BaseModel):
    """A platform's iCal link of the flat (Airbnb: Calendar > Availability > Export)."""

    name: str = Field(min_length=1, max_length=100)
    url: str = Field(max_length=2000, pattern=r"^https?://\S+$")


class CalendarFeedResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    url: str
    last_synced_at: datetime | None = None
    last_error: str | None = None
    # Day's link to paste into this same platform: without the nights read from it.
    export_url: str | None = None
