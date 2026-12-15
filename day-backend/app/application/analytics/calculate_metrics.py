"""Use case: Calculate analytics metrics for a company."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from app.domain.analytics.entities import AnalyticsSummary, PropertyMetrics, SourceTotals
from app.domain.analytics.repositories import AnalyticsRepository
from app.domain.expenses.entities import Expense, ExpenseCategory
from app.domain.expenses.repositories import ExpenseRepository
from app.domain.property.entities import PropertyCosts
from app.domain.property.repositories import PropertyCostsRepository


@dataclass
class CalculateMetricsInput:
    company_id: uuid.UUID
    date_from: date
    date_to: date
    property_ids: list[uuid.UUID] | None = None
    source: list[str] | None = None


@dataclass
class CalculateMetricsResult:
    summary: AnalyticsSummary
    properties: list[PropertyMetrics]


class CalculateMetricsService:
    def __init__(
        self,
        analytics_repo: AnalyticsRepository,
        costs_repo: PropertyCostsRepository,
        expense_repo: ExpenseRepository | None = None,
    ) -> None:
        self._analytics_repo = analytics_repo
        self._costs_repo = costs_repo
        self._expense_repo = expense_repo

    async def execute(self, inp: CalculateMetricsInput) -> CalculateMetricsResult:
        if inp.date_to <= inp.date_from:
            raise ValueError("date_to must be after date_from")

        properties = await self._analytics_repo.get_property_metrics(
            inp.company_id,
            inp.date_from,
            inp.date_to,
            property_ids=inp.property_ids,
            source=inp.source,
        )

        # What each flat costs is stored per property and is not part of the
        # booking aggregate, so it is joined here rather than in the query.
        costs = await self._costs_repo.list_for_properties([pm.property_id for pm in properties])
        period_days = (inp.date_to - inp.date_from).days
        for pm in properties:
            _apply_costs(pm, costs.get(pm.property_id), period_days)

        # The journal is not kept by booking source: a report on one source's
        # bookings leaves it out, or all the company's costs would land on them.
        journal = await self._journal(inp) if inp.source is None else []
        listed = {pm.property_id for pm in properties}
        recorded: dict[uuid.UUID, Decimal] = {}
        summary = AnalyticsSummary()
        # What was spent for no flat (a taxi, the office) is the general expenses: the total
        # profit is the flats' profits less them, whichever flats the report is about. A flat
        # no longer on the list (archived) is no flat of any report, its costs as general.
        for expense in journal:
            if expense.property_id in listed:
                recorded[expense.property_id] = recorded.get(expense.property_id, Decimal("0")) + expense.amount
            elif expense.property_id is not None and inp.property_ids is not None:
                continue  # a flat the report is not about
            else:
                summary.general_expenses += expense.amount
            category = expense.category.value
            summary.expenses_by_category[category] = (
                summary.expenses_by_category.get(category, Decimal("0")) + expense.amount
            )
        for pm in properties:
            pm.recorded_expenses = recorded.get(pm.property_id, Decimal("0"))
            pm.expenses += pm.recorded_expenses
            pm.profit -= pm.recorded_expenses

        summary.properties_count = len(properties)
        summary.total_recorded_expenses = summary.general_expenses
        summary.total_expenses = summary.general_expenses
        summary.total_profit = -summary.general_expenses
        summary.night_conflicts = await self._analytics_repo.get_night_conflicts(
            inp.company_id, inp.date_from, inp.date_to, property_ids=inp.property_ids
        )

        for pm in properties:
            summary.total_revenue += pm.revenue
            summary.total_room_revenue += pm.room_revenue
            summary.total_by_night_revenue += pm.by_night_revenue
            summary.total_hourly_revenue += pm.hourly_revenue
            summary.total_other_income += pm.other_income
            summary.total_expenses += pm.expenses
            summary.total_profit += pm.profit
            summary.total_commission += pm.commission
            summary.total_fixed_costs += pm.fixed_costs
            summary.total_variable_costs += pm.variable_costs
            summary.total_recorded_expenses += pm.recorded_expenses
            summary.total_bookings += pm.total_bookings
            summary.total_by_night_bookings += pm.by_night_bookings
            summary.total_hourly_bookings += pm.hourly_bookings
            summary.total_booked_nights += pm.booked_nights
            summary.total_available_nights += pm.available_nights
            summary.total_vacancy_days += pm.vacancy_days
            for name, part in pm.by_source.items():
                total = summary.by_source.setdefault(name, SourceTotals())
                total.revenue += part.revenue
                total.commission += part.commission
                total.bookings += part.bookings

        # ADR and RevPAR from the same room revenue: RevPAR = ADR x occupancy. Other income
        # (kept prepayments and deposits) sells no night and stays out of all three.
        if summary.total_booked_nights > 0:
            summary.overall_adr = summary.total_room_revenue / summary.total_booked_nights
        if summary.total_available_nights > 0:
            summary.overall_revpar = summary.total_room_revenue / summary.total_available_nights
            summary.overall_occupancy_rate = summary.total_booked_nights / summary.total_available_nights * 100
        if summary.total_by_night_bookings > 0:
            summary.avg_stay_duration = summary.total_booked_nights / summary.total_by_night_bookings

        return CalculateMetricsResult(summary=summary, properties=properties)

    async def _journal(self, inp: CalculateMetricsInput) -> list[Expense]:
        """The expense journal's non-void entries for the period.

        The period ends before date_to, as it does for the bookings. Summed by the
        caller from the list rather than in SQL: a company writes tens of expenses a
        month; a GROUP BY in the repository is the upgrade if that grows.
        """
        if self._expense_repo is None:
            return []
        expenses = await self._expense_repo.list(
            inp.company_id, date_from=inp.date_from, date_to=inp.date_to - timedelta(days=1)
        )
        # Day computes the platforms' commission itself: a journal entry of it would count twice.
        # The owner's own spending is no cost of the business (owner, 14 Dec 2026).
        left_out = {ExpenseCategory.PLATFORM_COMMISSION, ExpenseCategory.OWNER_PERSONAL}
        return [e for e in expenses if e.category not in left_out]


def _apply_costs(pm: PropertyMetrics, costs: PropertyCosts | None, period_days: int) -> None:
    """Fill in the flat's planned costs, and what is left after commission.

    The owner's decision (30 Oct 2026): profit takes its costs from the expense
    journal alone, added on top of this. The planned rent, utilities, cleaning and
    consumables stay as figures for pricing, never subtracted: rent written both
    in the plan and in the journal was counted twice.
    """
    if costs is not None:
        pm.fixed_costs = costs.fixed_cost(period_days)
        # The cleaner is paid once per stay; consumables go by night.
        pm.variable_costs = (
            costs.cleaning_cost * pm.total_bookings
            + costs.consumables_per_night * pm.booked_nights
        )

    pm.expenses = pm.commission
    pm.profit = pm.revenue - pm.expenses
