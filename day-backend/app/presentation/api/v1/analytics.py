"""Analytics API routes (Phase 5)."""

from __future__ import annotations

import csv
import io
import uuid
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.analytics.calculate_metrics import (
    CalculateMetricsInput,
    CalculateMetricsService,
)
from app.application.analytics.get_time_series import (
    GetTimeSeriesInput,
    GetTimeSeriesService,
)
from app.application.booking.stay_rules import company_now
from app.domain.analytics.value_objects import Granularity, PeriodPreset
from app.domain.auth.permissions import Permission
from app.infrastructure.database import get_session
from app.infrastructure.repositories.analytics import SqlAnalyticsRepository
from app.infrastructure.repositories.expenses import SqlExpenseRepository
from app.infrastructure.repositories.property import SqlPropertyCostsRepository
from app.infrastructure.repositories.settings import SqlCompanySettingsRepository
from app.presentation.api.deps import get_company_id, require
from app.presentation.schemas.analytics import (
    AnalyticsMetricsResponse,
    AnalyticsSummaryResponse,
    ExpenseCategoryTotalResponse,
    MethodTotalResponse,
    NightConflictResponse,
    PaymentsSummaryResponse,
    PropertyMetricsResponse,
    SourceTotalsResponse,
    TimeSeriesPointResponse,
    TimeSeriesResponse,
)

analytics_router = APIRouter(prefix="/analytics", tags=["analytics"])

# Five years. The chart makes a point for every day of the period, in the one process that
# answers everyone: a report over the years 1 to 9999 would stop Day for every company.
MAX_REPORT_DAYS = 5 * 366


async def _today(session: AsyncSession, company_id: uuid.UUID) -> date:
    """The company's today: after its midnight the server's clock is still on yesterday."""
    return (await company_now(SqlCompanySettingsRepository(session), company_id)).date()


def _resolve_dates(
    date_from: date | None,
    date_to: date | None,
    period: PeriodPreset | None,
    today: date,
) -> tuple[date, date]:
    """Resolve date range from explicit dates or period preset."""
    if date_from and date_to:
        if (date_to - date_from).days > MAX_REPORT_DAYS:
            raise HTTPException(status_code=400, detail="A report covers at most five years")
        return date_from, date_to

    if period is None:
        period = PeriodPreset.MONTH

    # date_to is the first day after the period: a preset must not lose today.
    tomorrow = today + timedelta(days=1)
    if period == PeriodPreset.WEEK:
        return today - timedelta(days=7), tomorrow
    elif period == PeriodPreset.MONTH:
        return today - timedelta(days=30), tomorrow
    elif period == PeriodPreset.QUARTER:
        return today - timedelta(days=90), tomorrow
    elif period == PeriodPreset.YEAR:
        return today - timedelta(days=365), tomorrow
    else:
        # CUSTOM requires explicit dates
        if not date_from or not date_to:
            return today - timedelta(days=30), tomorrow
        return date_from, date_to


@analytics_router.get(
    "/metrics",
    response_model=AnalyticsMetricsResponse,
    dependencies=[Depends(require(Permission.ANALYTICS_READ))],
)
async def get_metrics(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    period: PeriodPreset | None = Query(default=None),
    property_id: list[uuid.UUID] | None = Query(default=None),
    source: list[str] | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    resolved_from, resolved_to = _resolve_dates(date_from, date_to, period, await _today(session, company_id))

    repo = SqlAnalyticsRepository(session)
    svc = CalculateMetricsService(repo, SqlPropertyCostsRepository(session), SqlExpenseRepository(session))

    try:
        result = await svc.execute(
            CalculateMetricsInput(
                company_id=company_id,
                date_from=resolved_from,
                date_to=resolved_to,
                property_ids=property_id,
                source=source,
            )
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return AnalyticsMetricsResponse(
        summary=AnalyticsSummaryResponse(
            total_revenue=result.summary.total_revenue,
            total_room_revenue=result.summary.total_room_revenue,
            total_by_night_revenue=result.summary.total_by_night_revenue,
            total_hourly_revenue=result.summary.total_hourly_revenue,
            total_other_income=result.summary.total_other_income,
            total_expenses=result.summary.total_expenses,
            total_profit=result.summary.total_profit,
            total_commission=result.summary.total_commission,
            total_fixed_costs=result.summary.total_fixed_costs,
            total_variable_costs=result.summary.total_variable_costs,
            total_recorded_expenses=result.summary.total_recorded_expenses,
            general_expenses=result.summary.general_expenses,
            overall_adr=result.summary.overall_adr,
            overall_revpar=result.summary.overall_revpar,
            overall_occupancy_rate=result.summary.overall_occupancy_rate,
            avg_stay_duration=result.summary.avg_stay_duration,
            total_bookings=result.summary.total_bookings,
            total_by_night_bookings=result.summary.total_by_night_bookings,
            total_hourly_bookings=result.summary.total_hourly_bookings,
            total_booked_nights=result.summary.total_booked_nights,
            total_available_nights=result.summary.total_available_nights,
            total_vacancy_days=result.summary.total_vacancy_days,
            properties_count=result.summary.properties_count,
            night_conflicts=[
                NightConflictResponse(property_id=c.property_id, night=c.night, booking_ids=list(c.booking_ids))
                for c in result.summary.night_conflicts
            ],
            by_source=[
                SourceTotalsResponse(
                    source=name, revenue=part.revenue, commission=part.commission, bookings=part.bookings
                )
                for name, part in sorted(
                    result.summary.by_source.items(), key=lambda item: item[1].revenue, reverse=True
                )
            ],
            expenses_by_category=[
                ExpenseCategoryTotalResponse(category=category, amount=amount)
                for category, amount in sorted(
                    result.summary.expenses_by_category.items(), key=lambda item: item[1], reverse=True
                )
            ],
        ),
        properties=[
            PropertyMetricsResponse(
                property_id=pm.property_id,
                property_name=pm.property_name,
                property_internal_name=pm.property_internal_name,
                revenue=pm.revenue,
                room_revenue=pm.room_revenue,
                by_night_revenue=pm.by_night_revenue,
                hourly_revenue=pm.hourly_revenue,
                other_income=pm.other_income,
                adr=pm.adr,
                revpar=pm.revpar,
                expenses=pm.expenses,
                profit=pm.profit,
                fixed_costs=pm.fixed_costs,
                variable_costs=pm.variable_costs,
                recorded_expenses=pm.recorded_expenses,
                commission=pm.commission,
                vacancy_days=pm.vacancy_days,
                available_nights=pm.available_nights,
                occupancy_rate=pm.occupancy_rate,
                avg_stay_duration=pm.avg_stay_duration,
                total_bookings=pm.total_bookings,
                by_night_bookings=pm.by_night_bookings,
                hourly_bookings=pm.hourly_bookings,
                booked_nights=pm.booked_nights,
            )
            for pm in result.properties
        ],
        date_from=resolved_from,
        date_to=resolved_to,
    )


@analytics_router.get(
    "/payments",
    response_model=PaymentsSummaryResponse,
    dependencies=[Depends(require(Permission.ANALYTICS_READ))],
)
async def get_payments(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    period: PeriodPreset | None = Query(default=None),
    property_id: list[uuid.UUID] | None = Query(default=None),
    source: list[str] | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    resolved_from, resolved_to = _resolve_dates(date_from, date_to, period, await _today(session, company_id))
    if resolved_to <= resolved_from:
        raise HTTPException(status_code=400, detail="date_to must be after date_from")
    result = await SqlAnalyticsRepository(session).get_payments_summary(
        company_id, resolved_from, resolved_to, property_ids=property_id, source=source
    )
    return PaymentsSummaryResponse(
        received=[
            MethodTotalResponse(method=method, amount=amount)
            for method, amount in sorted(result.received_by_method.items(), key=lambda item: item[1], reverse=True)
        ],
        owed=result.owed,
        owing_bookings=result.owing_bookings,
        deposits_on_hand=result.deposits_on_hand,
        deposits_count=result.deposits_count,
        date_from=resolved_from,
        date_to=resolved_to,
    )


@analytics_router.get(
    "/time-series",
    response_model=TimeSeriesResponse,
    dependencies=[Depends(require(Permission.ANALYTICS_READ))],
)
async def get_time_series(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    period: PeriodPreset | None = Query(default=None),
    granularity: Granularity = Query(default=Granularity.DAY),
    property_id: list[uuid.UUID] | None = Query(default=None),
    source: list[str] | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    resolved_from, resolved_to = _resolve_dates(date_from, date_to, period, await _today(session, company_id))

    repo = SqlAnalyticsRepository(session)
    svc = GetTimeSeriesService(repo)

    try:
        points = await svc.execute(
            GetTimeSeriesInput(
                company_id=company_id,
                date_from=resolved_from,
                date_to=resolved_to,
                granularity=granularity,
                property_ids=property_id,
                source=source,
            )
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return TimeSeriesResponse(
        data=[
            TimeSeriesPointResponse(
                period_start=p.period_start,
                period_label=p.period_label,
                revenue=p.revenue,
                room_revenue=p.room_revenue,
                other_income=p.other_income,
                bookings_count=p.bookings_count,
                booked_nights=p.booked_nights,
                occupancy_rate=p.occupancy_rate,
            )
            for p in points
        ],
        granularity=granularity,
        date_from=resolved_from,
        date_to=resolved_to,
    )


@analytics_router.get("/export", dependencies=[Depends(require(Permission.ANALYTICS_READ))])
async def export_csv(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    period: PeriodPreset | None = Query(default=None),
    property_id: list[uuid.UUID] | None = Query(default=None),
    source: list[str] | None = Query(default=None),
    session: AsyncSession = Depends(get_session),
    company_id: uuid.UUID = Depends(get_company_id),
):
    resolved_from, resolved_to = _resolve_dates(date_from, date_to, period, await _today(session, company_id))

    repo = SqlAnalyticsRepository(session)
    svc = CalculateMetricsService(repo, SqlPropertyCostsRepository(session), SqlExpenseRepository(session))

    try:
        result = await svc.execute(
            CalculateMetricsInput(
                company_id=company_id,
                date_from=resolved_from,
                date_to=resolved_to,
                property_ids=property_id,
                source=source,
            )
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    # Build CSV
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Property",
        "Internal Name",
        "Revenue",
        "Room revenue",
        "Other income",
        "ADR",
        "RevPAR",
        "Expenses",
        "Profit",
        "Commission",
        # Expenses = commission + journal; the planned costs are for pricing, not profit.
        "Journal expenses",
        "Planned fixed costs",
        "Planned variable costs",
        "Vacancy Days",
        "Occupancy %",
        "Avg Stay",
        "Bookings by the night",
        "Bookings by the hour",
        "Booked Nights",
        "Available Nights",
    ])
    for pm in result.properties:
        writer.writerow([
            pm.property_name,
            pm.property_internal_name,
            f"{pm.revenue:.2f}",
            f"{pm.room_revenue:.2f}",
            f"{pm.other_income:.2f}",
            f"{pm.adr:.2f}",
            f"{pm.revpar:.2f}",
            f"{pm.expenses:.2f}",
            f"{pm.profit:.2f}",
            f"{pm.commission:.2f}",
            f"{pm.recorded_expenses:.2f}",
            f"{pm.fixed_costs:.2f}",
            f"{pm.variable_costs:.2f}",
            pm.vacancy_days,
            f"{pm.occupancy_rate:.1f}",
            f"{pm.avg_stay_duration:.1f}",
            pm.by_night_bookings,
            pm.hourly_bookings,
            pm.booked_nights,
            pm.available_nights,
        ])

    # Summary rows: the expenses of no flat, then the total, which is the flats less them.
    s = result.summary
    writer.writerow([
        "GENERAL EXPENSES", "", "", "", "", "", "",
        f"{s.general_expenses:.2f}", f"{-s.general_expenses:.2f}", "", f"{s.general_expenses:.2f}",
    ])
    writer.writerow([
        "TOTAL",
        "",
        f"{s.total_revenue:.2f}",
        f"{s.total_room_revenue:.2f}",
        f"{s.total_other_income:.2f}",
        f"{s.overall_adr:.2f}",
        f"{s.overall_revpar:.2f}",
        f"{s.total_expenses:.2f}",
        f"{s.total_profit:.2f}",
        f"{s.total_commission:.2f}",
        f"{s.total_recorded_expenses:.2f}",
        "",
        "",
        s.total_vacancy_days,
        f"{s.overall_occupancy_rate:.1f}",
        f"{s.avg_stay_duration:.1f}",
        s.total_by_night_bookings,
        s.total_hourly_bookings,
        s.total_booked_nights,
        s.total_available_nights,
    ])

    output.seek(0)
    filename = f"analytics_{resolved_from}_{resolved_to}.csv"

    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
