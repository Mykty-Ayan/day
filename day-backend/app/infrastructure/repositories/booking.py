from __future__ import annotations

import contextlib
import re
import uuid
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import and_, case, delete, exists, func, or_, select, text, tuple_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.entities import (
    Booking,
    BookingAuditLog,
    BookingComment,
    BookingContract,
    BookingDeposit,
    BookingFile,
    BookingPayment,
    CalendarFeed,
    GroupBooking,
    Guest,
    GuestOffer,
    PropertyBlock,
)
from app.domain.booking.exceptions import BookingOverlapError, IdempotencyKeyTakenError
from app.domain.booking.repositories import (
    BookingAuditLogRepository,
    BookingCommentRepository,
    BookingContractRepository,
    BookingDepositRepository,
    BookingFileRepository,
    BookingPaymentRepository,
    BookingRepository,
    CalendarFeedRepository,
    GroupBookingRepository,
    GuestOfferRepository,
    GuestRepository,
)
from app.domain.booking.value_objects import (
    BookingAuditAction,
    BookingSource,
    BookingStatus,
    ContractStatus,
    DepositStatus,
    GroupStatus,
    PaymentMethod,
    PaymentStatus,
    PaymentType,
    RentalMode,
)
from app.domain.phone import phone_e164
from app.domain.promo.entities import PromoTerms
from app.infrastructure.models.booking import (
    BookingAuditLogModel,
    BookingCommentModel,
    BookingContractModel,
    BookingDepositModel,
    BookingFileModel,
    BookingModel,
    BookingPaymentModel,
    CalendarFeedModel,
    GroupBookingModel,
    GuestModel,
    GuestOfferModel,
    PropertyBlockModel,
    VoidedIdempotencyKeyModel,
)
from app.infrastructure.models.inventory import GuestOrderModel

# ---------- helpers ----------


def _model_to_guest(m: GuestModel) -> Guest:
    return Guest(
        id=m.id,
        company_id=m.company_id,
        name=m.name,
        phone=m.phone,
        email=m.email,
        notes=m.notes,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _model_to_booking(m: BookingModel) -> Booking:
    return Booking(
        id=m.id,
        company_id=m.company_id,
        property_id=m.property_id,
        guest_id=m.guest_id,
        group_booking_id=m.group_booking_id,
        check_in=m.check_in,
        check_out=m.check_out,
        rental_mode=RentalMode(m.rental_mode),
        source=BookingSource(m.source),
        status=BookingStatus(m.status),
        gantt_color=m.gantt_color,
        gantt_icon=m.gantt_icon,
        total_price=Decimal(str(m.total_price)),
        calculated_price=Decimal(str(m.calculated_price)),
        adults_count=m.adults_count,
        children_count=m.children_count,
        notes=m.notes,
        overbooking=m.overbooking,
        external_id=m.external_id,
        agent_id=m.agent_id,
        idempotency_key=m.idempotency_key,
        idempotency_hash=m.idempotency_hash,
        expires_at=m.expires_at,
        guest_code=m.guest_code,
        door_code=m.door_code,
        promo_code_id=m.promo_code_id,
        promo_terms=PromoTerms.from_dict(m.promo_terms) if m.promo_terms else None,
        promo_discount=Decimal(str(m.promo_discount)),
        invited_by=m.invited_by,
        rewards_account_id=m.rewards_account_id,
        rewards_used=m.rewards_used,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _model_to_group(m: GroupBookingModel) -> GroupBooking:
    return GroupBooking(
        id=m.id,
        company_id=m.company_id,
        adults_count=m.adults_count,
        children_count=m.children_count,
        status=GroupStatus(m.status),
        notes=m.notes,
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _model_to_payment(m: BookingPaymentModel) -> BookingPayment:
    return BookingPayment(
        id=m.id,
        booking_id=m.booking_id,
        amount=Decimal(str(m.amount)),
        type=PaymentType(m.type),
        method=PaymentMethod(m.method),
        status=PaymentStatus(m.status),
        note=m.note,
        paid_at=m.paid_at,
        external_id=m.external_id,
        idempotency_key=m.idempotency_key,
        idempotency_hash=m.idempotency_hash,
        created_at=m.created_at,
    )


def _model_to_deposit(m: BookingDepositModel) -> BookingDeposit:
    return BookingDeposit(
        id=m.id,
        booking_id=m.booking_id,
        amount=Decimal(str(m.amount)),
        status=DepositStatus(m.status),
        held_amount=Decimal(str(m.held_amount)),
        reason=m.reason,
        deductions=list(m.deductions or []),
        created_at=m.created_at,
        updated_at=m.updated_at,
    )


def _model_to_file(m: BookingFileModel) -> BookingFile:
    return BookingFile(
        id=m.id,
        booking_id=m.booking_id,
        file_url=m.file_url,
        file_name=m.file_name,
        file_type=m.file_type,
        created_at=m.created_at,
    )


def _model_to_comment(m: BookingCommentModel) -> BookingComment:
    return BookingComment(
        id=m.id,
        booking_id=m.booking_id,
        author_id=m.author_id,
        content=m.content,
        created_at=m.created_at,
    )


def _model_to_contract(m: BookingContractModel) -> BookingContract:
    return BookingContract(
        id=m.id,
        booking_id=m.booking_id,
        template_url=m.template_url,
        generated_url=m.generated_url,
        status=ContractStatus(m.status),
        signed_at=m.signed_at,
        created_at=m.created_at,
    )


def _model_to_audit(m: BookingAuditLogModel) -> BookingAuditLog:
    return BookingAuditLog(
        id=m.id,
        booking_id=m.booking_id,
        changed_by=m.changed_by,
        field_name=m.field_name,
        old_value=m.old_value,
        new_value=m.new_value,
        action=BookingAuditAction(m.action),
        created_at=m.created_at,
    )


_EXCLUSION_VIOLATION = "23P01"
_UNIQUE_VIOLATION = "23505"
_IDEMPOTENCY_INDEXES = {"uq_bookings_company_idempotency_key", "uq_booking_payments_booking_idempotency_key"}


@contextlib.asynccontextmanager
async def _guarded_write(session: AsyncSession):
    """Turn the database's refusals of a booking write into domain errors.

    The write runs in a savepoint, so a refusal rolls back only that write and
    the caller's transaction stays usable for its answer.
    """
    try:
        async with session.begin_nested():
            yield
    except IntegrityError as exc:
        state = getattr(exc.orig, "sqlstate", None)
        if state == _EXCLUSION_VIOLATION:
            raise BookingOverlapError() from exc
        constraint = getattr(exc.orig.__cause__, "constraint_name", None)
        if state == _UNIQUE_VIOLATION and constraint in _IDEMPOTENCY_INDEXES:
            raise IdempotencyKeyTakenError() from exc
        raise


def _digits_only(value: str) -> str:
    return re.sub(r"\D+", "", value)


def _phone_digits_expr():
    # Normalize stored phone values for search without separators.
    expr = func.coalesce(GuestModel.phone, "")
    for ch in ("+", "-", "(", ")", " ", "."):
        expr = func.replace(expr, ch, "")
    return expr


def phone_key(raw: str) -> str:
    """The digits a phone is matched on: 8…/+7…/10 digits become one Kazakh number.

    Twin of _phone_key_expr; change both together. A foreign number keeps its
    digits as typed. normalise_phone (leads) gives the same key for +7 numbers.
    """
    digits = _digits_only(raw)
    if len(digits) == 11 and digits.startswith("8"):
        return "7" + digits[1:]
    if len(digits) == 10:
        return "7" + digits
    return digits


def _phone_key_expr():
    """phone_key computed in SQL over the stored, free-form guests.phone."""
    digits = func.regexp_replace(func.coalesce(GuestModel.phone, ""), r"\D", "", "g")
    return case(
        (and_(func.length(digits) == 11, func.left(digits, 1) == "8"), func.concat("7", func.substr(digits, 2))),
        (func.length(digits) == 10, func.concat("7", digits)),
        else_=digits,
    )


def _guest_search_clause(search: str):
    query = search.strip()
    name_or_raw_phone = (GuestModel.name.ilike(f"%{query}%")) | (
        GuestModel.phone.ilike(f"%{query}%")
    )

    digits = _digits_only(query)
    if not digits:
        return name_or_raw_phone

    return name_or_raw_phone | _phone_digits_expr().ilike(f"%{digits}%")


# ---------- implementations ----------


class SqlGuestRepository(GuestRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, guest: Guest) -> Guest:
        model = GuestModel(
            id=guest.id,
            company_id=guest.company_id,
            name=guest.name,
            # Stored in one form whoever writes it: the web, the CRM, Channex, WhatsApp, the assistant.
            phone=phone_e164(guest.phone),
            email=guest.email,
            notes=guest.notes,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_guest(model)

    async def get_by_id(self, guest_id: uuid.UUID) -> Guest | None:
        result = await self._session.get(GuestModel, guest_id)
        return _model_to_guest(result) if result else None

    async def update(self, guest: Guest) -> Guest:
        model = await self._session.scalar(
            select(GuestModel).where(GuestModel.id == guest.id, GuestModel.company_id == guest.company_id)
        )
        if model is None:
            raise LookupError("Guest not found")
        model.name = guest.name
        model.phone = phone_e164(guest.phone)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_guest(model)

    async def get_by_company(
        self,
        company_id: uuid.UUID,
        *,
        offset: int = 0,
        limit: int = 50,
        search: str | None = None,
    ) -> list[Guest]:
        stmt = select(GuestModel).where(GuestModel.company_id == company_id)
        if search:
            stmt = stmt.where(_guest_search_clause(search))
        stmt = stmt.order_by(GuestModel.created_at.desc()).offset(offset).limit(limit)
        result = await self._session.scalars(stmt)
        return [_model_to_guest(m) for m in result.all()]

    async def count_by_company(
        self, company_id: uuid.UUID, *, search: str | None = None
    ) -> int:
        stmt = select(func.count()).select_from(GuestModel).where(
            GuestModel.company_id == company_id
        )
        if search:
            stmt = stmt.where(_guest_search_clause(search))
        result = await self._session.scalar(stmt)
        return result or 0

    async def search_by_name_or_phone(
        self, company_id: uuid.UUID, query: str
    ) -> list[Guest]:
        stmt = (
            select(GuestModel)
            .where(
                GuestModel.company_id == company_id,
                _guest_search_clause(query),
            )
            .limit(20)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_guest(m) for m in result.all()]

    async def list_by_phone(self, company_id: uuid.UUID, phone: str) -> list[Guest]:
        # Computed over the company's guests (company_id index); add a stored,
        # indexed key column if a company grows past tens of thousands of guests.
        key = phone_key(phone)
        if not key:
            return []
        stmt = (
            select(GuestModel)
            .where(GuestModel.company_id == company_id, _phone_key_expr() == key)
            .order_by(GuestModel.created_at, GuestModel.id)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_guest(m) for m in result.all()]

    async def find_by_phone(
        self, company_id: uuid.UUID, phone: str
    ) -> Guest | None:
        # Earlier bookings may have left duplicates of one guest; the oldest wins.
        guests = await self.list_by_phone(company_id, phone)
        return guests[0] if guests else None


class SqlBookingRepository(BookingRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, booking: Booking) -> Booking:
        model = BookingModel(
            id=booking.id,
            company_id=booking.company_id,
            property_id=booking.property_id,
            guest_id=booking.guest_id,
            group_booking_id=booking.group_booking_id,
            check_in=booking.check_in,
            check_out=booking.check_out,
            rental_mode=booking.rental_mode.value,
            source=booking.source.value,
            status=booking.status.value,
            gantt_color=booking.gantt_color,
            gantt_icon=booking.gantt_icon,
            total_price=float(booking.total_price),
            calculated_price=float(booking.calculated_price),
            adults_count=booking.adults_count,
            children_count=booking.children_count,
            notes=booking.notes,
            overbooking=booking.overbooking,
            external_id=booking.external_id,
            agent_id=booking.agent_id,
            idempotency_key=booking.idempotency_key,
            idempotency_hash=booking.idempotency_hash,
            expires_at=booking.expires_at,
            door_code=booking.door_code,
            promo_code_id=booking.promo_code_id,
            promo_terms=booking.promo_terms.to_dict() if booking.promo_terms else None,
            promo_discount=float(booking.promo_discount),
            invited_by=booking.invited_by,
            rewards_account_id=booking.rewards_account_id,
            rewards_used=booking.rewards_used,
        )
        async with _guarded_write(self._session):
            self._session.add(model)
            await self._session.flush()
        await self._session.refresh(model)
        return _model_to_booking(model)

    async def get_by_id(self, booking_id: uuid.UUID) -> Booking | None:
        result = await self._session.get(BookingModel, booking_id)
        return _model_to_booking(result) if result else None

    async def get_by_guest_code(self, code: str) -> Booking | None:
        result = await self._session.scalar(select(BookingModel).where(BookingModel.guest_code == code))
        return _model_to_booking(result) if result else None

    async def list_by_guest(self, company_id: uuid.UUID, guest_id: uuid.UUID) -> list[Booking]:
        stmt = select(BookingModel).where(BookingModel.company_id == company_id, BookingModel.guest_id == guest_id)
        return [_model_to_booking(row) for row in (await self._session.scalars(stmt)).all()]

    async def get_for_update(self, booking_id: uuid.UUID) -> Booking | None:
        # populate_existing: the row may already sit in this session from an
        # earlier read; the locked read must replace it, not return it stale.
        stmt = (
            select(BookingModel)
            .where(BookingModel.id == booking_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        result = await self._session.scalar(stmt)
        return _model_to_booking(result) if result else None

    async def lock_idempotency_key(self, company_id: uuid.UUID, key: str) -> None:
        # Held until the transaction ends. A second request with the same key
        # waits here, then finds the first one's booking instead of racing it
        # into the constraints (where the two can deadlock).
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
            {"k": f"booking-idempotency:{company_id}:{key}"},
        )

    async def list_blocks(self, property_id: uuid.UUID, date_from: date, date_to: date) -> list[PropertyBlock]:
        stmt = select(PropertyBlockModel).where(
            PropertyBlockModel.property_id == property_id,
            PropertyBlockModel.start_date < date_to,
            PropertyBlockModel.end_date > date_from,
        ).order_by(PropertyBlockModel.start_date)
        return [_model_to_block(m) for m in (await self._session.scalars(stmt)).all()]

    async def list_company_blocks(self, company_id: uuid.UUID, date_from: date, date_to: date) -> list[PropertyBlock]:
        stmt = select(PropertyBlockModel).where(
            PropertyBlockModel.company_id == company_id,
            PropertyBlockModel.start_date < date_to,
            PropertyBlockModel.end_date > date_from,
        ).order_by(PropertyBlockModel.start_date)
        return [_model_to_block(m) for m in (await self._session.scalars(stmt)).all()]

    async def add_block(self, block: PropertyBlock) -> PropertyBlock:
        model = PropertyBlockModel(
            id=block.id,
            company_id=block.company_id,
            property_id=block.property_id,
            start_date=block.start_date,
            end_date=block.end_date,
            starts_at=block.starts_at,
            ends_at=block.ends_at,
            reason=block.reason,
            created_by=block.created_by,
            feed_id=block.feed_id,
            external_uid=block.external_uid,
            source=block.source,
            reserved=block.reserved,
        )
        self._session.add(model)
        await self._session.flush()
        return _model_to_block(model)

    async def get_block(self, block_id: uuid.UUID) -> PropertyBlock | None:
        model = await self._session.get(PropertyBlockModel, block_id)
        return _model_to_block(model) if model else None

    async def delete_block(self, block_id: uuid.UUID) -> None:
        await self._session.execute(delete(PropertyBlockModel).where(PropertyBlockModel.id == block_id))

    async def list_feed_blocks(self, feed_id: uuid.UUID) -> list[PropertyBlock]:
        stmt = select(PropertyBlockModel).where(PropertyBlockModel.feed_id == feed_id)
        return [_model_to_block(m) for m in (await self._session.scalars(stmt)).all()]

    async def lock_property_calendar(self, property_id: uuid.UUID) -> None:
        # Same kind of lock as lock_idempotency_key, held until commit.
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
            {"k": f"booking-property:{property_id}"},
        )

    async def get_by_idempotency_key(self, company_id: uuid.UUID, key: str) -> Booking | None:
        result = await self._session.scalar(
            select(BookingModel).where(
                BookingModel.company_id == company_id,
                BookingModel.idempotency_key == key,
            )
        )
        return _model_to_booking(result) if result else None

    async def void_idempotency_key(self, company_id: uuid.UUID, key: str) -> None:
        # Under the key's lock nothing else voids or uses it, so checking first is enough.
        if not await self.idempotency_key_voided(company_id, key):
            self._session.add(VoidedIdempotencyKeyModel(company_id=company_id, booking_id=None, key=key))
            await self._session.flush()

    async def idempotency_key_voided(self, company_id: uuid.UUID, key: str) -> bool:
        found = await self._session.scalar(
            select(VoidedIdempotencyKeyModel.id).where(
                VoidedIdempotencyKeyModel.company_id == company_id,
                VoidedIdempotencyKeyModel.booking_id.is_(None),
                VoidedIdempotencyKeyModel.key == key,
            )
        )
        return found is not None

    async def get_by_property_and_dates(
        self,
        property_id: uuid.UUID,
        check_in: date,
        check_out: date,
        *,
        exclude_id: uuid.UUID | None = None,
        include_completed: bool = False,
    ) -> list[Booking]:
        stmt = select(BookingModel).where(
            BookingModel.property_id == property_id,
            BookingModel.status.notin_(["cancelled"] if include_completed else ["cancelled", "completed"]),
            BookingModel.check_in < check_out,
            BookingModel.check_out > check_in,
        )
        if exclude_id is not None:
            stmt = stmt.where(BookingModel.id != exclude_id)
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    def _apply_filters(
        self,
        stmt,
        *,
        status=None,
        property_id=None,
        source=None,
        search=None,
        date_from=None,
        date_to=None,
        agent_id=None,
        created_from=None,
        created_to=None,
    ):
        if created_from is not None:
            stmt = stmt.where(BookingModel.created_at >= created_from)
        if created_to is not None:
            # A whole day, as date_to is.
            stmt = stmt.where(BookingModel.created_at < created_to + timedelta(days=1))
        if agent_id is not None:
            stmt = stmt.where(BookingModel.agent_id == agent_id)
        if status is not None:
            stmt = stmt.where(BookingModel.status == status.value)
        if property_id is not None:
            stmt = stmt.where(BookingModel.property_id == property_id)
        if source is not None:
            stmt = stmt.where(BookingModel.source == source.value)
        if search and search.strip():
            stmt = stmt.join(GuestModel, BookingModel.guest_id == GuestModel.id).where(
                _guest_search_clause(search)
            )
        if date_from is not None:
            stmt = stmt.where(BookingModel.check_out >= date_from)
        if date_to is not None:
            # date_to is a whole day: compared as a date it is midnight, and a stay
            # arriving that afternoon was left out.
            stmt = stmt.where(BookingModel.check_in < date_to + timedelta(days=1))
        return stmt

    async def list_by_company(
        self,
        company_id: uuid.UUID,
        *,
        offset: int = 0,
        limit: int = 50,
        status: BookingStatus | None = None,
        property_id: uuid.UUID | None = None,
        source: BookingSource | None = None,
        search: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        agent_id: uuid.UUID | None = None,
        created_from: date | None = None,
        created_to: date | None = None,
    ) -> list[Booking]:
        stmt = select(BookingModel).where(BookingModel.company_id == company_id)
        stmt = self._apply_filters(
            stmt, status=status, property_id=property_id,
            source=source, search=search, date_from=date_from, date_to=date_to, agent_id=agent_id,
            created_from=created_from, created_to=created_to,
        )
        # The id breaks a tie of arrivals: without it two pages may share a stay and miss another.
        stmt = stmt.order_by(BookingModel.check_in.desc(), BookingModel.id.desc()).offset(offset).limit(limit)
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    async def count_by_company(
        self,
        company_id: uuid.UUID,
        *,
        status: BookingStatus | None = None,
        property_id: uuid.UUID | None = None,
        source: BookingSource | None = None,
        search: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        agent_id: uuid.UUID | None = None,
        created_from: date | None = None,
        created_to: date | None = None,
    ) -> int:
        stmt = select(func.count()).select_from(BookingModel).where(
            BookingModel.company_id == company_id
        )
        stmt = self._apply_filters(
            stmt, status=status, property_id=property_id,
            source=source, search=search, date_from=date_from, date_to=date_to, agent_id=agent_id,
            created_from=created_from, created_to=created_to,
        )
        result = await self._session.scalar(stmt)
        return result or 0

    async def list_by_property_date_range(
        self,
        property_id: uuid.UUID,
        start_date: date,
        end_date: date,
        *,
        company_id: uuid.UUID | None = None,
    ) -> list[Booking]:
        stmt = (
            select(BookingModel)
            .where(
                BookingModel.property_id == property_id,
                BookingModel.status.notin_(["cancelled"]),
                BookingModel.check_in < end_date,
                BookingModel.check_out > start_date,
            )
            .order_by(BookingModel.check_in)
        )
        if company_id is not None:
            stmt = stmt.where(BookingModel.company_id == company_id)
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    async def list_by_company_date_range(
        self,
        company_id: uuid.UUID,
        start_date: date,
        end_date: date,
    ) -> list[Booking]:
        stmt = (
            select(BookingModel)
            .where(
                BookingModel.company_id == company_id,
                BookingModel.status.notin_(["cancelled"]),
                BookingModel.check_in < end_date,
                BookingModel.check_out > start_date,
            )
            .order_by(BookingModel.check_in)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    async def list_ended_owing(
        self,
        company_id: uuid.UUID,
        before: date,
        with_orders_due: Sequence[uuid.UUID],
    ) -> list[Booking]:
        signed = case(
            (BookingPaymentModel.type == PaymentType.REFUND.value, -BookingPaymentModel.amount),
            else_=BookingPaymentModel.amount,
        )
        paid = (
            select(func.coalesce(func.sum(signed), 0))
            .where(
                BookingPaymentModel.booking_id == BookingModel.id,
                BookingPaymentModel.status == PaymentStatus.COMPLETED.value,
            )
            .scalar_subquery()
        )
        stmt = (
            select(BookingModel)
            .where(
                BookingModel.company_id == company_id,
                BookingModel.status.notin_(["cancelled", "pending"]),
                # A guest can leave before their last day: gone is gone.
                or_(BookingModel.check_out < before, BookingModel.status.in_(["checked_out", "completed"])),
                or_(BookingModel.total_price > paid, BookingModel.id.in_(with_orders_due)),
            )
            .order_by(BookingModel.check_out.desc())
        )
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    async def list_unclosed(self, company_id: uuid.UUID, before: date) -> list[Booking]:
        stmt = (
            select(BookingModel)
            .where(
                BookingModel.company_id == company_id,
                or_(
                    and_(BookingModel.status == "checked_in", BookingModel.check_out < before),
                    and_(BookingModel.status == "confirmed", BookingModel.check_in < before),
                ),
            )
            .order_by(BookingModel.check_in)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    async def list_changed(
        self,
        company_id: uuid.UUID,
        *,
        after: tuple[datetime, uuid.UUID],
        until: datetime,
        limit: int,
    ) -> list[Booking]:
        # Served by the company_id index plus a sort. Fine for hundreds of
        # bookings per company; add an index on (company_id, updated_at, id)
        # when a company grows past tens of thousands.
        stmt = (
            select(BookingModel)
            .where(
                BookingModel.company_id == company_id,
                tuple_(BookingModel.updated_at, BookingModel.id) > tuple_(*after),
                BookingModel.updated_at <= until,
            )
            .order_by(BookingModel.updated_at, BookingModel.id)
            .limit(limit)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    async def has_live_hold(
        self, company_id: uuid.UUID, guest_ids: list[uuid.UUID], sources: Sequence[str], now: datetime
    ) -> bool:
        if not guest_ids:
            return False
        found = await self._session.scalar(
            select(BookingModel.id)
            .where(
                BookingModel.company_id == company_id,
                BookingModel.guest_id.in_(guest_ids),
                BookingModel.source.in_(sources),
                BookingModel.status == BookingStatus.PENDING.value,
                BookingModel.expires_at > now,
            )
            .limit(1)
        )
        return found is not None

    async def count_live_holds(self, property_id: uuid.UUID, sources: Sequence[str], now: datetime) -> int:
        return await self._session.scalar(
            select(func.count())
            .select_from(BookingModel)
            .where(
                BookingModel.property_id == property_id,
                BookingModel.source.in_(sources),
                BookingModel.status == BookingStatus.PENDING.value,
                BookingModel.expires_at > now,
            )
        ) or 0

    async def list_expired_holds(self, now: datetime, *, limit: int) -> list[Booking]:
        # A system sweep across every company: each hold is cancelled within
        # its own company, and nothing here is shown to a caller. Rows stay
        # locked until the sweep commits; SKIP LOCKED lets several API
        # instances sweep at once without taking the same hold twice.
        # A hold with money on it is never swept: a write racing the payment
        # can put a paid booking back to pending, and cancelling it would
        # release nights the guest has paid for.
        paid = (
            select(BookingPaymentModel.id)
            .where(
                BookingPaymentModel.booking_id == BookingModel.id,
                BookingPaymentModel.type == PaymentType.PAYMENT.value,
                BookingPaymentModel.status == PaymentStatus.COMPLETED.value,
            )
            .exists()
        )
        # A deposit marked paid is money too: a guest who booked by a personal link
        # paid the Kaspi invoice, and the operator has yet to confirm.
        deposit_paid = (
            select(BookingDepositModel.id)
            .where(
                BookingDepositModel.booking_id == BookingModel.id,
                BookingDepositModel.status != DepositStatus.PENDING.value,
            )
            .exists()
        )
        stmt = (
            select(BookingModel)
            .where(
                BookingModel.status == BookingStatus.PENDING.value,
                BookingModel.expires_at.is_not(None),
                BookingModel.expires_at <= now,
                ~paid,
                ~deposit_paid,
            )
            .order_by(BookingModel.expires_at)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_booking(m) for m in result.all()]

    async def update(self, booking: Booking) -> Booking:
        stmt = (
            update(BookingModel)
            .where(BookingModel.id == booking.id)
            .values(
                property_id=booking.property_id,
                guest_id=booking.guest_id,
                group_booking_id=booking.group_booking_id,
                check_in=booking.check_in,
                check_out=booking.check_out,
                rental_mode=booking.rental_mode.value,
                source=booking.source.value,
                status=booking.status.value,
                gantt_color=booking.gantt_color,
                gantt_icon=booking.gantt_icon,
                total_price=float(booking.total_price),
                calculated_price=float(booking.calculated_price),
                adults_count=booking.adults_count,
                children_count=booking.children_count,
                notes=booking.notes,
                overbooking=booking.overbooking,
                agent_id=booking.agent_id,
                expires_at=booking.expires_at,
                door_code=booking.door_code,
                # The code and its terms are set once, when the booking is made; new dates reprice only.
                promo_discount=float(booking.promo_discount),
                updated_at=datetime.utcnow(),
            )
        )
        async with _guarded_write(self._session):
            await self._session.execute(stmt)
        if booking.status == BookingStatus.CANCELLED:
            await self._cancel_open_orders(booking)
        await self._session.flush()
        result = await self._session.get(BookingModel, booking.id)
        return _model_to_booking(result)  # type: ignore[arg-type]

    async def _cancel_open_orders(self, booking: Booking) -> None:
        """A cancelled stay takes its guest's open unpaid orders (goods and services)
        with it, in the same transaction. Here, as every way a booking is cancelled
        (a person, the hold sweep, an OTA) writes it through this method. A paid order
        stays for the host to refund."""
        await self._session.execute(
            update(GuestOrderModel)
            .where(
                GuestOrderModel.booking_id == booking.id,
                GuestOrderModel.company_id == booking.company_id,
                GuestOrderModel.status.in_(["new", "awaiting_payment", "accepted"]),
                GuestOrderModel.payment_status.is_(None),
            )
            .values(status="cancelled", cancelled_at=datetime.utcnow())
        )

    async def touch(self, booking_id: uuid.UUID) -> None:
        await self._session.execute(
            update(BookingModel).where(BookingModel.id == booking_id).values(updated_at=datetime.utcnow())
        )


class SqlGroupBookingRepository(GroupBookingRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, group: GroupBooking) -> GroupBooking:
        model = GroupBookingModel(
            id=group.id,
            company_id=group.company_id,
            adults_count=group.adults_count,
            children_count=group.children_count,
            status=group.status.value,
            notes=group.notes,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_group(model)

    async def get_by_id(self, group_id: uuid.UUID) -> GroupBooking | None:
        result = await self._session.get(GroupBookingModel, group_id)
        return _model_to_group(result) if result else None

    async def list_by_company(
        self, company_id: uuid.UUID, *, offset: int = 0, limit: int = 50
    ) -> list[GroupBooking]:
        stmt = (
            select(GroupBookingModel)
            .where(GroupBookingModel.company_id == company_id)
            .order_by(GroupBookingModel.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_group(m) for m in result.all()]


class SqlBookingPaymentRepository(BookingPaymentRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, payment: BookingPayment) -> BookingPayment:
        model = BookingPaymentModel(
            id=payment.id,
            booking_id=payment.booking_id,
            amount=float(payment.amount),
            type=payment.type.value,
            method=payment.method.value,
            status=payment.status.value,
            note=payment.note,
            paid_at=payment.paid_at,
            external_id=payment.external_id,
            idempotency_key=payment.idempotency_key,
            idempotency_hash=payment.idempotency_hash,
        )
        async with _guarded_write(self._session):
            self._session.add(model)
            await self._session.flush()
        await self._session.refresh(model)
        return _model_to_payment(model)

    async def lock_idempotency_key(self, booking_id: uuid.UUID, key: str) -> None:
        # Same reason as SqlBookingRepository.lock_idempotency_key.
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
            {"k": f"payment-idempotency:{booking_id}:{key}"},
        )

    async def get_by_idempotency_key(self, booking_id: uuid.UUID, key: str) -> BookingPayment | None:
        result = await self._session.scalar(
            select(BookingPaymentModel).where(
                BookingPaymentModel.booking_id == booking_id,
                BookingPaymentModel.idempotency_key == key,
            )
        )
        return _model_to_payment(result) if result else None

    async def void_idempotency_key(self, company_id: uuid.UUID, booking_id: uuid.UUID, key: str) -> None:
        # Same reason as SqlBookingRepository.void_idempotency_key.
        if not await self.idempotency_key_voided(booking_id, key):
            self._session.add(VoidedIdempotencyKeyModel(company_id=company_id, booking_id=booking_id, key=key))
            await self._session.flush()

    async def idempotency_key_voided(self, booking_id: uuid.UUID, key: str) -> bool:
        found = await self._session.scalar(
            select(VoidedIdempotencyKeyModel.id).where(
                VoidedIdempotencyKeyModel.booking_id == booking_id,
                VoidedIdempotencyKeyModel.key == key,
            )
        )
        return found is not None

    async def update(self, payment: BookingPayment) -> BookingPayment:
        await self._session.execute(
            update(BookingPaymentModel)
            .where(BookingPaymentModel.id == payment.id)
            .values(status=payment.status.value, paid_at=payment.paid_at)
        )
        await self._session.flush()
        result = await self._session.get(BookingPaymentModel, payment.id, populate_existing=True)
        return _model_to_payment(result)  # type: ignore[arg-type]

    async def list_by_booking(self, booking_id: uuid.UUID) -> list[BookingPayment]:
        stmt = (
            select(BookingPaymentModel)
            .where(BookingPaymentModel.booking_id == booking_id)
            .order_by(BookingPaymentModel.created_at.desc())
        )
        result = await self._session.scalars(stmt)
        return [_model_to_payment(m) for m in result.all()]

    async def get_by_id(self, payment_id: uuid.UUID) -> BookingPayment | None:
        result = await self._session.get(BookingPaymentModel, payment_id)
        return _model_to_payment(result) if result else None

    async def sum_paid_by_bookings(self, booking_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, Decimal]:
        if not booking_ids:
            return {}
        # Refunds count against what was received, so the sign is decided in SQL
        # rather than by summing two columns in Python.
        signed = case(
            (BookingPaymentModel.type == PaymentType.REFUND.value, -BookingPaymentModel.amount),
            else_=BookingPaymentModel.amount,
        )
        stmt = (
            select(BookingPaymentModel.booking_id, func.coalesce(func.sum(signed), 0))
            .where(
                BookingPaymentModel.booking_id.in_(booking_ids),
                # A pending payment is money promised, not received.
                BookingPaymentModel.status == PaymentStatus.COMPLETED.value,
            )
            .group_by(BookingPaymentModel.booking_id)
        )
        rows = await self._session.execute(stmt)
        return {booking_id: Decimal(str(total)) for booking_id, total in rows.all()}

    async def sum_received_between(self, company_id: uuid.UUID, start: datetime, end: datetime) -> Decimal:
        signed = case(
            (BookingPaymentModel.type == PaymentType.REFUND.value, -BookingPaymentModel.amount),
            else_=BookingPaymentModel.amount,
        )
        stmt = (
            select(func.coalesce(func.sum(signed), 0))
            .join(BookingModel, BookingModel.id == BookingPaymentModel.booking_id)
            .where(
                BookingModel.company_id == company_id,
                BookingPaymentModel.status == PaymentStatus.COMPLETED.value,
                BookingPaymentModel.paid_at >= start,
                BookingPaymentModel.paid_at < end,
            )
        )
        return Decimal(str((await self._session.execute(stmt)).scalar_one()))


class SqlBookingDepositRepository(BookingDepositRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, deposit: BookingDeposit) -> BookingDeposit:
        model = BookingDepositModel(
            id=deposit.id,
            booking_id=deposit.booking_id,
            amount=float(deposit.amount),
            status=deposit.status.value,
            held_amount=float(deposit.held_amount),
            reason=deposit.reason,
            deductions=list(deposit.deductions),
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_deposit(model)

    async def get_by_booking(self, booking_id: uuid.UUID) -> list[BookingDeposit]:
        stmt = (
            select(BookingDepositModel)
            .where(BookingDepositModel.booking_id == booking_id)
            .order_by(BookingDepositModel.created_at.desc())
        )
        result = await self._session.scalars(stmt)
        return [_model_to_deposit(m) for m in result.all()]

    async def statuses_by_bookings(self, booking_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, list[DepositStatus]]:
        if not booking_ids:
            return {}
        stmt = select(BookingDepositModel.booking_id, BookingDepositModel.status).where(
            BookingDepositModel.booking_id.in_(booking_ids)
        )
        found: dict[uuid.UUID, list[DepositStatus]] = {}
        for booking_id, status in (await self._session.execute(stmt)).all():
            found.setdefault(booking_id, []).append(DepositStatus(status))
        return found

    async def get_by_id(self, deposit_id: uuid.UUID) -> BookingDeposit | None:
        result = await self._session.get(BookingDepositModel, deposit_id)
        return _model_to_deposit(result) if result else None

    async def update(self, deposit: BookingDeposit) -> BookingDeposit:
        stmt = (
            update(BookingDepositModel)
            .where(BookingDepositModel.id == deposit.id)
            .values(
                status=deposit.status.value,
                held_amount=float(deposit.held_amount),
                reason=deposit.reason,
                deductions=list(deposit.deductions),
                updated_at=datetime.utcnow(),
            )
        )
        await self._session.execute(stmt)
        await self._session.flush()
        result = await self._session.get(BookingDepositModel, deposit.id)
        return _model_to_deposit(result)  # type: ignore[arg-type]


class SqlBookingFileRepository(BookingFileRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, file: BookingFile) -> BookingFile:
        model = BookingFileModel(
            id=file.id,
            booking_id=file.booking_id,
            file_url=file.file_url,
            file_name=file.file_name,
            file_type=file.file_type,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_file(model)

    async def get_by_id(self, file_id: uuid.UUID) -> BookingFile | None:
        result = await self._session.get(BookingFileModel, file_id)
        return _model_to_file(result) if result else None

    async def list_by_booking(self, booking_id: uuid.UUID) -> list[BookingFile]:
        stmt = (
            select(BookingFileModel)
            .where(BookingFileModel.booking_id == booking_id)
            .order_by(BookingFileModel.created_at.desc())
        )
        result = await self._session.scalars(stmt)
        return [_model_to_file(m) for m in result.all()]

    async def delete(self, file_id: uuid.UUID) -> None:
        stmt = delete(BookingFileModel).where(BookingFileModel.id == file_id)
        await self._session.execute(stmt)
        await self._session.flush()


class SqlBookingCommentRepository(BookingCommentRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, comment: BookingComment) -> BookingComment:
        model = BookingCommentModel(
            id=comment.id,
            booking_id=comment.booking_id,
            author_id=comment.author_id,
            content=comment.content,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_comment(model)

    async def list_by_booking(self, booking_id: uuid.UUID) -> list[BookingComment]:
        stmt = (
            select(BookingCommentModel)
            .where(BookingCommentModel.booking_id == booking_id)
            .order_by(BookingCommentModel.created_at.desc())
        )
        result = await self._session.scalars(stmt)
        return [_model_to_comment(m) for m in result.all()]


class SqlBookingContractRepository(BookingContractRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, contract: BookingContract) -> BookingContract:
        model = BookingContractModel(
            id=contract.id,
            booking_id=contract.booking_id,
            template_url=contract.template_url,
            generated_url=contract.generated_url,
            status=contract.status.value,
            signed_at=contract.signed_at,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_contract(model)

    async def get_by_booking(self, booking_id: uuid.UUID) -> BookingContract | None:
        stmt = select(BookingContractModel).where(
            BookingContractModel.booking_id == booking_id
        )
        result = await self._session.scalar(stmt)
        return _model_to_contract(result) if result else None

    async def update(self, contract: BookingContract) -> BookingContract:
        stmt = (
            update(BookingContractModel)
            .where(BookingContractModel.id == contract.id)
            .values(
                template_url=contract.template_url,
                generated_url=contract.generated_url,
                status=contract.status.value,
                signed_at=contract.signed_at,
            )
        )
        await self._session.execute(stmt)
        await self._session.flush()
        result = await self._session.get(BookingContractModel, contract.id)
        return _model_to_contract(result)  # type: ignore[arg-type]


class SqlBookingAuditLogRepository(BookingAuditLogRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, log: BookingAuditLog) -> BookingAuditLog:
        model = BookingAuditLogModel(
            id=log.id,
            booking_id=log.booking_id,
            changed_by=log.changed_by,
            field_name=log.field_name,
            old_value=log.old_value,
            new_value=log.new_value,
            action=log.action.value,
        )
        self._session.add(model)
        await self._session.flush()
        await self._session.refresh(model)
        return _model_to_audit(model)

    async def list_by_booking(
        self,
        booking_id: uuid.UUID,
        *,
        offset: int = 0,
        limit: int = 50,
    ) -> list[BookingAuditLog]:
        stmt = (
            select(BookingAuditLogModel)
            .where(BookingAuditLogModel.booking_id == booking_id)
            .order_by(BookingAuditLogModel.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
        result = await self._session.scalars(stmt)
        return [_model_to_audit(m) for m in result.all()]

    async def has_field(self, booking_id: uuid.UUID, field_name: str) -> bool:
        stmt = select(
            exists().where(BookingAuditLogModel.booking_id == booking_id, BookingAuditLogModel.field_name == field_name)
        )
        return bool(await self._session.scalar(stmt))


def _model_to_block(m: PropertyBlockModel) -> PropertyBlock:
    return PropertyBlock(
        id=m.id,
        company_id=m.company_id,
        property_id=m.property_id,
        start_date=m.start_date,
        end_date=m.end_date,
        starts_at=m.starts_at,
        ends_at=m.ends_at,
        reason=m.reason,
        created_by=m.created_by,
        created_at=m.created_at,
        feed_id=m.feed_id,
        external_uid=m.external_uid,
        source=m.source,
        reserved=m.reserved,
    )


class SqlCalendarFeedRepository(CalendarFeedRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add(self, feed: CalendarFeed) -> CalendarFeed:
        model = CalendarFeedModel(
            id=feed.id,
            company_id=feed.company_id,
            property_id=feed.property_id,
            name=feed.name,
            url=feed.url,
            source=feed.source,
        )
        self._session.add(model)
        await self._session.flush()
        return _model_to_feed(model)

    async def get(self, feed_id: uuid.UUID) -> CalendarFeed | None:
        model = await self._session.get(CalendarFeedModel, feed_id, populate_existing=True)
        return _model_to_feed(model) if model else None

    async def list_for_property(self, property_id: uuid.UUID) -> list[CalendarFeed]:
        stmt = (
            select(CalendarFeedModel)
            .where(CalendarFeedModel.property_id == property_id)
            .order_by(CalendarFeedModel.created_at)
        )
        return [_model_to_feed(m) for m in (await self._session.scalars(stmt)).all()]

    async def list_all(self) -> list[CalendarFeed]:
        stmt = select(CalendarFeedModel).order_by(CalendarFeedModel.created_at)
        return [_model_to_feed(m) for m in (await self._session.scalars(stmt)).all()]

    async def delete(self, feed_id: uuid.UUID) -> None:
        await self._session.execute(delete(PropertyBlockModel).where(PropertyBlockModel.feed_id == feed_id))
        await self._session.execute(delete(CalendarFeedModel).where(CalendarFeedModel.id == feed_id))

    async def record_sync(self, feed_id: uuid.UUID, synced_at: datetime, error: str | None) -> None:
        await self._session.execute(
            update(CalendarFeedModel)
            .where(CalendarFeedModel.id == feed_id)
            .values(last_synced_at=synced_at, last_error=error)
        )


def _model_to_feed(m: CalendarFeedModel) -> CalendarFeed:
    return CalendarFeed(
        id=m.id,
        company_id=m.company_id,
        property_id=m.property_id,
        name=m.name,
        url=m.url,
        source=m.source,
        last_synced_at=m.last_synced_at,
        last_error=m.last_error,
        created_at=m.created_at,
    )


class SqlGuestOfferRepository(GuestOfferRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add(self, offer: GuestOffer) -> GuestOffer:
        model = GuestOfferModel(
            id=offer.id,
            company_id=offer.company_id,
            code=offer.code,
            guest_name=offer.guest_name,
            guest_phone=phone_e164(offer.guest_phone) or offer.guest_phone,
            check_in=offer.check_in,
            check_out=offer.check_out,
            guests=offer.guests,
            property_ids=[str(p) for p in offer.property_ids],
            created_by=offer.created_by,
            external_id=offer.external_id,
            rental_mode=offer.rental_mode.value,
            starts_at=offer.starts_at,
            ends_at=offer.ends_at,
        )
        self._session.add(model)
        await self._session.flush()
        return _model_to_offer(model)

    async def get_by_code(self, code: str, *, lock: bool = False) -> GuestOffer | None:
        query = select(GuestOfferModel).where(GuestOfferModel.code == code)
        model = await self._session.scalar(query.with_for_update() if lock else query)
        return _model_to_offer(model) if model else None

    async def set_booking(self, offer_id: uuid.UUID, booking_id: uuid.UUID) -> None:
        await self._session.execute(
            update(GuestOfferModel).where(GuestOfferModel.id == offer_id).values(booking_id=booking_id)
        )


def _model_to_offer(m: GuestOfferModel) -> GuestOffer:
    return GuestOffer(
        id=m.id,
        company_id=m.company_id,
        code=m.code,
        guest_name=m.guest_name,
        guest_phone=m.guest_phone,
        check_in=m.check_in,
        check_out=m.check_out,
        guests=m.guests,
        property_ids=[uuid.UUID(p) for p in m.property_ids],
        created_by=m.created_by,
        created_at=m.created_at,
        booking_id=m.booking_id,
        external_id=m.external_id,
        rental_mode=RentalMode(m.rental_mode),
        starts_at=m.starts_at,
        ends_at=m.ends_at,
    )
