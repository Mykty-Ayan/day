"""Unit tests for booking application services."""

import uuid
from datetime import date, datetime, time, timedelta
from decimal import Decimal

import pytest

from app.application.booking.change_booking_status import ChangeBookingStatusService
from app.application.booking.create_booking import CreateBookingInput, CreateBookingService
from app.application.booking.manage_deposits import ManageDepositsService
from app.application.booking.manage_payments import ManagePaymentsService
from app.application.booking.move_booking import MoveBookingService
from app.application.booking.price_calculator import PriceCalculatorService
from app.application.booking.stay_rules import company_now
from app.application.booking.update_booking import UpdateBookingInput, UpdateBookingService
from app.domain.booking.entities import (
    Booking,
    BookingAuditLog,
    BookingComment,
    BookingContract,
    BookingDeposit,
    BookingFile,
    BookingPayment,
    Guest,
)
from app.domain.booking.exceptions import BookingOverlapError
from app.domain.booking.repositories import (
    BookingAuditLogRepository,
    BookingCommentRepository,
    BookingContractRepository,
    BookingDepositRepository,
    BookingFileRepository,
    BookingPaymentRepository,
    BookingRepository,
    GuestRepository,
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
from app.domain.property.entities import DayPrice, DiscountRule, PricingConfig, Property, SeasonalPrice
from app.domain.property.repositories import (
    DayPriceRepository,
    DiscountRuleRepository,
    PricingConfigRepository,
    PropertyRepository,
    SeasonalPriceRepository,
)
from app.domain.property.value_objects import PropertyStatus, PropertyType

# ---------- Constants ----------

COMPANY_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")
OTHER_COMPANY_ID = uuid.UUID("00000000-0000-0000-0000-000000000099")
USER_ID = uuid.UUID("00000000-0000-0000-0000-000000000002")


# ---------- Fake repositories ----------


class FakePropertyRepository(PropertyRepository):
    def __init__(self) -> None:
        self._properties: dict[uuid.UUID, Property] = {}

    async def get_by_id(self, property_id: uuid.UUID) -> Property | None:
        return self._properties.get(property_id)

    async def get_by_public_code(self, code):
        return next((p for p in self._properties.values() if p.public_code == code), None)

    async def list_by_company(self, company_id, *, offset=0, limit=50, status=None, search=None):
        return [p for p in self._properties.values() if p.company_id == company_id]

    async def count_by_company(self, company_id):
        return sum(1 for p in self._properties.values() if p.company_id == company_id)

    async def save(self, prop):
        self._properties[prop.id] = prop
        return prop

    async def update(self, prop):
        self._properties[prop.id] = prop
        return prop

    async def exists_internal_name(self, company_id, internal_name, *, exclude_id=None):
        return any(
            p.company_id == company_id and p.internal_name == internal_name and p.id != exclude_id
            for p in self._properties.values()
        )

    async def find_next_clone_name(self, company_id, base_name):
        return f"{base_name}-1"


class FakeBookingRepository(BookingRepository):
    async def list_ended_owing(self, company_id, before, with_orders_due):
        return []

    async def list_unclosed(self, company_id, before):
        return []

    def __init__(self) -> None:
        self._bookings: dict[uuid.UUID, Booking] = {}
        self._voided: set[tuple[uuid.UUID, str]] = set()
        self._blocks: dict[uuid.UUID, object] = {}

    async def list_blocks(self, property_id, date_from, date_to):
        return [
            b for b in self._blocks.values()
            if b.property_id == property_id and b.start_date < date_to and b.end_date > date_from
        ]

    async def list_company_blocks(self, company_id, date_from, date_to):
        return [
            b for b in self._blocks.values()
            if b.company_id == company_id and b.start_date < date_to and b.end_date > date_from
        ]

    async def add_block(self, block):
        self._blocks[block.id] = block
        return block

    async def get_block(self, block_id):
        return self._blocks.get(block_id)

    async def delete_block(self, block_id):
        self._blocks.pop(block_id, None)

    async def list_feed_blocks(self, feed_id):
        return [b for b in self._blocks.values() if b.feed_id == feed_id]

    async def create(self, booking: Booking) -> Booking:
        self._bookings[booking.id] = booking
        return booking

    async def get_by_id(self, booking_id: uuid.UUID) -> Booking | None:
        return self._bookings.get(booking_id)

    async def get_by_guest_code(self, code):
        return next((b for b in self._bookings.values() if b.guest_code == code), None)

    async def list_by_guest(self, company_id, guest_id):
        return [b for b in self._bookings.values() if b.company_id == company_id and b.guest_id == guest_id]

    async def lock_idempotency_key(self, company_id, key):
        pass

    async def get_for_update(self, booking_id):
        return self._bookings.get(booking_id)

    async def touch(self, booking_id):
        self.touched = [*getattr(self, "touched", []), booking_id]

    async def list_expired_holds(self, now, *, limit):
        rows = [
            b
            for b in self._bookings.values()
            if b.status == BookingStatus.PENDING and b.expires_at is not None and b.expires_at <= now
        ]
        return rows[:limit]

    async def get_by_idempotency_key(self, company_id, key):
        return next(
            (b for b in self._bookings.values() if b.company_id == company_id and b.idempotency_key == key),
            None,
        )

    async def void_idempotency_key(self, company_id, key):
        self._voided.add((company_id, key))

    async def idempotency_key_voided(self, company_id, key):
        return (company_id, key) in self._voided

    async def get_by_property_and_dates(
        self, property_id, check_in, check_out, *, exclude_id=None, include_completed=False
    ) -> list[Booking]:
        result = []
        for b in self._bookings.values():
            if b.property_id != property_id:
                continue
            if exclude_id and b.id == exclude_id:
                continue
            if b.status == BookingStatus.CANCELLED:
                continue
            if b.status == BookingStatus.COMPLETED and not include_completed:
                continue
            # Overlap: check_in < b.check_out and check_out > b.check_in
            if b.check_in and b.check_out and check_in < b.check_out and check_out > b.check_in:
                result.append(b)
        return result

    async def count_live_holds(self, property_id, sources, now):
        return sum(
            1 for b in self._bookings.values()
            if b.property_id == property_id and b.source in sources and b.status == BookingStatus.PENDING
            and b.expires_at is not None and b.expires_at > now
        )

    async def has_live_hold(self, company_id, guest_ids, sources, now):
        return any(
            b.company_id == company_id and b.guest_id in guest_ids and b.source in sources
            and b.status == BookingStatus.PENDING and b.expires_at is not None and b.expires_at > now
            for b in self._bookings.values()
        )

    async def list_by_company(
        self,
        company_id,
        *,
        offset=0,
        limit=50,
        status=None,
        property_id=None,
        source=None,
        search=None,
        date_from=None,
        date_to=None,
        agent_id=None,
    ):
        result = [b for b in self._bookings.values() if b.company_id == company_id]
        if status is not None:
            result = [b for b in result if b.status == status]
        if agent_id is not None:
            result = [b for b in result if b.agent_id == agent_id]
        return result[offset : offset + limit]

    async def count_by_company(
        self, company_id, *, status=None, property_id=None, source=None, search=None, date_from=None, date_to=None,
        agent_id=None,
    ):
        result = [b for b in self._bookings.values() if b.company_id == company_id]
        if status is not None:
            result = [b for b in result if b.status == status]
        if agent_id is not None:
            result = [b for b in result if b.agent_id == agent_id]
        return len(result)

    async def list_by_property_date_range(self, property_id, start_date, end_date, *, company_id=None):
        return [
            b
            for b in self._bookings.values()
            if b.property_id == property_id
            and b.check_in
            and b.check_out
            and b.check_in < end_date
            and b.check_out > start_date
        ]

    async def list_by_company_date_range(self, company_id, start_date, end_date):
        # As the database compares: a date is its midnight, against stays with times.
        def moment(value):
            return value if isinstance(value, datetime) else datetime.combine(value, datetime.min.time())

        return [
            b
            for b in self._bookings.values()
            if b.company_id == company_id
            and b.check_in
            and b.check_out
            and moment(b.check_in) < moment(end_date)
            and moment(b.check_out) > moment(start_date)
        ]

    async def list_changed(self, company_id, *, after, until, limit):
        rows = [
            b
            for b in self._bookings.values()
            if b.company_id == company_id and (b.updated_at, b.id) > after and b.updated_at <= until
        ]
        return sorted(rows, key=lambda b: (b.updated_at, b.id))[:limit]

    async def update(self, booking: Booking) -> Booking:
        self._bookings[booking.id] = booking
        return booking


class FakeGuestRepository(GuestRepository):
    def __init__(self) -> None:
        self._guests: dict[uuid.UUID, Guest] = {}

    async def create(self, guest: Guest) -> Guest:
        self._guests[guest.id] = guest
        return guest

    async def get_by_id(self, guest_id: uuid.UUID) -> Guest | None:
        return self._guests.get(guest_id)

    async def update(self, guest: Guest) -> Guest:
        self._guests[guest.id] = guest
        return guest

    async def get_by_company(self, company_id, *, offset=0, limit=50, search=None):
        return [g for g in self._guests.values() if g.company_id == company_id]

    async def count_by_company(self, company_id, *, search=None):
        return sum(1 for g in self._guests.values() if g.company_id == company_id)

    async def search_by_name_or_phone(self, company_id, query):
        return [
            g
            for g in self._guests.values()
            if g.company_id == company_id and (query.lower() in g.name.lower() or (g.phone and query in g.phone))
        ]

    async def list_by_phone(self, company_id, phone):
        return [g for g in self._guests.values() if g.company_id == company_id and g.phone == phone]

    async def find_by_phone(self, company_id: uuid.UUID, phone: str) -> Guest | None:
        for g in self._guests.values():
            if g.company_id == company_id and g.phone == phone:
                return g
        return None


class FakeBookingAuditLogRepository(BookingAuditLogRepository):
    def __init__(self) -> None:
        self._logs: list[BookingAuditLog] = []

    async def create(self, log: BookingAuditLog) -> BookingAuditLog:
        self._logs.append(log)
        return log

    async def list_by_booking(self, booking_id, *, offset=0, limit=50):
        return [log for log in self._logs if log.booking_id == booking_id][offset : offset + limit]


class FakeBookingPaymentRepository(BookingPaymentRepository):
    def __init__(self) -> None:
        self._payments: dict[uuid.UUID, BookingPayment] = {}
        self._voided: set[tuple[uuid.UUID, str]] = set()

    async def create(self, payment: BookingPayment) -> BookingPayment:
        self._payments[payment.id] = payment
        return payment

    async def list_by_booking(self, booking_id: uuid.UUID) -> list[BookingPayment]:
        return [p for p in self._payments.values() if p.booking_id == booking_id]

    async def get_by_id(self, payment_id: uuid.UUID) -> BookingPayment | None:
        return self._payments.get(payment_id)

    async def lock_idempotency_key(self, booking_id, key):
        pass

    async def get_by_idempotency_key(self, booking_id, key):
        return next(
            (p for p in self._payments.values() if p.booking_id == booking_id and p.idempotency_key == key),
            None,
        )

    async def void_idempotency_key(self, company_id, booking_id, key):
        self._voided.add((booking_id, key))

    async def idempotency_key_voided(self, booking_id, key):
        return (booking_id, key) in self._voided

    async def update(self, payment: BookingPayment) -> BookingPayment:
        self._payments[payment.id] = payment
        return payment

    async def sum_paid_by_bookings(self, booking_ids) -> dict[uuid.UUID, Decimal]:
        totals: dict[uuid.UUID, Decimal] = {}
        wanted = set(booking_ids)
        for payment in self._payments.values():
            if payment.booking_id not in wanted or payment.status != PaymentStatus.COMPLETED:
                continue
            signed = -payment.amount if payment.type == PaymentType.REFUND else payment.amount
            totals[payment.booking_id] = totals.get(payment.booking_id, Decimal("0")) + signed
        return totals

    async def sum_received_between(self, company_id, start, end) -> Decimal:
        raise NotImplementedError


class FakeBookingDepositRepository(BookingDepositRepository):
    def __init__(self) -> None:
        self._deposits: dict[uuid.UUID, BookingDeposit] = {}

    async def create(self, deposit: BookingDeposit) -> BookingDeposit:
        self._deposits[deposit.id] = deposit
        return deposit

    async def get_by_booking(self, booking_id: uuid.UUID) -> list[BookingDeposit]:
        return [d for d in self._deposits.values() if d.booking_id == booking_id]

    async def statuses_by_bookings(self, booking_ids):
        found: dict = {}
        for d in self._deposits.values():
            if d.booking_id in booking_ids:
                found.setdefault(d.booking_id, []).append(d.status)
        return found

    async def get_by_id(self, deposit_id: uuid.UUID) -> BookingDeposit | None:
        return self._deposits.get(deposit_id)

    async def update(self, deposit: BookingDeposit) -> BookingDeposit:
        self._deposits[deposit.id] = deposit
        return deposit


class FakeBookingFileRepository(BookingFileRepository):
    def __init__(self) -> None:
        self._files: dict[uuid.UUID, BookingFile] = {}

    async def create(self, file: BookingFile) -> BookingFile:
        self._files[file.id] = file
        return file

    async def get_by_id(self, file_id: uuid.UUID) -> BookingFile | None:
        return self._files.get(file_id)

    async def list_by_booking(self, booking_id: uuid.UUID) -> list[BookingFile]:
        return [f for f in self._files.values() if f.booking_id == booking_id]

    async def delete(self, file_id: uuid.UUID) -> None:
        self._files.pop(file_id, None)


class FakeBookingCommentRepository(BookingCommentRepository):
    def __init__(self) -> None:
        self._comments: list[BookingComment] = []

    async def create(self, comment: BookingComment) -> BookingComment:
        self._comments.append(comment)
        return comment

    async def list_by_booking(self, booking_id: uuid.UUID) -> list[BookingComment]:
        return [c for c in self._comments if c.booking_id == booking_id]


class FakeBookingContractRepository(BookingContractRepository):
    def __init__(self) -> None:
        self._contracts: dict[uuid.UUID, BookingContract] = {}

    async def create(self, contract: BookingContract) -> BookingContract:
        self._contracts[contract.id] = contract
        return contract

    async def get_by_booking(self, booking_id: uuid.UUID) -> BookingContract | None:
        for c in self._contracts.values():
            if c.booking_id == booking_id:
                return c
        return None

    async def update(self, contract: BookingContract) -> BookingContract:
        self._contracts[contract.id] = contract
        return contract


class FakePricingConfigRepository(PricingConfigRepository):
    def __init__(self) -> None:
        self._configs: dict[uuid.UUID, PricingConfig] = {}

    async def get_by_property(self, property_id: uuid.UUID) -> PricingConfig | None:
        for c in self._configs.values():
            if c.property_id == property_id:
                return c
        return None

    async def save(self, config: PricingConfig) -> PricingConfig:
        self._configs[config.id] = config
        return config

    async def update(self, config: PricingConfig) -> PricingConfig:
        self._configs[config.id] = config
        return config


class FakeSeasonalPriceRepository(SeasonalPriceRepository):
    def __init__(self) -> None:
        self._prices: dict[uuid.UUID, SeasonalPrice] = {}

    async def list_by_pricing_config(self, pricing_config_id: uuid.UUID) -> list[SeasonalPrice]:
        return [p for p in self._prices.values() if p.pricing_config_id == pricing_config_id]

    async def save(self, price: SeasonalPrice) -> SeasonalPrice:
        self._prices[price.id] = price
        return price

    async def update(self, price: SeasonalPrice) -> SeasonalPrice:
        return await self.save(price)

    async def delete(self, price_id: uuid.UUID) -> None:
        self._prices.pop(price_id, None)


class FakeDayPriceRepository(DayPriceRepository):
    def __init__(self) -> None:
        self._prices: dict[tuple[uuid.UUID, date], DayPrice] = {}

    async def list_for_property(self, property_id, date_from, date_to):
        return sorted(
            (p for p in self._prices.values() if p.property_id == property_id and date_from <= p.date < date_to),
            key=lambda p: p.date,
        )

    async def list_for_company(self, company_id, date_from, date_to):
        return [p for p in self._prices.values() if p.company_id == company_id and date_from <= p.date < date_to]

    async def set_prices(self, company_id, property_id, nights, price):
        for night in nights:
            self._prices[(property_id, night)] = DayPrice(
                company_id=company_id, property_id=property_id, date=night, price=price
            )

    async def clear(self, property_id, date_from, date_to):
        for key in [k for k in self._prices if k[0] == property_id and date_from <= k[1] < date_to]:
            del self._prices[key]


class FakeDiscountRuleRepository(DiscountRuleRepository):
    def __init__(self) -> None:
        self._rules: dict[uuid.UUID, DiscountRule] = {}

    async def list_by_pricing_config(self, pricing_config_id: uuid.UUID) -> list[DiscountRule]:
        return [r for r in self._rules.values() if r.pricing_config_id == pricing_config_id]

    async def save(self, rule: DiscountRule) -> DiscountRule:
        self._rules[rule.id] = rule
        return rule

    async def delete(self, rule_id: uuid.UUID) -> None:
        self._rules.pop(rule_id, None)


# ---------- Helpers ----------


def _make_property(
    company_id: uuid.UUID = COMPANY_ID,
    status: PropertyStatus = PropertyStatus.ACTIVE,
    name: str = "Test Prop",
    internal_name: str = "test-prop",
    rental_mode: RentalMode = RentalMode.DAILY,
) -> Property:
    return Property(
        id=uuid.uuid4(),
        company_id=company_id,
        name=name,
        internal_name=internal_name,
        status=status,
        type=PropertyType.APARTMENT,
        rental_mode=rental_mode,
    )


def _to_checkin_dt(value: date | datetime) -> datetime:
    if isinstance(value, datetime):
        return value
    return datetime(value.year, value.month, value.day, 14, 0)


def _to_checkout_dt(value: date | datetime) -> datetime:
    if isinstance(value, datetime):
        return value
    return datetime(value.year, value.month, value.day, 12, 0)


def _make_booking(
    property_id: uuid.UUID,
    company_id: uuid.UUID = COMPANY_ID,
    check_in: date | None = None,
    check_out: date | None = None,
    status: BookingStatus = BookingStatus.PENDING,
    guest_id: uuid.UUID | None = None,
    **kwargs,
) -> Booking:
    # Daily bookings now store datetimes with default 14:00 / 12:00 clock times.
    return Booking(
        id=uuid.uuid4(),
        company_id=company_id,
        property_id=property_id,
        guest_id=guest_id or uuid.uuid4(),
        check_in=_to_checkin_dt(check_in or date(2025, 6, 1)),
        check_out=_to_checkout_dt(check_out or date(2025, 6, 5)),
        status=status,
        **kwargs,
    )


def _make_pricing_config(property_id: uuid.UUID, base_price: Decimal = Decimal("100")) -> PricingConfig:
    return PricingConfig(property_id=property_id, base_price=base_price)


def _build_price_calculator(
    pricing_repo=None, seasonal_repo=None, discount_repo=None, day_price_repo=None
) -> PriceCalculatorService:
    return PriceCalculatorService(
        pricing_repo or FakePricingConfigRepository(),
        seasonal_repo or FakeSeasonalPriceRepository(),
        discount_repo or FakeDiscountRuleRepository(),
        day_price_repo or FakeDayPriceRepository(),
    )


# ---------- TestPriceCalculatorService ----------


class TestPriceCalculatorService:
    @pytest.mark.asyncio
    async def test_base_price_simple(self):
        pricing_repo = FakePricingConfigRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(property_id=prop_id, base_price=Decimal("100"))
        await pricing_repo.save(pricing)
        svc = _build_price_calculator(pricing_repo=pricing_repo)

        result = await svc.calculate(prop_id, date(2025, 6, 2), date(2025, 6, 5), 1, 0)  # Mon-Thu

        assert result.nights == 3
        assert result.base_total == Decimal("300")
        assert result.total == Decimal("300")

    @pytest.mark.asyncio
    async def test_no_pricing_raises(self):
        svc = _build_price_calculator()

        with pytest.raises(ValueError, match="no pricing configuration"):
            await svc.calculate(uuid.uuid4(), date(2025, 6, 1), date(2025, 6, 3), 1, 0)

    @pytest.mark.asyncio
    async def test_invalid_dates_raises(self):
        pricing_repo = FakePricingConfigRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(property_id=prop_id, base_price=Decimal("100"))
        await pricing_repo.save(pricing)
        svc = _build_price_calculator(pricing_repo=pricing_repo)

        with pytest.raises(ValueError, match="Check-out must be after check-in"):
            await svc.calculate(prop_id, date(2025, 6, 5), date(2025, 6, 3), 1, 0)

    @pytest.mark.asyncio
    async def test_same_date_raises(self):
        pricing_repo = FakePricingConfigRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(property_id=prop_id, base_price=Decimal("100"))
        await pricing_repo.save(pricing)
        svc = _build_price_calculator(pricing_repo=pricing_repo)

        with pytest.raises(ValueError, match="Check-out must be after check-in"):
            await svc.calculate(prop_id, date(2025, 6, 5), date(2025, 6, 5), 1, 0)

    @pytest.mark.asyncio
    async def test_weekend_markup(self):
        pricing_repo = FakePricingConfigRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(
            property_id=prop_id,
            base_price=Decimal("100"),
            weekend_markup=Decimal("30"),
        )
        await pricing_repo.save(pricing)
        svc = _build_price_calculator(pricing_repo=pricing_repo)

        # 2025-06-06 is Friday, 2025-06-07 is Saturday
        result = await svc.calculate(prop_id, date(2025, 6, 6), date(2025, 6, 8), 1, 0)

        assert result.nights == 2
        assert result.weekend_surcharge == Decimal("60")  # 30 * 2
        assert result.total == Decimal("260")  # 200 + 60

    @pytest.mark.asyncio
    async def test_seasonal_price(self):
        pricing_repo = FakePricingConfigRepository()
        seasonal_repo = FakeSeasonalPriceRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(property_id=prop_id, base_price=Decimal("100"))
        await pricing_repo.save(pricing)
        seasonal = SeasonalPrice(
            pricing_config_id=pricing.id,
            name="Summer",
            start_date=date(2025, 6, 1),
            end_date=date(2025, 8, 31),
            price_per_night=Decimal("150"),
        )
        await seasonal_repo.save(seasonal)
        svc = _build_price_calculator(pricing_repo=pricing_repo, seasonal_repo=seasonal_repo)

        # Mon 2025-06-02 to Thu 2025-06-05 (3 nights, all in summer season)
        result = await svc.calculate(prop_id, date(2025, 6, 2), date(2025, 6, 5), 1, 0)

        assert result.nights == 3
        # seasonal_adjustment = (150-100) * 3 = 150
        assert result.seasonal_adjustment == Decimal("150")
        assert result.base_total == Decimal("300")  # base_price * 3
        assert result.total == Decimal("450")  # 300 + 150

    @pytest.mark.asyncio
    async def test_extra_guests_surcharge(self):
        pricing_repo = FakePricingConfigRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(
            property_id=prop_id,
            base_price=Decimal("100"),
            base_guests=2,
            extra_adult_price=Decimal("20"),
            extra_child_price=Decimal("10"),
        )
        await pricing_repo.save(pricing)
        svc = _build_price_calculator(pricing_repo=pricing_repo)

        # 3 adults (1 extra), 2 children, 2 nights (Mon-Wed)
        result = await svc.calculate(prop_id, date(2025, 6, 2), date(2025, 6, 4), 3, 2)

        assert result.nights == 2
        # extra adults: (3-2) * 20 * 2 = 40
        # extra children: 2 * 10 * 2 = 40
        assert result.extra_guest_surcharge == Decimal("80")
        assert result.total == Decimal("280")

    @pytest.mark.asyncio
    async def test_discount_percent(self):
        pricing_repo = FakePricingConfigRepository()
        discount_repo = FakeDiscountRuleRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(property_id=prop_id, base_price=Decimal("100"))
        await pricing_repo.save(pricing)
        discount = DiscountRule(
            pricing_config_id=pricing.id,
            min_nights=3,
            discount_percent=Decimal("10"),
        )
        await discount_repo.save(discount)
        svc = _build_price_calculator(pricing_repo=pricing_repo, discount_repo=discount_repo)

        # 5 nights Mon 2025-06-02 to Sat 2025-06-07 (includes Fri so 1 weekend night with 0 markup)
        result = await svc.calculate(prop_id, date(2025, 6, 2), date(2025, 6, 7), 1, 0)

        assert result.nights == 5
        assert result.discount_amount == Decimal("50")  # 10% of 500
        assert result.total == Decimal("450")

    @pytest.mark.asyncio
    async def test_discount_fixed(self):
        pricing_repo = FakePricingConfigRepository()
        discount_repo = FakeDiscountRuleRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(property_id=prop_id, base_price=Decimal("100"))
        await pricing_repo.save(pricing)
        discount = DiscountRule(
            pricing_config_id=pricing.id,
            min_nights=3,
            discount_fixed=Decimal("200"),
        )
        await discount_repo.save(discount)
        svc = _build_price_calculator(pricing_repo=pricing_repo, discount_repo=discount_repo)

        # 3 nights Mon-Thu
        result = await svc.calculate(prop_id, date(2025, 6, 2), date(2025, 6, 5), 1, 0)

        assert result.discount_amount == Decimal("200")
        assert result.total == Decimal("100")  # 300 - 200

    @pytest.mark.asyncio
    async def test_best_discount_chosen(self):
        """When multiple discounts apply, the one with highest min_nights is selected."""
        pricing_repo = FakePricingConfigRepository()
        discount_repo = FakeDiscountRuleRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(property_id=prop_id, base_price=Decimal("100"))
        await pricing_repo.save(pricing)
        await discount_repo.save(
            DiscountRule(pricing_config_id=pricing.id, min_nights=3, discount_percent=Decimal("5"))
        )
        await discount_repo.save(
            DiscountRule(pricing_config_id=pricing.id, min_nights=7, discount_percent=Decimal("15"))
        )
        svc = _build_price_calculator(pricing_repo=pricing_repo, discount_repo=discount_repo)

        # 10 nights Mon-Thu+
        result = await svc.calculate(prop_id, date(2025, 6, 2), date(2025, 6, 12), 1, 0)

        # Both apply (min_nights <= 10), but 7-night discount is best
        assert result.nights == 10
        # Some weekend surcharge would be 0 since markup is 0
        # base_total = 1000, discount = 15% of 1000 = 150
        assert result.discount_amount == Decimal("150")

    @pytest.mark.asyncio
    async def test_no_extra_guest_when_under_base(self):
        pricing_repo = FakePricingConfigRepository()
        prop_id = uuid.uuid4()
        pricing = PricingConfig(
            property_id=prop_id,
            base_price=Decimal("100"),
            base_guests=4,
            extra_adult_price=Decimal("20"),
        )
        await pricing_repo.save(pricing)
        svc = _build_price_calculator(pricing_repo=pricing_repo)

        result = await svc.calculate(prop_id, date(2025, 6, 2), date(2025, 6, 4), 2, 0)

        assert result.extra_guest_surcharge == Decimal("0")


# ---------- TestCreateBookingService ----------


class TestCreateBookingService:
    async def _setup(self, prop_status=PropertyStatus.ACTIVE, with_pricing=True):
        prop_repo = FakePropertyRepository()
        booking_repo = FakeBookingRepository()
        guest_repo = FakeGuestRepository()
        audit_repo = FakeBookingAuditLogRepository()
        pricing_repo = FakePricingConfigRepository()

        prop = _make_property(status=prop_status)
        await prop_repo.save(prop)

        if with_pricing:
            pricing = _make_pricing_config(prop.id)
            await pricing_repo.save(pricing)

        price_calc = _build_price_calculator(pricing_repo=pricing_repo)
        svc = CreateBookingService(booking_repo, guest_repo, prop_repo, audit_repo, price_calc)
        return booking_repo, guest_repo, audit_repo, svc, prop

    @pytest.mark.asyncio
    async def test_valid_create(self):
        _, _, _, svc, prop = await self._setup()

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="John Doe",
                guest_phone="+77001112233",
                check_in=date(2025, 6, 2),
                check_out=date(2025, 6, 5),
            )
        )

        assert result.property_id == prop.id
        assert result.status == BookingStatus.PENDING
        # Daily booking defaults to 14:00 check-in / 12:00 check-out.
        assert result.check_in == datetime(2025, 6, 2, 14, 0)
        assert result.check_out == datetime(2025, 6, 5, 12, 0)
        assert result.total_price > Decimal("0")

    @pytest.mark.asyncio
    async def test_auto_creates_guest(self):
        _, guest_repo, _, svc, prop = await self._setup()

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Jane Doe",
                guest_email="jane@example.com",
                check_in=date(2025, 6, 2),
                check_out=date(2025, 6, 5),
            )
        )

        guest = await guest_repo.get_by_id(result.guest_id)
        assert guest is not None
        assert guest.name == "Jane Doe"
        assert guest.email == "jane@example.com"

    @pytest.mark.asyncio
    async def test_a_past_completed_stay_keeps_its_dates(self):
        booking_repo, _, _, svc, prop = await self._setup()
        done = _make_booking(
            prop.id, check_in=date(2025, 6, 1), check_out=date(2025, 6, 5), status=BookingStatus.COMPLETED
        )
        await booking_repo.create(done)

        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Guest",
                    check_in=date(2025, 6, 3),
                    check_out=date(2025, 6, 7),
                )
            )

    @pytest.mark.asyncio
    async def test_nights_left_after_an_early_departure_can_be_sold(self):
        booking_repo, _, _, svc, prop = await self._setup()
        today = date.today()
        left_early = _make_booking(
            prop.id,
            check_in=today - timedelta(days=2),
            check_out=today + timedelta(days=5),
            status=BookingStatus.COMPLETED,
        )
        await booking_repo.create(left_early)

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Guest",
                check_in=today + timedelta(days=1),
                check_out=today + timedelta(days=3),
            )
        )

        assert result.property_id == prop.id

    @pytest.mark.asyncio
    async def test_a_stay_finished_today_does_not_stop_tonights_sale(self):
        booking_repo, _, _, svc, prop = await self._setup()
        today = (await company_now(None, COMPANY_ID)).date()
        earlier_today = datetime.combine(today, time(0, 30))
        hourly = _make_booking(prop.id, status=BookingStatus.COMPLETED, rental_mode=RentalMode.HOURLY)
        hourly.check_in, hourly.check_out = earlier_today, earlier_today + timedelta(hours=16)
        await booking_repo.create(hourly)

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Guest",
                check_in=today,
                check_out=today + timedelta(days=1),
            )
        )

        assert result.property_id == prop.id

    @pytest.mark.asyncio
    async def test_a_no_show_marked_completed_today_holds_no_past_time(self):
        booking_repo, _, _, svc, prop = await self._setup()
        today = (await company_now(None, COMPANY_ID)).date()
        no_show = _make_booking(
            prop.id, check_in=today, check_out=today + timedelta(days=2), status=BookingStatus.COMPLETED
        )
        await booking_repo.create(no_show)

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Guest",
                check_in=today - timedelta(days=1),
                check_out=today + timedelta(days=1),
            )
        )

        assert result.property_id == prop.id

    @pytest.mark.asyncio
    async def test_reuse_existing_guest_by_phone(self):
        _, guest_repo, _, svc, prop = await self._setup()
        existing_guest = Guest(company_id=COMPANY_ID, name="Existing", phone="+77001112233")
        await guest_repo.create(existing_guest)

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="New Name",
                guest_phone="+77001112233",
                check_in=date(2025, 6, 2),
                check_out=date(2025, 6, 5),
            )
        )

        assert result.guest_id == existing_guest.id

    @pytest.mark.asyncio
    async def test_overlap_raises(self):
        booking_repo, _, _, svc, prop = await self._setup()
        existing = _make_booking(prop.id, check_in=date(2025, 6, 1), check_out=date(2025, 6, 5))
        await booking_repo.create(existing)

        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Guest",
                    check_in=date(2025, 6, 3),
                    check_out=date(2025, 6, 7),
                )
            )

    @pytest.mark.asyncio
    async def test_adjacent_dates_allowed(self):
        booking_repo, _, _, svc, prop = await self._setup()
        existing = _make_booking(prop.id, check_in=date(2025, 6, 1), check_out=date(2025, 6, 5))
        await booking_repo.create(existing)

        # check_in = existing.check_out, no overlap
        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Guest",
                check_in=date(2025, 6, 5),
                check_out=date(2025, 6, 8),
            )
        )

        assert result.check_in == datetime(2025, 6, 5, 14, 0)

    @pytest.mark.asyncio
    async def test_property_not_found_raises(self):
        _, _, _, svc, _ = await self._setup()

        with pytest.raises(ValueError, match="Property not found"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=uuid.uuid4(),
                    guest_name="Guest",
                    check_in=date(2025, 6, 1),
                    check_out=date(2025, 6, 3),
                )
            )

    @pytest.mark.asyncio
    async def test_inactive_property_raises(self):
        _, _, _, svc, prop = await self._setup(prop_status=PropertyStatus.NEW)

        with pytest.raises(ValueError, match="not active"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Guest",
                    check_in=date(2025, 6, 1),
                    check_out=date(2025, 6, 3),
                )
            )

    @pytest.mark.asyncio
    async def test_paused_property_raises(self):
        _, _, _, svc, prop = await self._setup(prop_status=PropertyStatus.PAUSED)

        with pytest.raises(ValueError, match="not active"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Guest",
                    check_in=date(2025, 6, 1),
                    check_out=date(2025, 6, 3),
                )
            )

    @pytest.mark.asyncio
    async def test_wrong_company_raises(self):
        prop_repo = FakePropertyRepository()
        booking_repo = FakeBookingRepository()
        guest_repo = FakeGuestRepository()
        audit_repo = FakeBookingAuditLogRepository()
        pricing_repo = FakePricingConfigRepository()
        prop = _make_property(company_id=OTHER_COMPANY_ID)
        await prop_repo.save(prop)
        price_calc = _build_price_calculator(pricing_repo=pricing_repo)
        svc = CreateBookingService(booking_repo, guest_repo, prop_repo, audit_repo, price_calc)

        with pytest.raises(ValueError, match="does not belong"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Guest",
                    check_in=date(2025, 6, 1),
                    check_out=date(2025, 6, 3),
                )
            )

    @pytest.mark.asyncio
    async def test_missing_dates_raises(self):
        _, _, _, svc, prop = await self._setup()

        with pytest.raises(ValueError, match="required"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Guest",
                )
            )

    @pytest.mark.asyncio
    async def test_checkout_before_checkin_raises(self):
        _, _, _, svc, prop = await self._setup()

        with pytest.raises(ValueError, match="Check-out must be after check-in"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Guest",
                    check_in=date(2025, 6, 5),
                    check_out=date(2025, 6, 2),
                )
            )

    @pytest.mark.asyncio
    async def test_creates_audit_log(self):
        _, _, audit_repo, svc, prop = await self._setup()

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Guest",
                check_in=date(2025, 6, 2),
                check_out=date(2025, 6, 5),
                changed_by=USER_ID,
            )
        )

        logs = await audit_repo.list_by_booking(result.id)
        assert len(logs) == 1
        assert logs[0].action == BookingAuditAction.CREATE
        assert logs[0].changed_by == USER_ID

    @pytest.mark.asyncio
    async def test_booking_source(self):
        _, _, _, svc, prop = await self._setup()

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Guest",
                check_in=date(2025, 6, 2),
                check_out=date(2025, 6, 5),
                source=BookingSource.AIRBNB,
            )
        )

        assert result.source == BookingSource.AIRBNB

    @pytest.mark.asyncio
    async def test_gantt_color(self):
        _, _, _, svc, prop = await self._setup()

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Guest",
                check_in=date(2025, 6, 2),
                check_out=date(2025, 6, 5),
                gantt_color="#FF0000",
            )
        )

        assert result.gantt_color == "#FF0000"


# ---------- TestUpdateBookingService ----------


class TestUpdateBookingService:
    async def _setup(self, property_rental_mode: RentalMode = RentalMode.DAILY):
        booking_repo = FakeBookingRepository()
        audit_repo = FakeBookingAuditLogRepository()
        pricing_repo = FakePricingConfigRepository()
        prop_repo = FakePropertyRepository()
        prop = _make_property(rental_mode=property_rental_mode)
        await prop_repo.save(prop)
        prop_id = prop.id
        pricing = _make_pricing_config(prop_id)
        await pricing_repo.save(pricing)
        price_calc = _build_price_calculator(pricing_repo=pricing_repo)
        svc = UpdateBookingService(booking_repo, prop_repo, audit_repo, price_calc)
        booking = _make_booking(prop_id, total_price=Decimal("300"), calculated_price=Decimal("300"))
        await booking_repo.create(booking)
        return booking_repo, audit_repo, svc, booking, prop_id

    @pytest.mark.asyncio
    async def test_update_rental_mode_rejected_on_daily_only_property(self):
        # Regression: switching a booking to hourly on a daily-only property
        # must be rejected on UPDATE (not only on create/move).
        _, _, svc, booking, _ = await self._setup(property_rental_mode=RentalMode.DAILY)

        with pytest.raises(ValueError, match="not allowed"):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=booking.id,
                    company_id=COMPANY_ID,
                    rental_mode=RentalMode.HOURLY,
                )
            )

    @pytest.mark.asyncio
    async def test_update_rental_mode_allowed_on_both_property(self):
        _, _, svc, booking, _ = await self._setup(property_rental_mode=RentalMode.BOTH)

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                rental_mode=RentalMode.HOURLY,
            )
        )

        assert result.rental_mode == RentalMode.HOURLY

    @pytest.mark.asyncio
    async def test_extending_the_stay_also_raises_the_charge(self):
        # Regression: the service recalculated calculated_price but left
        # total_price on the old dates, so "+1 night" in the Mini App handed the
        # guest an extra night for free.
        booking_repo, _, svc, booking, _ = await self._setup()
        before = booking.total_price

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                check_out=booking.check_out + timedelta(days=1),
            )
        )

        assert result.total_price > before
        assert result.total_price == result.calculated_price

    @pytest.mark.asyncio
    async def test_a_guest_marked_as_left_is_in_again_once_the_stay_is_longer(self):
        booking_repo, audit_repo, svc, booking, _ = await self._setup()
        now = (await company_now(None, COMPANY_ID)).replace(microsecond=0)
        booking.status = BookingStatus.CHECKED_OUT
        booking.check_in, booking.check_out = now - timedelta(days=2), now - timedelta(days=1)
        await booking_repo.update(booking)

        async def leaves(at):
            return await svc.execute(
                UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, check_out=at)
            )

        # Put right after the fact, the stay is still over.
        assert (await leaves(now - timedelta(hours=3))).status == BookingStatus.CHECKED_OUT
        assert (await leaves(now + timedelta(hours=5))).status == BookingStatus.CHECKED_IN
        logs = await audit_repo.list_by_booking(booking.id)
        assert [(log.old_value, log.new_value) for log in logs if log.field_name == "status"] == [
            ("checked_out", "checked_in")
        ]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", [BookingStatus.COMPLETED, BookingStatus.CONFIRMED])
    async def test_a_longer_stay_changes_no_other_status(self, status):
        booking_repo, _, svc, booking, _ = await self._setup()
        now = (await company_now(None, COMPANY_ID)).replace(microsecond=0)
        booking.status = status
        booking.check_in, booking.check_out = now - timedelta(days=2), now - timedelta(days=1)
        await booking_repo.update(booking)
        result = await svc.execute(
            UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, check_out=now + timedelta(hours=5))
        )
        assert result.status == status

    @pytest.mark.asyncio
    async def test_a_hand_written_price_survives_a_date_change(self):
        # The operator's own number is a decision, not a stale value.
        booking_repo, _, svc, booking, _ = await self._setup()
        booking.total_price = Decimal("1")
        await booking_repo.update(booking)

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                check_out=booking.check_out + timedelta(days=1),
            )
        )

        assert result.total_price == Decimal("1")
        assert result.calculated_price > Decimal("1")

    @pytest.mark.asyncio
    async def test_update_notes(self):
        _, _, svc, booking, _ = await self._setup()

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                notes="Updated notes",
            )
        )

        assert result.notes == "Updated notes"

    @pytest.mark.asyncio
    async def test_update_creates_audit_log(self):
        _, audit_repo, svc, booking, _ = await self._setup()

        await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                notes="New notes",
                changed_by=USER_ID,
            )
        )

        logs = await audit_repo.list_by_booking(booking.id)
        assert len(logs) == 1
        assert logs[0].action == BookingAuditAction.UPDATE
        assert logs[0].field_name == "notes"
        assert logs[0].changed_by == USER_ID

    @pytest.mark.asyncio
    async def test_not_found_raises(self):
        _, _, svc, _, _ = await self._setup()

        with pytest.raises(ValueError, match="Booking not found"):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=uuid.uuid4(),
                    company_id=COMPANY_ID,
                    notes="X",
                )
            )

    @pytest.mark.asyncio
    async def test_wrong_company_raises(self):
        _, _, svc, booking, _ = await self._setup()

        with pytest.raises(ValueError, match="does not belong"):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=booking.id,
                    company_id=OTHER_COMPANY_ID,
                    notes="X",
                )
            )

    @pytest.mark.asyncio
    async def test_moving_dates_off_a_clash_clears_the_overbooking_flag(self):
        booking_repo, _, svc, booking, _ = await self._setup()
        booking.overbooking = True

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                check_in=date(2025, 7, 1),
                check_out=date(2025, 7, 3),
            )
        )

        assert result.overbooking is False

    @pytest.mark.asyncio
    async def test_overlap_check_on_date_change(self):
        booking_repo, _, svc, booking, prop_id = await self._setup()
        # Add another booking that would overlap
        other = _make_booking(prop_id, check_in=date(2025, 6, 10), check_out=date(2025, 6, 15))
        await booking_repo.create(other)

        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=booking.id,
                    company_id=COMPANY_ID,
                    check_in=date(2025, 6, 12),
                    check_out=date(2025, 6, 17),
                )
            )

    @pytest.mark.asyncio
    async def test_an_extension_cannot_run_over_a_past_completed_stay(self):
        booking_repo, _, svc, booking, prop_id = await self._setup()
        done = _make_booking(
            prop_id, check_in=date(2025, 6, 10), check_out=date(2025, 6, 11), status=BookingStatus.COMPLETED
        )
        await booking_repo.create(done)

        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=booking.id,
                    company_id=COMPANY_ID,
                    check_out=date(2025, 6, 12),
                )
            )

    @pytest.mark.asyncio
    async def test_a_stay_sold_after_an_early_departure_can_still_be_extended(self):
        booking_repo, _, svc, booking, prop_id = await self._setup()
        today = date.today()
        booking.check_in = datetime.combine(today - timedelta(days=2), time(14))
        booking.check_out = datetime.combine(today + timedelta(days=1), time(12))
        left_early = _make_booking(
            prop_id,
            check_in=today - timedelta(days=5),
            check_out=today + timedelta(days=5),
            status=BookingStatus.COMPLETED,
        )
        await booking_repo.create(left_early)

        result = await svc.execute(
            UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, check_out=today + timedelta(days=2))
        )

        assert result.check_out.date() == today + timedelta(days=2)

    @pytest.mark.asyncio
    async def test_a_note_keeps_the_refusal_for_two_active_stays_that_clash(self):
        booking_repo, _, svc, booking, prop_id = await self._setup()
        booking.overbooking = True
        twin = _make_booking(
            prop_id, check_in=booking.check_in.date(), check_out=booking.check_out.date(), overbooking=True
        )
        await booking_repo.create(twin)

        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=booking.id,
                    company_id=COMPANY_ID,
                    check_in=booking.check_in.date(),
                    check_out=booking.check_out.date(),
                    notes="Позвонить гостю",
                )
            )
        assert booking.overbooking is True

    @pytest.mark.asyncio
    async def test_a_note_can_be_saved_on_a_stay_that_shares_dates_with_a_completed_one(self):
        booking_repo, _, svc, booking, prop_id = await self._setup()
        done = _make_booking(
            prop_id, check_in=booking.check_in.date(), check_out=booking.check_out.date(),
            status=BookingStatus.COMPLETED,
        )
        await booking_repo.create(done)

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                check_in=booking.check_in.date(),
                check_out=booking.check_out.date(),
                notes="Позвонить гостю",
            )
        )

        assert result.notes == "Позвонить гостю"

    @pytest.mark.asyncio
    async def test_update_dates_recalculates_price(self):
        _, _, svc, booking, _ = await self._setup()
        old_calc_price = booking.calculated_price

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                check_in=date(2025, 7, 1),
                check_out=date(2025, 7, 10),
            )
        )

        # Price should be recalculated because dates changed
        assert result.check_in == datetime(2025, 7, 1, 14, 0)
        assert result.check_out == datetime(2025, 7, 10, 12, 0)
        # calculated_price should have changed (9 nights * 100 = 900)
        assert result.calculated_price == Decimal("900")
        assert result.calculated_price != old_calc_price

    @pytest.mark.asyncio
    async def test_update_checkout_before_checkin_raises(self):
        _, _, svc, booking, _ = await self._setup()

        with pytest.raises(ValueError, match="Check-out must be after check-in"):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=booking.id,
                    company_id=COMPANY_ID,
                    check_in=date(2025, 6, 10),
                    check_out=date(2025, 6, 5),
                )
            )

    @pytest.mark.asyncio
    async def test_update_gantt_color(self):
        _, _, svc, booking, _ = await self._setup()

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                gantt_color="#00FF00",
            )
        )

        assert result.gantt_color == "#00FF00"

    @pytest.mark.asyncio
    async def test_update_total_price_override(self):
        _, _, svc, booking, _ = await self._setup()

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                total_price=Decimal("999"),
            )
        )

        assert result.total_price == Decimal("999")

    @pytest.mark.asyncio
    async def test_update_source(self):
        _, _, svc, booking, _ = await self._setup()

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                source="airbnb",
            )
        )

        assert result.source == BookingSource.AIRBNB

    @pytest.mark.asyncio
    async def test_multiple_audit_logs_for_multiple_fields(self):
        _, audit_repo, svc, booking, _ = await self._setup()

        await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                notes="New",
                gantt_color="#FF0000",
                changed_by=USER_ID,
            )
        )

        logs = await audit_repo.list_by_booking(booking.id)
        fields = {log.field_name for log in logs}
        assert "notes" in fields
        assert "gantt_color" in fields


class TestUpdateBookingToAnotherFlat:
    """The booking's Dates panel saves another flat and new dates together: one save,
    checked on the flat the stay is going to."""

    async def _setup(self):
        booking_repo = FakeBookingRepository()
        audit_repo = FakeBookingAuditLogRepository()
        pricing_repo = FakePricingConfigRepository()
        prop_repo = FakePropertyRepository()
        prop_a = _make_property(name="A", internal_name="a")
        prop_b = _make_property(name="B", internal_name="b")
        for prop, base in ((prop_a, Decimal("100")), (prop_b, Decimal("200"))):
            await prop_repo.save(prop)
            await pricing_repo.save(_make_pricing_config(prop.id, base))
        svc = UpdateBookingService(
            booking_repo, prop_repo, audit_repo, _build_price_calculator(pricing_repo=pricing_repo)
        )
        booking = _make_booking(prop_a.id, total_price=Decimal("400"), calculated_price=Decimal("400"))
        await booking_repo.create(booking)
        return booking_repo, prop_repo, audit_repo, svc, booking, prop_a, prop_b

    @pytest.mark.asyncio
    async def test_another_flat_alone_keeps_the_price(self):
        # As a move on the chessboard: the agreed price stays.
        _, _, audit_repo, svc, booking, prop_a, prop_b = await self._setup()

        result = await svc.execute(
            UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, property_id=prop_b.id)
        )

        assert result.property_id == prop_b.id
        assert result.total_price == Decimal("400")
        logs = await audit_repo.list_by_booking(booking.id)
        assert [(log.field_name, log.old_value, log.new_value) for log in logs] == [
            ("property_id", str(prop_a.id), str(prop_b.id))
        ]

    @pytest.mark.asyncio
    async def test_new_flat_and_dates_busy_only_on_the_old_flat_save_together(self):
        # Two requests in a row could not do it: the dates first fail on the old
        # flat, the move first fails on the old dates.
        booking_repo, _, _, svc, booking, prop_a, prop_b = await self._setup()
        await booking_repo.create(_make_booking(prop_a.id, check_in=date(2025, 6, 5), check_out=date(2025, 6, 8)))

        result = await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                property_id=prop_b.id,
                check_out=datetime(2025, 6, 7, 12, 0),
            )
        )

        assert result.property_id == prop_b.id
        assert result.check_out == datetime(2025, 6, 7, 12, 0)
        # New dates reprice the stay Day priced, at the new flat's prices.
        assert result.total_price == result.calculated_price
        assert result.total_price > Decimal("400")

    @pytest.mark.asyncio
    async def test_a_busy_new_flat_refuses_and_nothing_changes(self):
        booking_repo, _, _, svc, booking, prop_a, prop_b = await self._setup()
        await booking_repo.create(_make_booking(prop_b.id, check_in=date(2025, 6, 2), check_out=date(2025, 6, 4)))

        with pytest.raises(BookingOverlapError):
            await svc.execute(
                UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, property_id=prop_b.id)
            )

    @pytest.mark.asyncio
    async def test_another_company_flat_is_refused(self):
        _, prop_repo, _, svc, booking, _, _ = await self._setup()
        other = _make_property(company_id=OTHER_COMPANY_ID, name="Other", internal_name="other")
        await prop_repo.save(other)

        with pytest.raises(ValueError, match="not found"):
            await svc.execute(UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, property_id=other.id))

    @pytest.mark.asyncio
    async def test_a_flat_that_does_not_take_the_stay_mode_is_refused(self):
        _, prop_repo, _, svc, booking, _, _ = await self._setup()
        hourly = _make_property(name="H", internal_name="h", rental_mode=RentalMode.HOURLY)
        await prop_repo.save(hourly)

        with pytest.raises(ValueError, match="not allowed"):
            await svc.execute(UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, property_id=hourly.id))

    @pytest.mark.asyncio
    async def test_past_days_added_with_a_new_flat_are_checked_in_full(self):
        # A stay not begun yet, moved to B with a check-in in the past, over a stay B
        # already had: only nights the guest lived are let off, and this one lived none.
        booking_repo, _, _, svc, booking, _, prop_b = await self._setup()
        today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
        booking.check_in, booking.check_out = today + timedelta(days=5, hours=14), today + timedelta(days=7, hours=12)
        await booking_repo.update(booking)
        await booking_repo.create(
            _make_booking(
                prop_b.id,
                check_in=(today - timedelta(days=5)).date(),
                check_out=(today - timedelta(days=3)).date(),
                status=BookingStatus.COMPLETED,
            )
        )

        with pytest.raises(BookingOverlapError):
            await svc.execute(
                UpdateBookingInput(
                    booking_id=booking.id,
                    company_id=COMPANY_ID,
                    property_id=prop_b.id,
                    check_in=today - timedelta(days=5) + timedelta(hours=14),
                )
            )

    @pytest.mark.asyncio
    async def test_a_past_stay_is_not_moved_over_a_past_stay_of_the_new_flat(self):
        # As /move refuses it (test_move_onto_a_past_completed_stay_raises).
        booking_repo, _, _, svc, booking, _, prop_b = await self._setup()
        await booking_repo.create(
            _make_booking(
                prop_b.id,
                check_in=booking.check_in.date(),
                check_out=booking.check_out.date(),
                status=BookingStatus.COMPLETED,
            )
        )

        with pytest.raises(BookingOverlapError):
            await svc.execute(UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, property_id=prop_b.id))

    @pytest.mark.asyncio
    async def test_the_new_flats_own_cleaning_is_not_taken_for_this_stay(self):
        # B's cleaning for its own guest leaving on the day this stay used to end
        # must not move to this stay's new end.
        from app.domain.cleaning.value_objects import CleaningType
        from tests.test_cleaning_services import FakeCleaningTaskRepository, _make_task

        booking_repo, prop_repo, audit_repo, _, booking, _, prop_b = await self._setup()
        tasks = FakeCleaningTaskRepository()
        theirs = await tasks.create(
            _make_task(property_id=prop_b.id, type=CleaningType.POST_CHECKOUT, scheduled_date=booking.check_out.date())
        )
        svc = UpdateBookingService(
            booking_repo, prop_repo, audit_repo, _build_price_calculator(), None, tasks
        )
        their_day = theirs.scheduled_date

        await svc.execute(
            UpdateBookingInput(
                booking_id=booking.id,
                company_id=COMPANY_ID,
                property_id=prop_b.id,
                check_out=booking.check_out + timedelta(days=2),
            )
        )

        assert (await tasks.get_by_id(theirs.id)).scheduled_date == their_day

    @pytest.mark.asyncio
    async def test_a_paused_flat_is_refused(self):
        _, prop_repo, _, svc, booking, _, _ = await self._setup()
        paused = _make_property(name="P", internal_name="p", status=PropertyStatus.PAUSED)
        await prop_repo.save(paused)

        with pytest.raises(ValueError, match="not active"):
            await svc.execute(UpdateBookingInput(booking_id=booking.id, company_id=COMPANY_ID, property_id=paused.id))


# ---------- TestChangeBookingStatusService ----------


class TestChangeBookingStatusService:
    async def _setup(self, initial_status=BookingStatus.PENDING):
        booking_repo = FakeBookingRepository()
        audit_repo = FakeBookingAuditLogRepository()
        prop_id = uuid.uuid4()
        booking = _make_booking(prop_id, status=initial_status)
        await booking_repo.create(booking)
        svc = ChangeBookingStatusService(booking_repo, audit_repo)
        return booking_repo, audit_repo, svc, booking

    @pytest.mark.asyncio
    async def test_pending_to_confirmed(self):
        _, _, svc, booking = await self._setup(BookingStatus.PENDING)
        result = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CONFIRMED)
        assert result.status == BookingStatus.CONFIRMED

    @pytest.mark.asyncio
    async def test_confirmed_to_checked_in(self):
        _, _, svc, booking = await self._setup(BookingStatus.CONFIRMED)
        result = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CHECKED_IN)
        assert result.status == BookingStatus.CHECKED_IN

    @pytest.mark.asyncio
    async def test_checked_in_to_checked_out(self):
        _, _, svc, booking = await self._setup(BookingStatus.CHECKED_IN)
        result = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CHECKED_OUT)
        assert result.status == BookingStatus.CHECKED_OUT

    @pytest.mark.asyncio
    async def test_checked_out_to_completed(self):
        _, _, svc, booking = await self._setup(BookingStatus.CHECKED_OUT)
        result = await svc.execute(booking.id, COMPANY_ID, BookingStatus.COMPLETED)
        assert result.status == BookingStatus.COMPLETED

    @pytest.mark.asyncio
    async def test_full_lifecycle(self):
        booking_repo = FakeBookingRepository()
        audit_repo = FakeBookingAuditLogRepository()
        prop_id = uuid.uuid4()
        booking = _make_booking(prop_id, status=BookingStatus.PENDING)
        await booking_repo.create(booking)
        svc = ChangeBookingStatusService(booking_repo, audit_repo)

        b = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CONFIRMED)
        b = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CHECKED_IN)
        b = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CHECKED_OUT)
        b = await svc.execute(booking.id, COMPANY_ID, BookingStatus.COMPLETED)

        assert b.status == BookingStatus.COMPLETED
        logs = await audit_repo.list_by_booking(booking.id)
        assert len(logs) == 4

    @pytest.mark.asyncio
    async def test_pending_to_cancelled(self):
        _, _, svc, booking = await self._setup(BookingStatus.PENDING)
        result = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CANCELLED)
        assert result.status == BookingStatus.CANCELLED

    @pytest.mark.asyncio
    async def test_confirmed_to_cancelled(self):
        _, _, svc, booking = await self._setup(BookingStatus.CONFIRMED)
        result = await svc.execute(booking.id, COMPANY_ID, BookingStatus.CANCELLED)
        assert result.status == BookingStatus.CANCELLED

    @pytest.mark.asyncio
    async def test_checked_in_cannot_cancel(self):
        _, _, svc, booking = await self._setup(BookingStatus.CHECKED_IN)

        with pytest.raises(ValueError, match="Cannot transition"):
            await svc.execute(booking.id, COMPANY_ID, BookingStatus.CANCELLED)

    @pytest.mark.asyncio
    async def test_completed_cannot_transition(self):
        _, _, svc, booking = await self._setup(BookingStatus.COMPLETED)

        with pytest.raises(ValueError, match="Cannot transition"):
            await svc.execute(booking.id, COMPANY_ID, BookingStatus.PENDING)

    @pytest.mark.asyncio
    async def test_invalid_pending_to_checked_in(self):
        _, _, svc, booking = await self._setup(BookingStatus.PENDING)

        with pytest.raises(ValueError, match="Cannot transition"):
            await svc.execute(booking.id, COMPANY_ID, BookingStatus.CHECKED_IN)

    @pytest.mark.asyncio
    async def test_invalid_pending_to_completed(self):
        _, _, svc, booking = await self._setup(BookingStatus.PENDING)

        with pytest.raises(ValueError, match="Cannot transition"):
            await svc.execute(booking.id, COMPANY_ID, BookingStatus.COMPLETED)

    @pytest.mark.asyncio
    async def test_creates_audit_log(self):
        _, audit_repo, svc, booking = await self._setup(BookingStatus.PENDING)
        await svc.execute(booking.id, COMPANY_ID, BookingStatus.CONFIRMED, changed_by=USER_ID)

        logs = await audit_repo.list_by_booking(booking.id)
        assert len(logs) == 1
        assert logs[0].action == BookingAuditAction.STATUS_CHANGE
        assert logs[0].old_value == "pending"
        assert logs[0].new_value == "confirmed"
        assert logs[0].changed_by == USER_ID

    @pytest.mark.asyncio
    async def test_not_found_raises(self):
        booking_repo = FakeBookingRepository()
        audit_repo = FakeBookingAuditLogRepository()
        svc = ChangeBookingStatusService(booking_repo, audit_repo)

        with pytest.raises(ValueError, match="Booking not found"):
            await svc.execute(uuid.uuid4(), COMPANY_ID, BookingStatus.CONFIRMED)

    @pytest.mark.asyncio
    async def test_wrong_company_raises(self):
        _, _, svc, booking = await self._setup()

        with pytest.raises(ValueError, match="does not belong"):
            await svc.execute(booking.id, OTHER_COMPANY_ID, BookingStatus.CONFIRMED)

    @pytest.mark.asyncio
    async def test_cancelled_cannot_transition(self):
        _, _, svc, booking = await self._setup(BookingStatus.CANCELLED)

        with pytest.raises(ValueError, match="Cannot transition"):
            await svc.execute(booking.id, COMPANY_ID, BookingStatus.PENDING)


# ---------- TestMoveBookingService ----------


class TestMoveBookingService:
    async def _setup(self):
        booking_repo = FakeBookingRepository()
        prop_repo = FakePropertyRepository()
        audit_repo = FakeBookingAuditLogRepository()
        prop_a = _make_property(name="Prop A", internal_name="prop-a")
        prop_b = _make_property(name="Prop B", internal_name="prop-b")
        await prop_repo.save(prop_a)
        await prop_repo.save(prop_b)
        booking = _make_booking(prop_a.id)
        await booking_repo.create(booking)
        svc = MoveBookingService(booking_repo, prop_repo, audit_repo)
        return booking_repo, prop_repo, audit_repo, svc, booking, prop_a, prop_b

    @pytest.mark.asyncio
    async def test_move_booking(self):
        _, _, _, svc, booking, prop_a, prop_b = await self._setup()

        result = await svc.execute(booking.id, COMPANY_ID, prop_b.id)

        assert result.property_id == prop_b.id

    @pytest.mark.asyncio
    async def test_move_creates_audit_log(self):
        _, _, audit_repo, svc, booking, prop_a, prop_b = await self._setup()

        await svc.execute(booking.id, COMPANY_ID, prop_b.id, changed_by=USER_ID)

        logs = await audit_repo.list_by_booking(booking.id)
        assert len(logs) == 1
        assert logs[0].action == BookingAuditAction.MOVE
        assert logs[0].field_name == "property_id"
        assert logs[0].old_value == str(prop_a.id)
        assert logs[0].new_value == str(prop_b.id)
        assert logs[0].changed_by == USER_ID

    @pytest.mark.asyncio
    async def test_move_to_free_nights_clears_the_overbooking_flag(self):
        _, _, _, svc, booking, _, prop_b = await self._setup()
        booking.overbooking = True

        result = await svc.execute(booking.id, COMPANY_ID, prop_b.id)

        assert result.overbooking is False

    @pytest.mark.asyncio
    async def test_move_overlap_on_target_raises(self):
        booking_repo, _, _, svc, booking, _, prop_b = await self._setup()
        # Create conflicting booking on prop_b
        conflicting = _make_booking(
            prop_b.id,
            check_in=booking.check_in,
            check_out=booking.check_out,
        )
        await booking_repo.create(conflicting)

        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(booking.id, COMPANY_ID, prop_b.id)

    @pytest.mark.asyncio
    async def test_move_onto_a_past_completed_stay_raises(self):
        booking_repo, _, _, svc, booking, _, prop_b = await self._setup()
        done = _make_booking(
            prop_b.id,
            check_in=booking.check_in.date(),
            check_out=booking.check_out.date(),
            status=BookingStatus.COMPLETED,
        )
        await booking_repo.create(done)

        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(booking.id, COMPANY_ID, prop_b.id)

    @pytest.mark.asyncio
    async def test_a_guest_in_house_can_move_to_a_flat_with_a_finished_stay(self):
        booking_repo, _, _, svc, booking, _, prop_b = await self._setup()
        today = date.today()
        booking.check_in = datetime.combine(today - timedelta(days=3), time(14))
        booking.check_out = datetime.combine(today + timedelta(days=2), time(12))
        finished = _make_booking(
            prop_b.id,
            check_in=today - timedelta(days=4),
            check_out=today - timedelta(days=1),
            status=BookingStatus.COMPLETED,
        )
        await booking_repo.create(finished)

        result = await svc.execute(booking.id, COMPANY_ID, prop_b.id)

        assert result.property_id == prop_b.id

    @pytest.mark.asyncio
    async def test_target_not_found_raises(self):
        _, _, _, svc, booking, _, _ = await self._setup()

        with pytest.raises(ValueError, match="Target property not found"):
            await svc.execute(booking.id, COMPANY_ID, uuid.uuid4())

    @pytest.mark.asyncio
    async def test_target_inactive_raises(self):
        _, prop_repo, _, svc, booking, _, _ = await self._setup()
        inactive = _make_property(name="Inactive", internal_name="inactive-1", status=PropertyStatus.PAUSED)
        await prop_repo.save(inactive)

        with pytest.raises(ValueError, match="not active"):
            await svc.execute(booking.id, COMPANY_ID, inactive.id)

    @pytest.mark.asyncio
    async def test_target_wrong_company_raises(self):
        _, prop_repo, _, svc, booking, _, _ = await self._setup()
        other_prop = _make_property(company_id=OTHER_COMPANY_ID, name="Other", internal_name="other-1")
        await prop_repo.save(other_prop)

        with pytest.raises(ValueError, match="does not belong"):
            await svc.execute(booking.id, COMPANY_ID, other_prop.id)

    @pytest.mark.asyncio
    async def test_booking_not_found_raises(self):
        _, prop_repo, _, svc, _, _, prop_b = await self._setup()

        with pytest.raises(ValueError, match="Booking not found"):
            await svc.execute(uuid.uuid4(), COMPANY_ID, prop_b.id)

    @pytest.mark.asyncio
    async def test_booking_wrong_company_raises(self):
        _, _, _, svc, booking, _, prop_b = await self._setup()

        with pytest.raises(ValueError, match="does not belong"):
            await svc.execute(booking.id, OTHER_COMPANY_ID, prop_b.id)


# ---------- TestHourlyBookingServices ----------


class TestHourlyBookingServices:
    async def _setup_create(
        self,
        prop_rental_mode: RentalMode = RentalMode.BOTH,
        hourly_price: Decimal = Decimal("50"),
    ):
        prop_repo = FakePropertyRepository()
        booking_repo = FakeBookingRepository()
        guest_repo = FakeGuestRepository()
        audit_repo = FakeBookingAuditLogRepository()
        pricing_repo = FakePricingConfigRepository()

        prop = _make_property(rental_mode=prop_rental_mode)
        await prop_repo.save(prop)
        await pricing_repo.save(
            PricingConfig(
                property_id=prop.id,
                base_price=Decimal("100"),
                hourly_price=hourly_price,
            )
        )

        price_calc = _build_price_calculator(pricing_repo=pricing_repo)
        svc = CreateBookingService(booking_repo, guest_repo, prop_repo, audit_repo, price_calc)
        return booking_repo, svc, prop

    @pytest.mark.asyncio
    async def test_create_hourly_same_day_succeeds(self):
        _, svc, prop = await self._setup_create()

        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Hourly Guest",
                check_in=datetime(2025, 6, 2, 10, 0),
                check_out=datetime(2025, 6, 2, 13, 0),
                rental_mode=RentalMode.HOURLY,
            )
        )

        assert result.rental_mode == RentalMode.HOURLY
        assert result.check_in == datetime(2025, 6, 2, 10, 0)
        assert result.check_out == datetime(2025, 6, 2, 13, 0)
        # 3 hours * 50 = 150
        assert result.total_price == Decimal("150")

    @pytest.mark.asyncio
    async def test_create_hourly_on_daily_only_property_rejected(self):
        _, svc, prop = await self._setup_create(prop_rental_mode=RentalMode.DAILY)

        with pytest.raises(ValueError, match="not allowed"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Hourly Guest",
                    check_in=datetime(2025, 6, 2, 10, 0),
                    check_out=datetime(2025, 6, 2, 13, 0),
                    rental_mode=RentalMode.HOURLY,
                )
            )

    @pytest.mark.asyncio
    async def test_move_to_property_disallowing_mode_rejected(self):
        booking_repo = FakeBookingRepository()
        prop_repo = FakePropertyRepository()
        audit_repo = FakeBookingAuditLogRepository()
        prop_a = _make_property(name="Prop A", internal_name="prop-a", rental_mode=RentalMode.BOTH)
        prop_b = _make_property(name="Prop B", internal_name="prop-b", rental_mode=RentalMode.DAILY)
        await prop_repo.save(prop_a)
        await prop_repo.save(prop_b)
        booking = _make_booking(
            prop_a.id,
            check_in=None,
            check_out=None,
            rental_mode=RentalMode.HOURLY,
        )
        booking.check_in = datetime(2025, 6, 2, 10, 0)
        booking.check_out = datetime(2025, 6, 2, 13, 0)
        await booking_repo.create(booking)
        svc = MoveBookingService(booking_repo, prop_repo, audit_repo)

        with pytest.raises(ValueError, match="not allowed"):
            await svc.execute(booking.id, COMPANY_ID, prop_b.id)

    @pytest.mark.asyncio
    async def test_hourly_overlap_same_day(self):
        booking_repo, svc, prop = await self._setup_create()

        await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="First",
                check_in=datetime(2025, 6, 2, 10, 0),
                check_out=datetime(2025, 6, 2, 13, 0),
                rental_mode=RentalMode.HOURLY,
            )
        )

        # Overlapping window (12:00-14:00 vs 10:00-13:00) is rejected.
        with pytest.raises(BookingOverlapError, match="overlaps"):
            await svc.execute(
                CreateBookingInput(
                    company_id=COMPANY_ID,
                    property_id=prop.id,
                    guest_name="Second",
                    check_in=datetime(2025, 6, 2, 12, 0),
                    check_out=datetime(2025, 6, 2, 14, 0),
                    rental_mode=RentalMode.HOURLY,
                )
            )

        # Non-overlapping window (13:00-15:00) on the same day is accepted.
        result = await svc.execute(
            CreateBookingInput(
                company_id=COMPANY_ID,
                property_id=prop.id,
                guest_name="Third",
                check_in=datetime(2025, 6, 2, 13, 0),
                check_out=datetime(2025, 6, 2, 15, 0),
                rental_mode=RentalMode.HOURLY,
            )
        )

        assert result.check_in == datetime(2025, 6, 2, 13, 0)
        assert result.check_out == datetime(2025, 6, 2, 15, 0)


# ---------- TestManagePaymentsService ----------


class TestManagePaymentsService:
    async def _setup(self):
        booking_repo = FakeBookingRepository()
        payment_repo = FakeBookingPaymentRepository()
        prop_id = uuid.uuid4()
        booking = _make_booking(prop_id)
        await booking_repo.create(booking)
        svc = ManagePaymentsService(booking_repo, payment_repo, FakeBookingAuditLogRepository())
        return booking_repo, payment_repo, svc, booking

    @pytest.mark.asyncio
    async def test_add_payment(self):
        _, _, svc, booking = await self._setup()

        result = await svc.add_payment(
            booking.id,
            COMPANY_ID,
            Decimal("500"),
            PaymentType.PAYMENT,
            PaymentMethod.CASH,
        )

        assert result.booking_id == booking.id
        assert result.amount == Decimal("500")
        assert result.type == PaymentType.PAYMENT
        assert result.method == PaymentMethod.CASH
        assert result.status == PaymentStatus.COMPLETED

    @pytest.mark.asyncio
    async def test_add_refund(self):
        _, _, svc, booking = await self._setup()

        result = await svc.add_payment(
            booking.id,
            COMPANY_ID,
            Decimal("100"),
            PaymentType.REFUND,
            PaymentMethod.TRANSFER,
            note="Partial refund",
        )

        assert result.type == PaymentType.REFUND
        assert result.note == "Partial refund"

    @pytest.mark.asyncio
    async def test_list_payments(self):
        _, _, svc, booking = await self._setup()
        await svc.add_payment(booking.id, COMPANY_ID, Decimal("500"), PaymentType.PAYMENT, PaymentMethod.CASH)
        await svc.add_payment(booking.id, COMPANY_ID, Decimal("300"), PaymentType.PAYMENT, PaymentMethod.CARD)

        result = await svc.list_payments(booking.id, COMPANY_ID)
        assert len(result) == 2

    @pytest.mark.asyncio
    async def test_add_payment_booking_not_found(self):
        _, _, svc, _ = await self._setup()

        with pytest.raises(ValueError, match="Booking not found"):
            await svc.add_payment(uuid.uuid4(), COMPANY_ID, Decimal("100"), PaymentType.PAYMENT, PaymentMethod.CASH)

    @pytest.mark.asyncio
    async def test_add_payment_wrong_company(self):
        _, _, svc, booking = await self._setup()

        with pytest.raises(ValueError, match="does not belong"):
            await svc.add_payment(booking.id, OTHER_COMPANY_ID, Decimal("100"), PaymentType.PAYMENT, PaymentMethod.CASH)

    @pytest.mark.asyncio
    async def test_list_payments_wrong_company(self):
        _, _, svc, booking = await self._setup()

        with pytest.raises(ValueError, match="does not belong"):
            await svc.list_payments(booking.id, OTHER_COMPANY_ID)

    @pytest.mark.asyncio
    async def test_list_payments_not_found(self):
        _, _, svc, _ = await self._setup()

        with pytest.raises(ValueError, match="Booking not found"):
            await svc.list_payments(uuid.uuid4(), COMPANY_ID)

    @pytest.mark.asyncio
    async def test_payment_with_note(self):
        _, _, svc, booking = await self._setup()

        result = await svc.add_payment(
            booking.id,
            COMPANY_ID,
            Decimal("100"),
            PaymentType.PAYMENT,
            PaymentMethod.CARD,
            note="First installment",
        )

        assert result.note == "First installment"

    @pytest.mark.asyncio
    async def test_payment_has_paid_at(self):
        _, _, svc, booking = await self._setup()

        result = await svc.add_payment(booking.id, COMPANY_ID, Decimal("100"), PaymentType.PAYMENT, PaymentMethod.CASH)

        assert result.paid_at is not None


# ---------- TestManageDepositsService ----------


class TestManageDepositsService:
    async def _setup(self):
        booking_repo = FakeBookingRepository()
        deposit_repo = FakeBookingDepositRepository()
        prop_id = uuid.uuid4()
        booking = _make_booking(prop_id)
        await booking_repo.create(booking)
        svc = ManageDepositsService(booking_repo, deposit_repo)
        return booking_repo, deposit_repo, svc, booking

    @pytest.mark.asyncio
    async def test_create_deposit(self):
        _, _, svc, booking = await self._setup()

        result = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))

        assert result.booking_id == booking.id
        assert result.amount == Decimal("500")
        assert result.status == DepositStatus.PENDING

    @pytest.mark.asyncio
    async def test_every_deposit_change_moves_the_booking_in_the_feed(self):
        # The CRM reads changes from the feed, ordered by the booking's updated_at:
        # a deposit taken, paid or returned is news about the booking.
        booking_repo, _, svc, booking = await self._setup()

        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "return")

        assert getattr(booking_repo, "touched", []) == [booking.id] * 3

    @pytest.mark.asyncio
    async def test_pay_deposit(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))

        result = await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")

        assert result.status == DepositStatus.PAID

    @pytest.mark.asyncio
    async def test_return_deposit(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")

        result = await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "return")

        assert result.status == DepositStatus.RETURNED

    @pytest.mark.asyncio
    async def test_hold_deposit(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")

        result = await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "hold", reason="Broken lamp")

        assert result.status == DepositStatus.HELD
        assert result.held_amount == Decimal("500")
        assert result.reason == "Broken lamp"

    @pytest.mark.asyncio
    async def test_partial_hold(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")

        result = await svc.perform_action(
            booking.id, deposit.id, COMPANY_ID, "partial_hold", held_amount=Decimal("200"), reason="Minor damage"
        )

        assert result.status == DepositStatus.PARTIALLY_HELD
        assert result.held_amount == Decimal("200")
        assert result.reason == "Minor damage"

    @pytest.mark.asyncio
    async def test_a_hold_line_by_line_keeps_their_sum_for_the_guest(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("10000"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")
        lines = [
            {"amount": Decimal("3000"), "reason": "Разбит бокал", "photos": ["https://s3/deposits/b/glass.jpg"]},
            {"amount": Decimal("1500.5"), "reason": "Пятно на диване", "photos": []},
        ]

        result = await svc.perform_action(
            booking.id, deposit.id, COMPANY_ID, "partial_hold", reason="для себя", deductions=lines
        )

        assert (result.status, result.held_amount, result.reason) == (
            DepositStatus.PARTIALLY_HELD, Decimal("4500.50"), "для себя"
        )
        assert result.deductions == [
            {"amount": "3000.00", "reason": "Разбит бокал", "photos": ["https://s3/deposits/b/glass.jpg"]},
            {"amount": "1500.50", "reason": "Пятно на диване", "photos": []},
        ]

    @pytest.mark.asyncio
    async def test_hold_lines_must_add_up_and_come_with_a_hold(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("10000"))
        line = [{"amount": Decimal("3000"), "reason": "Разбит бокал", "photos": []}]
        with pytest.raises(ValueError, match="come with a hold"):
            await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay", deductions=line)
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")
        # A whole hold is the whole deposit, line by line.
        with pytest.raises(ValueError, match="add up to the deposit"):
            await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "hold", deductions=line)
        with pytest.raises(ValueError, match="sum of the deductions"):
            await svc.perform_action(
                booking.id, deposit.id, COMPANY_ID, "partial_hold", held_amount=Decimal("5000"), deductions=line
            )
        with pytest.raises(ValueError, match="cannot exceed"):
            await svc.perform_action(
                booking.id, deposit.id, COMPANY_ID, "partial_hold",
                deductions=[{"amount": Decimal("12000"), "reason": "Сломан замок", "photos": []}],
            )
        # Nothing refused was kept.
        assert (deposit.status, deposit.deductions) == (DepositStatus.PAID, [])

    @pytest.mark.asyncio
    async def test_partial_hold_requires_amount(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")

        with pytest.raises(ValueError, match="held_amount is required"):
            await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "partial_hold")

    @pytest.mark.asyncio
    async def test_partial_hold_zero_amount_raises(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")

        with pytest.raises(ValueError, match="held_amount is required"):
            await svc.perform_action(
                booking.id,
                deposit.id,
                COMPANY_ID,
                "partial_hold",
                held_amount=Decimal("0"),
            )

    @pytest.mark.asyncio
    async def test_partial_hold_exceeds_amount_raises(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")

        with pytest.raises(ValueError, match="cannot exceed"):
            await svc.perform_action(
                booking.id,
                deposit.id,
                COMPANY_ID,
                "partial_hold",
                held_amount=Decimal("600"),
            )

    @pytest.mark.asyncio
    async def test_invalid_transition_pending_to_returned(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))

        with pytest.raises(ValueError, match="Cannot transition"):
            await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "return")

    @pytest.mark.asyncio
    async def test_invalid_transition_pending_to_held(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))

        with pytest.raises(ValueError, match="Cannot transition"):
            await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "hold")

    @pytest.mark.asyncio
    async def test_unknown_action_raises(self):
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))

        with pytest.raises(ValueError, match="Unknown action"):
            await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "freeze")

    @pytest.mark.asyncio
    async def test_booking_not_found_create(self):
        _, _, svc, _ = await self._setup()

        with pytest.raises(ValueError, match="Booking not found"):
            await svc.create_deposit(uuid.uuid4(), COMPANY_ID, Decimal("100"))

    @pytest.mark.asyncio
    async def test_booking_wrong_company_create(self):
        _, _, svc, booking = await self._setup()

        with pytest.raises(ValueError, match="does not belong"):
            await svc.create_deposit(booking.id, OTHER_COMPANY_ID, Decimal("100"))

    @pytest.mark.asyncio
    async def test_deposit_not_found_action(self):
        _, _, svc, booking = await self._setup()

        with pytest.raises(ValueError, match="Deposit not found"):
            await svc.perform_action(booking.id, uuid.uuid4(), COMPANY_ID, "pay")

    @pytest.mark.asyncio
    async def test_deposit_wrong_booking(self):
        booking_repo, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))

        other_booking = _make_booking(uuid.uuid4())
        await booking_repo.create(other_booking)

        with pytest.raises(ValueError, match="does not belong to booking"):
            await svc.perform_action(other_booking.id, deposit.id, COMPANY_ID, "pay")

    @pytest.mark.asyncio
    async def test_list_deposits(self):
        _, _, svc, booking = await self._setup()
        await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        await svc.create_deposit(booking.id, COMPANY_ID, Decimal("300"))

        result = await svc.list_deposits(booking.id, COMPANY_ID)
        assert len(result) == 2

    @pytest.mark.asyncio
    async def test_list_deposits_not_found(self):
        _, _, svc, _ = await self._setup()

        with pytest.raises(ValueError, match="Booking not found"):
            await svc.list_deposits(uuid.uuid4(), COMPANY_ID)

    @pytest.mark.asyncio
    async def test_list_deposits_wrong_company(self):
        _, _, svc, booking = await self._setup()

        with pytest.raises(ValueError, match="does not belong"):
            await svc.list_deposits(booking.id, OTHER_COMPANY_ID)

    @pytest.mark.asyncio
    async def test_full_deposit_lifecycle(self):
        """pending -> paid -> returned"""
        _, _, svc, booking = await self._setup()
        deposit = await svc.create_deposit(booking.id, COMPANY_ID, Decimal("500"))
        assert deposit.status == DepositStatus.PENDING

        deposit = await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "pay")
        assert deposit.status == DepositStatus.PAID

        deposit = await svc.perform_action(booking.id, deposit.id, COMPANY_ID, "return")
        assert deposit.status == DepositStatus.RETURNED
