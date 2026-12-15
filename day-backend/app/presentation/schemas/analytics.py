"""Analytics Pydantic schemas for request/response models."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from pydantic import BaseModel, ConfigDict

from app.domain.analytics.value_objects import Granularity, PeriodPreset

# ---------- Request Schemas ----------


class AnalyticsFilters(BaseModel):
    """Query parameters for analytics endpoints."""

    date_from: date | None = None
    date_to: date | None = None
    period: PeriodPreset | None = None
    granularity: Granularity = Granularity.DAY
    property_id: list[uuid.UUID] | None = None
    source: str | None = None


# ---------- Response Schemas ----------


class PropertyMetricsResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    property_id: uuid.UUID
    property_name: str
    property_internal_name: str
    #: All the income: room_revenue + other_income.
    revenue: Decimal
    #: Stays by the night plus stays by the hour (the night audit at 04:00 tells them apart).
    room_revenue: Decimal = Decimal("0")
    by_night_revenue: Decimal = Decimal("0")
    hourly_revenue: Decimal = Decimal("0")
    #: Prepayments kept after a cancellation and deposits kept: in no ADR, RevPAR or occupancy.
    other_income: Decimal = Decimal("0")
    #: room_revenue / booked_nights; 0 with no night sold (the screens show a dash).
    adr: Decimal
    revpar: Decimal
    expenses: Decimal
    profit: Decimal
    commission: Decimal
    # Split so the operator can see which half moved: rent and utilities are
    # paid whether the flat was let or not, cleaning and consumables only when
    # guests came.
    fixed_costs: Decimal
    variable_costs: Decimal
    # The expense journal for this flat, voided ones left out.
    recorded_expenses: Decimal
    vacancy_days: Decimal
    #: The nights the flat was on sale in the period, from its sales start.
    available_nights: Decimal = Decimal("0")
    occupancy_rate: Decimal
    #: booked_nights / by_night_bookings.
    avg_stay_duration: Decimal
    total_bookings: int
    by_night_bookings: int = 0
    hourly_bookings: int = 0
    #: Whole nights: the 04:00 moments inside the stays.
    booked_nights: Decimal


class SourceTotalsResponse(BaseModel):
    """What one booking source brought in the period."""

    source: str
    revenue: Decimal
    commission: Decimal
    bookings: int


class ExpenseCategoryTotalResponse(BaseModel):
    category: str
    amount: Decimal


class NightConflictResponse(BaseModel):
    property_id: uuid.UUID
    night: date
    booking_ids: list[uuid.UUID]


class AnalyticsSummaryResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    total_revenue: Decimal
    total_room_revenue: Decimal = Decimal("0")
    total_by_night_revenue: Decimal = Decimal("0")
    total_hourly_revenue: Decimal = Decimal("0")
    total_other_income: Decimal = Decimal("0")
    total_expenses: Decimal
    total_profit: Decimal
    total_commission: Decimal
    total_fixed_costs: Decimal
    total_variable_costs: Decimal
    # The expense journal: the flats' and the whole company's.
    total_recorded_expenses: Decimal
    #: The journal's expenses of no flat: total_profit = the flats' profits - these.
    general_expenses: Decimal = Decimal("0")
    overall_adr: Decimal
    overall_revpar: Decimal
    overall_occupancy_rate: Decimal
    avg_stay_duration: Decimal
    total_bookings: int
    total_by_night_bookings: int = 0
    total_hourly_bookings: int = 0
    total_booked_nights: Decimal
    total_available_nights: Decimal = Decimal("0")
    total_vacancy_days: Decimal
    properties_count: int
    #: Nights two live bookings of one flat claim: errors in the data, each night counted once.
    night_conflicts: list[NightConflictResponse] = []
    # Where the money came from and where it went, the largest first.
    by_source: list[SourceTotalsResponse] = []
    expenses_by_category: list[ExpenseCategoryTotalResponse] = []


class AnalyticsMetricsResponse(BaseModel):
    """Full analytics response: summary + per-property breakdown."""

    summary: AnalyticsSummaryResponse
    properties: list[PropertyMetricsResponse]
    date_from: date
    date_to: date


class TimeSeriesPointResponse(BaseModel):
    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={Decimal: float},
    )

    period_start: date | None = None
    period_label: str
    revenue: Decimal
    room_revenue: Decimal = Decimal("0")
    other_income: Decimal = Decimal("0")
    bookings_count: int
    booked_nights: Decimal
    occupancy_rate: Decimal


class TimeSeriesResponse(BaseModel):
    """Time series analytics response."""

    data: list[TimeSeriesPointResponse]
    granularity: Granularity
    date_from: date
    date_to: date


class ExportResponse(BaseModel):
    """CSV export response metadata."""

    filename: str
    content_type: str = "text/csv"


class MethodTotalResponse(BaseModel):
    method: str
    amount: Decimal


class PaymentsSummaryResponse(BaseModel):
    """The money of the period's bookings: received by method, owed by the guests for
    their stays; and the deposits held now, whatever the period."""

    received: list[MethodTotalResponse]
    owed: Decimal
    owing_bookings: int
    deposits_on_hand: Decimal
    deposits_count: int
    date_from: date
    date_to: date
