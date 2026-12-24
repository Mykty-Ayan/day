"""SQL implementation of the AnalyticsRepository."""

from __future__ import annotations

import uuid
from bisect import bisect_left
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import Numeric, case, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.domain.analytics.entities import PaymentsSummary, PropertyMetrics, SourceTotals, TimeSeriesPoint
from app.domain.analytics.ledger import (
    BookingRecord,
    LedgerLine,
    NightConflict,
    Tally,
    ledger_lines,
    night_conflicts,
    tally,
)
from app.domain.analytics.repositories import AnalyticsRepository
from app.domain.analytics.value_objects import Granularity
from app.infrastructure.models.booking import BookingDepositModel, BookingModel, BookingPaymentModel
from app.infrastructure.models.property import PropertyModel

# Commission rate for platform bookings (Booking.com / Airbnb)
_COMMISSION_RATES: dict[str, Decimal] = {
    "booking": Decimal("0.15"),
    "airbnb": Decimal("0.03"),
}


_CENT = Decimal("0.01")


class SqlAnalyticsRepository(AnalyticsRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_property_metrics(
        self,
        company_id: uuid.UUID,
        date_from: date,
        date_to: date,
        *,
        property_ids: list[uuid.UUID] | None = None,
        source: list[str] | None = None,
    ) -> list[PropertyMetrics]:
        """Each flat's period by the night audit rule (domain/analytics/ledger.py)."""
        if (date_to - date_from).days <= 0:
            return []
        if property_ids is not None and len(property_ids) == 0:
            return []
        flats = await self._flats(company_id, property_ids)
        lines = await self._lines(company_id, date_from, date_to, property_ids=property_ids, source=source)
        tallies = tally(lines, date_from, date_to)
        starts = await self._flat_starts(company_id, list(flats))

        result: list[PropertyMetrics] = []
        for pid, (name, internal_name) in flats.items():
            pm = PropertyMetrics(property_id=pid, property_name=name, property_internal_name=internal_name)
            _fill(pm, tallies.get(pid, Tally()), Decimal(_days_on_offer(starts.get(pid), date_from, date_to)))
            result.append(pm)
        return sorted(result, key=lambda p: p.revenue, reverse=True)

    async def get_night_conflicts(
        self,
        company_id: uuid.UUID,
        date_from: date,
        date_to: date,
        *,
        property_ids: list[uuid.UUID] | None = None,
    ) -> list[NightConflict]:
        if property_ids is not None and len(property_ids) == 0:
            return []
        # Every live booking, whatever its source: a clash with a stay from another source is a clash.
        lines = await self._lines(company_id, date_from, date_to, property_ids=property_ids, source=None)
        return night_conflicts(lines, date_from, date_to)

    async def _flats(
        self, company_id: uuid.UUID, property_ids: list[uuid.UUID] | None
    ) -> dict[uuid.UUID, tuple[str, str]]:
        """The company's flats on the report: every one not archived, sold or not."""
        stmt = select(PropertyModel.id, PropertyModel.name, PropertyModel.internal_name).where(
            PropertyModel.company_id == company_id, PropertyModel.status.notin_(["archived"])
        )
        if property_ids is not None:
            stmt = stmt.where(PropertyModel.id.in_(property_ids))
        return {row.id: (row.name, row.internal_name) for row in (await self._session.execute(stmt)).all()}

    async def _lines(
        self,
        company_id: uuid.UUID,
        date_from: date,
        date_to: date,
        *,
        property_ids: list[uuid.UUID] | None,
        source: list[str] | None,
    ) -> list[LedgerLine]:
        """The ledger lines of the bookings that may fall in [date_from, date_to).

        The bookings are read a day wider than the period, as the night audit moves a day back
        what came in before 04:00; ledger.tally keeps the period exactly. Summed in Python, not
        SQL: a company has hundreds of bookings a month. A ledger table is the upgrade if that grows.
        """
        signed = case(
            (BookingPaymentModel.type == "payment", cast(BookingPaymentModel.amount, Numeric(12, 2))),
            else_=cast(-BookingPaymentModel.amount, Numeric(12, 2)),
        )
        paid = (
            select(BookingPaymentModel.booking_id, func.sum(signed).label("net"))
            .where(BookingPaymentModel.status == "completed")
            .group_by(BookingPaymentModel.booking_id)
            .subquery("paid")
        )
        kept = (
            select(
                BookingDepositModel.booking_id,
                func.sum(cast(BookingDepositModel.held_amount, Numeric(12, 2))).label("kept"),
            )
            .where(BookingDepositModel.status.in_(["held", "partially_held"]))
            .group_by(BookingDepositModel.booking_id)
            .subquery("deposit_kept")
        )
        stmt = (
            select(
                BookingModel.id,
                BookingModel.property_id,
                BookingModel.check_in,
                BookingModel.check_out,
                BookingModel.total_price,
                BookingModel.source,
                BookingModel.status,
                func.coalesce(paid.c.net, 0).label("paid"),
                func.coalesce(kept.c.kept, 0).label("deposit_kept"),
            )
            .join(PropertyModel, PropertyModel.id == BookingModel.property_id)
            .outerjoin(paid, paid.c.booking_id == BookingModel.id)
            .outerjoin(kept, kept.c.booking_id == BookingModel.id)
            .where(
                BookingModel.company_id == company_id,
                PropertyModel.company_id == company_id,
                PropertyModel.status.notin_(["archived"]),
                BookingModel.check_in < date_to + timedelta(days=1),
                BookingModel.check_out > date_from,
            )
        )
        if property_ids is not None:
            stmt = stmt.where(BookingModel.property_id.in_(property_ids))
        if source is not None:
            stmt = stmt.where(BookingModel.source.in_(source))

        audit_hour = settings.NIGHT_AUDIT_HOUR
        lines: list[LedgerLine] = []
        for row in (await self._session.execute(stmt)).all():
            record = BookingRecord(
                booking_id=row.id,
                property_id=row.property_id,
                check_in=row.check_in,
                check_out=row.check_out,
                price=Decimal(str(row.total_price or 0)),
                source=row.source or "direct",
                cancelled=row.status == "cancelled",
                paid=Decimal(str(row.paid)),
                deposit_kept=Decimal(str(row.deposit_kept)),
            )
            lines.extend(ledger_lines(record, audit_hour))
        return lines

    async def _flat_starts(self, company_id: uuid.UUID, property_ids: list[uuid.UUID]) -> dict[uuid.UUID, date]:
        """The day each flat counts from in the occupancy: its sales start, as the owner wrote it.

        A flat with none written counts as before: from the day it came into Day, or its first
        stay if one was written in for nights before that. created_at is in UTC: in Almaty
        (UTC+5) a flat added between midnight and 05:00 starts a day early."""
        if not property_ids:
            return {}
        first_stay = (
            select(BookingModel.property_id, func.min(BookingModel.check_in).label("first"))
            .where(BookingModel.company_id == company_id, BookingModel.status.notin_(["cancelled"]))
            .where(BookingModel.property_id.in_(property_ids))
            .group_by(BookingModel.property_id)
            .subquery("first_stay")
        )
        stmt = (
            select(
                PropertyModel.id,
                func.coalesce(
                    PropertyModel.sales_start_date,
                    func.least(func.date(PropertyModel.created_at), func.date(first_stay.c.first)),
                ),
            )
            .outerjoin(first_stay, first_stay.c.property_id == PropertyModel.id)
            .where(PropertyModel.company_id == company_id, PropertyModel.id.in_(property_ids))
        )
        return {pid: start for pid, start in (await self._session.execute(stmt)).all()}

    async def get_payments_summary(
        self,
        company_id: uuid.UUID,
        date_from: date,
        date_to: date,
        *,
        property_ids: list[uuid.UUID] | None = None,
        source: list[str] | None = None,
    ) -> PaymentsSummary:
        """The bookings of the period as the revenue takes them (their nights touch it):
        the payments by method, what their guests still owe; and the deposits on hand."""
        summary = PaymentsSummary()
        if property_ids is not None and len(property_ids) == 0:
            return summary
        signed = case(
            (BookingPaymentModel.type == "payment", cast(BookingPaymentModel.amount, Numeric(12, 2))),
            else_=cast(-BookingPaymentModel.amount, Numeric(12, 2)),
        )
        in_period = [
            BookingModel.company_id == company_id,
            BookingModel.check_in < date_to,
            BookingModel.check_out > date_from,
        ]
        if property_ids is not None:
            in_period.append(BookingModel.property_id.in_(property_ids))
        if source is not None:
            in_period.append(BookingModel.source.in_(source))

        by_method = (
            select(BookingPaymentModel.method, func.sum(signed).label("net"))
            .join(BookingModel, BookingModel.id == BookingPaymentModel.booking_id)
            .where(*in_period, BookingPaymentModel.status == "completed")
            .group_by(BookingPaymentModel.method)
        )
        for row in (await self._session.execute(by_method)).all():
            net = Decimal(str(row.net or 0))
            if net:
                summary.received_by_method[row.method] = net

        # What each live stay still owes: its price less what came in for it.
        paid = (
            select(BookingPaymentModel.booking_id, func.sum(signed).label("net"))
            .where(BookingPaymentModel.status == "completed")
            .group_by(BookingPaymentModel.booking_id)
            .subquery("paid")
        )
        debt = cast(BookingModel.total_price, Numeric(12, 2)) - func.coalesce(paid.c.net, 0)
        owing = (
            select(func.count(), func.coalesce(func.sum(debt), 0))
            .select_from(BookingModel)
            .outerjoin(paid, paid.c.booking_id == BookingModel.id)
            .where(*in_period, BookingModel.status.notin_(["cancelled"]), debt > 0)
        )
        count, owed = (await self._session.execute(owing)).one()
        summary.owing_bookings, summary.owed = int(count), Decimal(str(owed))

        # Deposits taken and still held for the guest, whenever the stay is.
        on_hand = (
            select(func.count(), func.coalesce(func.sum(cast(BookingDepositModel.amount, Numeric(12, 2))), 0))
            .join(BookingModel, BookingModel.id == BookingDepositModel.booking_id)
            .where(BookingModel.company_id == company_id, BookingDepositModel.status == "paid")
        )
        if property_ids is not None:
            on_hand = on_hand.where(BookingModel.property_id.in_(property_ids))
        if source is not None:
            on_hand = on_hand.where(BookingModel.source.in_(source))
        count, held = (await self._session.execute(on_hand)).one()
        summary.deposits_count, summary.deposits_on_hand = int(count), Decimal(str(held))
        return summary

    async def get_time_series(
        self,
        company_id: uuid.UUID,
        date_from: date,
        date_to: date,
        granularity: Granularity,
        *,
        property_ids: list[uuid.UUID] | None = None,
        source: list[str] | None = None,
    ) -> list[TimeSeriesPoint]:
        # Generate period buckets
        buckets = _generate_buckets(date_from, date_to, granularity)
        if not buckets:
            return []
        if property_ids is not None and len(property_ids) == 0:
            return []

        # The flats on offer, each from its sales start: the metrics' flats and lines.
        flat_ids = list(await self._flats(company_id, property_ids))
        starts = await self._flat_starts(company_id, flat_ids)
        lines = await self._lines(company_id, date_from, date_to, property_ids=property_ids, source=source)
        # By day, so that each bucket takes its own lines and not every line for every bucket.
        lines.sort(key=lambda line: line.day)
        days = [line.day for line in lines]

        result: list[TimeSeriesPoint] = []
        for bucket_start, bucket_end, label in buckets:
            total_available = sum(_days_on_offer(starts.get(pid), bucket_start, bucket_end) for pid in flat_ids)
            in_bucket = lines[bisect_left(days, bucket_start) : bisect_left(days, bucket_end)]
            tallies = tally(in_bucket, bucket_start, bucket_end).values()
            room = sum((t.room_revenue for t in tallies), Decimal("0"))
            other = sum((t.other_income for t in tallies), Decimal("0"))
            nights = Decimal(sum(len(t.nights) for t in tallies))
            occupancy = Decimal("0")
            if total_available > 0:
                occupancy = nights / Decimal(total_available) * 100
            result.append(
                TimeSeriesPoint(
                    period_start=bucket_start,
                    period_label=label,
                    revenue=(room + other).quantize(_CENT),
                    room_revenue=room.quantize(_CENT),
                    other_income=other.quantize(_CENT),
                    # A stay counts where it begins: its first night, or its hours.
                    bookings_count=sum(len(t.arrivals) for t in tallies),
                    booked_nights=nights,
                    occupancy_rate=occupancy.quantize(_CENT),
                )
            )

        return result


def _fill(pm: PropertyMetrics, t: Tally, available: Decimal) -> None:
    """One flat's figures from its lines in the period (USALI, owner 14 Dec 2026)."""
    pm.by_night_revenue = t.by_night_revenue.quantize(_CENT)
    pm.hourly_revenue = t.hourly_revenue.quantize(_CENT)
    pm.room_revenue = pm.by_night_revenue + pm.hourly_revenue
    pm.other_income = t.other_income.quantize(_CENT)
    pm.revenue = pm.room_revenue + pm.other_income
    pm.booked_nights = Decimal(len(t.nights))
    pm.by_night_bookings = len(t.by_night_bookings)
    pm.hourly_bookings = len(t.hourly_bookings)
    pm.total_bookings = pm.by_night_bookings + pm.hourly_bookings
    pm.available_nights = available
    pm.vacancy_days = max(Decimal("0"), available - pm.booked_nights)
    # The platform takes its cut of the room and of a prepayment it passed on; a deposit is the host's.
    for name, by in t.by_source.items():
        rate = _COMMISSION_RATES.get(name, Decimal("0"))
        part = SourceTotals(
            revenue=(by.room + by.kept_prepayments + by.kept_deposits).quantize(_CENT),
            commission=((by.room + by.kept_prepayments) * rate).quantize(_CENT),
            bookings=len(by.bookings),
        )
        pm.commission += part.commission
        pm.by_source[name] = part
    # ADR and RevPAR take the same room revenue: then RevPAR = ADR x occupancy.
    if pm.booked_nights > 0:
        pm.adr = pm.room_revenue / pm.booked_nights
    if available > 0:
        pm.revpar = pm.room_revenue / available
        pm.occupancy_rate = pm.booked_nights / available * 100
    if pm.by_night_bookings > 0:
        pm.avg_stay_duration = pm.booked_nights / pm.by_night_bookings


def _days_on_offer(start: date | None, date_from: date, date_to: date) -> int:
    """The days of [date_from, date_to) a flat was there to let, from its start on."""
    first = max(date_from, start) if start is not None else date_from
    return max((date_to - first).days, 0)


def _generate_buckets(
    date_from: date, date_to: date, granularity: Granularity
) -> list[tuple[date, date, str]]:
    """Generate (start, end, label) tuples for each time bucket."""
    buckets: list[tuple[date, date, str]] = []
    current = date_from

    while current < date_to:
        if granularity == Granularity.DAY:
            end = current + timedelta(days=1)
            label = current.strftime("%b %d")
        elif granularity == Granularity.WEEK:
            end = current + timedelta(days=7)
            label = f"{current.strftime('%b %d')} – {(end - timedelta(days=1)).strftime('%b %d')}"
        else:  # MONTH
            if current.month == 12:
                end = date(current.year + 1, 1, 1)
            else:
                end = date(current.year, current.month + 1, 1)
            label = current.strftime("%b %Y")

        end = min(end, date_to)
        buckets.append((current, end, label))
        current = end

    return buckets
