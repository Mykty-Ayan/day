from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date, datetime

from sqlalchemy import and_, case, exists, func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import BookingStatus, PaymentStatus, PaymentType
from app.domain.guest_app.entities import GuestAccount
from app.domain.promo.entities import DayCodeHost, DayParticipant, HostDayCode, PromoCode
from app.domain.promo.repositories import CodeTakenError, FriendCodeRepository, PromoCodeRepository, RewardRepository
from app.domain.promo.rewards import FriendStay, InvitedStay, RewardSpend
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.infrastructure.models.auth import CompanyModel
from app.infrastructure.models.booking import BookingModel, BookingPaymentModel, GuestModel
from app.infrastructure.models.guest_app import GuestAccountModel
from app.infrastructure.models.promo import PromoCodeHostModel, PromoCodeModel
from app.infrastructure.models.settings import CompanySettingsModel
from app.infrastructure.models.site import CompanySiteModel
from app.infrastructure.repositories.guest_app import _to_entity as _to_account

_FIELDS = (
    "code", "discount_percent", "discount_fixed", "book_until", "stay_from", "stay_until", "min_nights",
    "max_uses", "once_per_guest", "calendar_nights", "is_active",
)


# The unique keys that mean "the name is taken"; any other violation is a fault and is raised as it is.
_NAME_KEYS = ("uq_promo_codes_company_code", "uq_promo_codes_day_code")


def _to_promo(m: PromoCodeModel) -> PromoCode:
    return PromoCode(id=m.id, company_id=m.company_id, created_at=m.created_at, **{f: getattr(m, f) for f in _FIELDS})


def _host(company_id: uuid.UUID):
    # Never a Day code, even for a company_id of None: `== None` would read as IS NULL.
    return PromoCodeModel.company_id.is_not(None), PromoCodeModel.company_id == company_id


def _day():
    return PromoCodeModel.company_id.is_(None)


def _named(code: str):
    return exists().where(PromoCodeModel.code == code)


class SqlPromoCodeRepository(PromoCodeRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add(self, promo: PromoCode) -> PromoCode:
        if promo.is_day:
            raise ValueError("A Day code is added with add_day")
        await self._lock_name(promo.code)
        # Reads Day's codes, which belong to no company: a host's code may not take a Day code's name.
        if await self._session.scalar(select(_named(promo.code).where(_day()))):
            raise CodeTakenError(promo.code)
        return await self._insert(promo)

    async def add_day(self, promo: PromoCode) -> PromoCode:
        if not promo.is_day:
            raise ValueError("A host's code is added with add")
        await self._lock_name(promo.code)
        # Reads every company's codes and every guest account, for the name only: a Day code is
        # typed at every host, so no host's code (switched off too) and no personal code may share it.
        personal = exists().where(GuestAccountModel.referral_code == promo.code)
        if await self._session.scalar(select(or_(_named(promo.code), personal))):
            raise CodeTakenError(promo.code)
        return await self._insert(promo)

    async def day_name_taken(self, code: str) -> bool:
        await self._lock_name(code)
        return bool(await self._session.scalar(select(_named(code).where(_day()))))

    async def _lock_name(self, code: str) -> None:
        # A transaction-level advisory lock, as lock_phone: a host's code, a Day code and a new
        # personal code of one name are checked one after the other, each seeing what the other wrote.
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": f"promo-code:{code}"}
        )

    async def _insert(self, promo: PromoCode) -> PromoCode:
        model = PromoCodeModel(id=promo.id, company_id=promo.company_id, **{f: getattr(promo, f) for f in _FIELDS})
        self._session.add(model)
        try:
            # The unique keys decide too, two writers racing included. The caller rolls back.
            await self._session.flush()
        except IntegrityError as e:
            if getattr(e.orig.__cause__, "constraint_name", None) in _NAME_KEYS:
                raise CodeTakenError(promo.code) from e
            raise
        await self._session.refresh(model)
        return _to_promo(model)

    async def get(self, company_id: uuid.UUID, promo_id: uuid.UUID) -> PromoCode | None:
        stmt = select(PromoCodeModel).where(PromoCodeModel.id == promo_id, *_host(company_id))
        model = await self._session.scalar(stmt)
        return _to_promo(model) if model else None

    async def list(self, company_id: uuid.UUID, *, include_inactive: bool = False) -> Sequence[PromoCode]:
        stmt = select(PromoCodeModel).where(*_host(company_id))
        if not include_inactive:
            stmt = stmt.where(PromoCodeModel.is_active.is_(True))
        return [_to_promo(m) for m in await self._session.scalars(stmt.order_by(PromoCodeModel.created_at.desc()))]

    async def update(self, promo: PromoCode) -> PromoCode:
        model = await self._session.scalar(
            select(PromoCodeModel).where(PromoCodeModel.id == promo.id, *_host(promo.company_id))
        )
        if model is None:
            raise LookupError("Promo code not found")
        for f in _FIELDS:
            setattr(model, f, getattr(promo, f))
        await self._session.flush()
        await self._session.refresh(model)
        return _to_promo(model)

    async def get_by_code(self, company_id: uuid.UUID, code: str, *, lock: bool = False) -> PromoCode | None:
        return await self._by_code(select(PromoCodeModel).where(*_host(company_id), PromoCodeModel.code == code), lock)

    async def _by_code(self, stmt, lock: bool) -> PromoCode | None:
        if lock:
            # populate_existing: a row this session read before must not come back stale.
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        model = await self._session.scalar(stmt)
        return _to_promo(model) if model else None

    async def count_uses(
        self, company_id: uuid.UUID, promo_id: uuid.UUID, *, guest_ids: Sequence[uuid.UUID] | None = None
    ) -> int:
        stmt = select(func.count()).where(*_uses(company_id), BookingModel.promo_code_id == promo_id)
        if guest_ids is not None:
            stmt = stmt.where(BookingModel.guest_id.in_(guest_ids))
        return await self._session.scalar(stmt) or 0

    async def uses_by_code(self, company_id: uuid.UUID) -> dict[uuid.UUID, int]:
        stmt = (
            select(BookingModel.promo_code_id, func.count())
            .where(
                *_uses(company_id),
                BookingModel.promo_code_id.in_(select(PromoCodeModel.id).where(*_host(company_id))),
            )
            .group_by(BookingModel.promo_code_id)
        )
        return {promo_id: n for promo_id, n in (await self._session.execute(stmt)).all()}

    # --- Day's codes: no company of their own. Every query below filters company_id IS NULL, or reads
    # promo_code_hosts, whose rows join_day writes for a Day code only. ---

    async def get_day(self, promo_id: uuid.UUID) -> PromoCode | None:
        model = await self._day_model(promo_id)
        return _to_promo(model) if model else None

    async def _day_model(self, promo_id: uuid.UUID) -> PromoCodeModel | None:
        return await self._session.scalar(select(PromoCodeModel).where(PromoCodeModel.id == promo_id, _day()))

    async def list_day(self) -> Sequence[PromoCode]:
        stmt = select(PromoCodeModel).where(_day()).order_by(PromoCodeModel.created_at.desc())
        return [_to_promo(m) for m in await self._session.scalars(stmt)]

    async def set_day_active(self, promo_id: uuid.UUID, is_active: bool) -> PromoCode | None:
        model = await self._day_model(promo_id)
        if model is None:
            return None
        model.is_active = is_active
        await self._session.flush()
        return _to_promo(model)

    async def get_day_by_code(self, code: str, *, lock: bool = False) -> PromoCode | None:
        return await self._by_code(select(PromoCodeModel).where(_day(), PromoCodeModel.code == code), lock)

    async def join_day(self, promo_id: uuid.UUID, company_id: uuid.UUID, user_id: uuid.UUID, now: datetime) -> bool:
        if await self.get_day(promo_id) is None:
            return False
        agreed = {"joined_at": now, "joined_by": user_id, "left_at": None}
        await self._session.execute(
            insert(PromoCodeHostModel)
            .values(promo_code_id=promo_id, company_id=company_id, **agreed)
            .on_conflict_do_update(index_elements=["promo_code_id", "company_id"], set_=agreed)
        )
        return True

    async def leave_day(self, promo_id: uuid.UUID, company_id: uuid.UUID, now: datetime) -> None:
        # The first leaving's time stays; an UPDATE waits for a booking that read the row FOR SHARE.
        await self._session.execute(
            update(PromoCodeHostModel)
            .where(
                PromoCodeHostModel.promo_code_id == promo_id,
                PromoCodeHostModel.company_id == company_id,
                PromoCodeHostModel.left_at.is_(None),
            )
            .values(left_at=now)
        )

    async def day_hosts(self, promo_id: uuid.UUID) -> list[DayCodeHost]:
        # Reads across companies, for Day's staff: which hosts agreed to the code and when, nothing else.
        stmt = (
            select(PromoCodeHostModel)
            .where(PromoCodeHostModel.promo_code_id == promo_id)
            .order_by(PromoCodeHostModel.joined_at)
        )
        return [
            DayCodeHost(company_id=m.company_id, joined_at=m.joined_at, joined_by=m.joined_by, left_at=m.left_at)
            for m in await self._session.scalars(stmt)
        ]

    # Not on the domain interface: only Day's staff screen reads it, and the booking tests' fake need not know it.
    async def day_participants(self, promo_id: uuid.UUID) -> list[DayParticipant]:
        # Reads across companies, for Day's staff: who takes part in the code now, with the company's name
        # and the address of its public site, nothing else of the company.
        stmt = (
            select(PromoCodeHostModel.company_id, CompanyModel.name, CompanySiteModel.slug)
            .join(CompanyModel, CompanyModel.id == PromoCodeHostModel.company_id)
            .outerjoin(CompanySiteModel, CompanySiteModel.company_id == PromoCodeHostModel.company_id)
            .where(PromoCodeHostModel.promo_code_id == promo_id, PromoCodeHostModel.left_at.is_(None))
            .order_by(PromoCodeHostModel.joined_at, PromoCodeHostModel.company_id)
        )
        return [DayParticipant(c, name, slug) for c, name, slug in await self._session.execute(stmt)]

    # Not on the domain interface: only the host's screen of Day codes reads it.
    async def host_day_codes(
        self, company_id: uuid.UUID, *, today: date, now: datetime, promo_id: uuid.UUID | None = None
    ) -> list[HostDayCode]:
        """The Day codes this company sees: those on and not past book_until (`today`, the company's
        date), and every one it ever joined; with promo_id, that Day code whatever its state."""
        # Reads Day's codes, which belong to no company, with this company's participation row only
        # and a count of this company's bookings only, as Day's staff count them: nothing of another host.
        uses = (
            select(func.count())
            .where(
                BookingModel.company_id == company_id,
                BookingModel.promo_code_id == PromoCodeModel.id,
                BookingModel.status != BookingStatus.CANCELLED.value,
                _not_run_out(now),
            )
            .scalar_subquery()
        )
        stmt = (
            select(PromoCodeModel, PromoCodeHostModel.company_id.is_not(None), PromoCodeHostModel.left_at, uses)
            .outerjoin(
                PromoCodeHostModel,
                and_(
                    PromoCodeHostModel.promo_code_id == PromoCodeModel.id, PromoCodeHostModel.company_id == company_id
                ),
            )
            .where(_day())
            .order_by(PromoCodeModel.created_at.desc())
        )
        if promo_id is not None:
            stmt = stmt.where(PromoCodeModel.id == promo_id)
        else:
            working = and_(
                PromoCodeModel.is_active.is_(True),
                or_(PromoCodeModel.book_until.is_(None), PromoCodeModel.book_until >= today),
            )
            stmt = stmt.where(or_(working, PromoCodeHostModel.company_id.is_not(None)))
        return [
            HostDayCode(_to_promo(m), joined=ever and left_at is None, uses=n)
            for m, ever, left_at, n in await self._session.execute(stmt)
        ]

    async def takes_part(self, promo_id: uuid.UUID, company_id: uuid.UUID, *, lock: bool = False) -> bool:
        stmt = select(PromoCodeHostModel.company_id).where(
            PromoCodeHostModel.promo_code_id == promo_id,
            PromoCodeHostModel.company_id == company_id,
            PromoCodeHostModel.left_at.is_(None),
        )
        if lock:
            stmt = stmt.with_for_update(read=True)
        return await self._session.scalar(stmt) is not None

    async def count_day_uses(self, promo_id: uuid.UUID, *, now: datetime, phone: str | None = None) -> int:
        # Reads bookings of every company, as a count: a Day code's "uses in all" and "one booking
        # a number" are Day's, not one host's.
        stmt = select(func.count()).where(
            BookingModel.promo_code_id == _day_code(promo_id),
            BookingModel.status != BookingStatus.CANCELLED.value,
            _not_run_out(now),
        )
        if phone is not None:
            # The exact number, as has_booked; the guest row is the booking's own company's.
            stmt = stmt.where(
                GuestModel.id == BookingModel.guest_id,
                GuestModel.company_id == BookingModel.company_id,
                GuestModel.phone == phone,
            )
        return await self._session.scalar(stmt) or 0

    async def day_uses_by_company(self, promo_id: uuid.UUID, *, now: datetime) -> dict[uuid.UUID, int]:
        # Reads bookings of every company, as counts by host: what Day's staff see of a code.
        stmt = (
            select(BookingModel.company_id, func.count())
            .where(
                BookingModel.promo_code_id == _day_code(promo_id),
                BookingModel.status != BookingStatus.CANCELLED.value,
                _not_run_out(now),
            )
            .group_by(BookingModel.company_id)
        )
        return {company_id: n for company_id, n in (await self._session.execute(stmt)).all()}


def _day_code(promo_id: uuid.UUID):
    # The id only when it is a Day code's: a host's code id counts nothing here.
    return select(PromoCodeModel.id).where(PromoCodeModel.id == promo_id, _day()).scalar_subquery()


def _not_run_out(now: datetime):
    # A hold that ran out counts as gone, even before the sweep cancels it.
    return or_(
        BookingModel.status != BookingStatus.PENDING.value,
        BookingModel.expires_at.is_(None),
        BookingModel.expires_at > now,
    )


def _uses(company_id: uuid.UUID):
    # A cancelled booking, an expired hold included, gives its use back.
    return BookingModel.company_id == company_id, BookingModel.status != BookingStatus.CANCELLED.value


class SqlFriendCodeRepository(FriendCodeRepository):
    # No company_id in this class: a personal code is the guest's at every host, and "a first
    # booking in Day" means none at any host. It reads whether a number booked, never what.

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def inviter(self, code: str) -> GuestAccount | None:
        model = await self._session.scalar(select(GuestAccountModel).where(GuestAccountModel.referral_code == code))
        return _to_account(model) if model else None

    async def lock_phone(self, phone: str) -> None:
        # A transaction-level advisory lock, as lock_idempotency_key, in a space of its own. It does
        # not cover a booking on the number made without a friend's code (by hand, from an OTA)
        # at the same moment: that one takes no lock, so both may be made.
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"), {"k": f"friend-phone:{phone}"}
        )

    async def has_booked(self, phone: str, now: datetime) -> bool:
        # The exact number, never phone_key (it puts a 7 before any ten digits), as the guest
        # cabinet reads stays; the guest row is the booking's own company's.
        stmt = select(
            exists().where(
                GuestModel.id == BookingModel.guest_id,
                GuestModel.company_id == BookingModel.company_id,
                GuestModel.phone == phone,
                BookingModel.status != BookingStatus.CANCELLED.value,
                _not_run_out(now),
            )
        )
        return bool(await self._session.scalar(stmt))


def _zone():
    # The host's zone; a company without settings keeps Day's default, as company_now does.
    return func.coalesce(CompanySettingsModel.time_zone, DEFAULT_TIME_ZONE)


class SqlRewardRepository(RewardRepository):
    # No company_id in this class: the rewards are the guest account's, earned at one host and
    # spent at another. It reads dates and counts only, never whose stays they are.

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def lock_account(self, account_id: uuid.UUID) -> None:
        await self._session.execute(
            select(GuestAccountModel.id).where(GuestAccountModel.id == account_id).with_for_update()
        )

    @staticmethod
    def _counts() -> tuple:
        """What makes an invited stay count for its inviter."""
        signed = case(
            (BookingPaymentModel.type == PaymentType.REFUND.value, -BookingPaymentModel.amount),
            else_=BookingPaymentModel.amount,
        )
        # Received money only, refunds taken off, as everywhere a booking's payments are summed.
        paid = (
            select(func.coalesce(func.sum(signed), 0))
            .where(
                BookingPaymentModel.booking_id == BookingModel.id,
                BookingPaymentModel.status == PaymentStatus.COMPLETED.value,
            )
            .scalar_subquery()
        )
        return (
            BookingModel.status != BookingStatus.CANCELLED.value,
            # A hold is not a stay yet, even a paid one.
            or_(BookingModel.status != BookingStatus.PENDING.value, BookingModel.expires_at.is_(None)),
            BookingModel.total_price > 0,
            paid >= BookingModel.total_price,
        )

    async def friend_stays(self, account_id: uuid.UUID) -> list[FriendStay]:
        stmt = (
            select(BookingModel.check_out, _zone())
            .outerjoin(CompanySettingsModel, CompanySettingsModel.company_id == BookingModel.company_id)
            .where(BookingModel.invited_by == account_id, *self._counts())
        )
        return [FriendStay(check_out, zone) for check_out, zone in (await self._session.execute(stmt)).all()]

    @staticmethod
    def _invited(since: datetime):
        # Across every inviter, for the bot's message «your friend came»: the friend's booking id, its
        # check-out, when it was entered and its host's zone, to know when the message is due. Never the
        # friend's name, the flat, the host or a sum: the message names none of them.
        return (
            select(BookingModel.id, BookingModel.invited_by, BookingModel.check_out, BookingModel.created_at, _zone())
            .outerjoin(CompanySettingsModel, CompanySettingsModel.company_id == BookingModel.company_id)
            .where(BookingModel.invited_by.is_not(None), BookingModel.check_out > since)
        )

    async def stays_to_notice(self, since: datetime, booking_id: uuid.UUID | None = None) -> list[InvitedStay]:
        stmt = (
            self._invited(since)
            .join(GuestAccountModel, GuestAccountModel.id == BookingModel.invited_by)
            .where(
                *self._counts(),
                GuestAccountModel.telegram_id.is_not(None),
                GuestAccountModel.blocked_at.is_(None),
                # Not a mailing: one who never answered the question about news hears of their own discount.
                GuestAccountModel.wants_news.is_not(False),
            )
        )
        if booking_id is not None:
            stmt = stmt.where(BookingModel.id == booking_id)
        return [InvitedStay(*row) for row in (await self._session.execute(stmt)).all()]

    async def invited_stays(self, account_id: uuid.UUID, since: datetime) -> list[InvitedStay]:
        stmt = self._invited(since).where(BookingModel.invited_by == account_id)
        return [InvitedStay(*row) for row in (await self._session.execute(stmt)).all()]

    async def spends(self, account_id: uuid.UUID, now: datetime) -> list[RewardSpend]:
        stmt = (
            select(BookingModel.created_at, _zone(), BookingModel.rewards_used)
            .outerjoin(CompanySettingsModel, CompanySettingsModel.company_id == BookingModel.company_id)
            .where(
                BookingModel.rewards_account_id == account_id,
                BookingModel.rewards_used > 0,
                # New dates the long-stay discount won give the rewards back, until the dates go back.
                BookingModel.promo_discount > 0,
                BookingModel.status != BookingStatus.CANCELLED.value,
                # A hold that ran out gives them back, even before the sweep cancels it.
                or_(
                    BookingModel.status != BookingStatus.PENDING.value,
                    BookingModel.expires_at.is_(None),
                    BookingModel.expires_at > now,
                ),
            )
        )
        return [RewardSpend(made, zone, used) for made, zone, used in (await self._session.execute(stmt)).all()]
