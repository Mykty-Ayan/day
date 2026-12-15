"""Analytics domain entities (read models)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from app.domain.analytics.ledger import NightConflict


@dataclass
class SourceTotals:
    """What one booking source brought: the money in, the platform's cut, the bookings."""

    revenue: Decimal = Decimal("0")
    commission: Decimal = Decimal("0")
    bookings: int = 0


@dataclass
class PropertyMetrics:
    """Aggregated metrics for a single property over a period."""

    property_id: uuid.UUID = field(default_factory=uuid.uuid4)
    property_name: str = ""
    property_internal_name: str = ""
    #: All the income: the rooms' and the other.
    revenue: Decimal = Decimal("0")
    #: Income from the rooms: the stays by the night and by the hour.
    room_revenue: Decimal = Decimal("0")
    by_night_revenue: Decimal = Decimal("0")
    hourly_revenue: Decimal = Decimal("0")
    #: Prepayments kept after a cancellation and deposits kept. Money, but no stay:
    #: left out of ADR, RevPAR, occupancy and the bookings.
    other_income: Decimal = Decimal("0")
    adr: Decimal = Decimal("0")  # Average Daily Rate: room revenue / nights sold; 0 with no night
    revpar: Decimal = Decimal("0")  # Revenue Per Available Room-night: room revenue / nights on offer
    #: Everything the flat cost over the period: commission, rent, utilities,
    #: cleaning and consumables. Split below, because an operator who cannot see
    #: which part grew cannot do anything about it.
    expenses: Decimal = Decimal("0")
    profit: Decimal = Decimal("0")
    commission: Decimal = Decimal("0")
    #: Rent to the flat's owner plus utilities — paid whether it was let or not.
    fixed_costs: Decimal = Decimal("0")
    #: Cleaning and consumables — paid because guests came.
    variable_costs: Decimal = Decimal("0")
    #: What the expense journal says was spent on this flat (voided ones left out).
    recorded_expenses: Decimal = Decimal("0")
    #: The nights the flat was on sale in the period, from its sales start.
    available_nights: Decimal = Decimal("0")
    #: Nights on offer and not sold. Hours sell no night (the night audit rule, ledger.py).
    vacancy_days: Decimal = Decimal("0")
    occupancy_rate: Decimal = Decimal("0")
    #: Nights sold / stays by the night.
    avg_stay_duration: Decimal = Decimal("0")
    #: Stays by the night plus stays by the hour; cancelled ones are none.
    total_bookings: int = 0
    by_night_bookings: int = 0
    hourly_bookings: int = 0
    #: Whole nights: the night audit moments inside the stays.
    booked_nights: Decimal = Decimal("0")
    #: The revenue above by where the bookings came from ("direct", "airbnb", ...).
    by_source: dict[str, SourceTotals] = field(default_factory=dict)


@dataclass
class TimeSeriesPoint:
    """A single data point in a time series."""

    period_start: date | None = None
    period_label: str = ""
    #: All the income of the bucket: the rooms' and the other.
    revenue: Decimal = Decimal("0")
    room_revenue: Decimal = Decimal("0")
    other_income: Decimal = Decimal("0")
    bookings_count: int = 0
    # Nights sold in this bucket (see ledger.py: hours sell none).
    booked_nights: Decimal = Decimal("0")
    occupancy_rate: Decimal = Decimal("0")


@dataclass
class AnalyticsSummary:
    """Overall summary metrics across all properties."""

    #: All the income: the rooms' and the other.
    total_revenue: Decimal = Decimal("0")
    total_room_revenue: Decimal = Decimal("0")
    total_by_night_revenue: Decimal = Decimal("0")
    total_hourly_revenue: Decimal = Decimal("0")
    total_other_income: Decimal = Decimal("0")
    total_expenses: Decimal = Decimal("0")
    total_profit: Decimal = Decimal("0")
    total_commission: Decimal = Decimal("0")
    total_fixed_costs: Decimal = Decimal("0")
    total_variable_costs: Decimal = Decimal("0")
    #: The expense journal for the period: the flats' plus the whole company's.
    total_recorded_expenses: Decimal = Decimal("0")
    #: The journal's expenses of no flat (taxi, the office): the total profit is the flats'
    #: profits less these, whichever flats the report is about.
    general_expenses: Decimal = Decimal("0")
    overall_adr: Decimal = Decimal("0")
    overall_revpar: Decimal = Decimal("0")
    overall_occupancy_rate: Decimal = Decimal("0")
    avg_stay_duration: Decimal = Decimal("0")
    total_bookings: int = 0
    total_by_night_bookings: int = 0
    total_hourly_bookings: int = 0
    total_booked_nights: Decimal = Decimal("0")
    total_available_nights: Decimal = Decimal("0")
    total_vacancy_days: Decimal = Decimal("0")
    properties_count: int = 0
    #: Nights two live bookings of one flat claim: an error in the data, counted once.
    night_conflicts: list[NightConflict] = field(default_factory=list)
    #: The revenue and commission by booking source, for «where the money came from».
    by_source: dict[str, SourceTotals] = field(default_factory=dict)
    #: The journal's expenses in the total by category, for «where the money went».
    expenses_by_category: dict[str, Decimal] = field(default_factory=dict)


@dataclass
class PaymentsSummary:
    """The money of the period's bookings: what came in by way of paying, what the
    guests still owe for their stays, and the deposits held now."""

    #: Payments less refunds, by method ("cash", "card", "transfer").
    received_by_method: dict[str, Decimal] = field(default_factory=dict)
    owed: Decimal = Decimal("0")
    owing_bookings: int = 0
    #: Deposits taken and not yet returned or kept: a state now, not of the period.
    deposits_on_hand: Decimal = Decimal("0")
    deposits_count: int = 0
