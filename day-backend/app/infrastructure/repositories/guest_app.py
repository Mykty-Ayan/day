from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta
from decimal import Decimal

from sqlalchemy import delete, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.booking.value_objects import BookingStatus
from app.domain.guest_app.entities import (
    AnnouncementStatus,
    GuestAccount,
    GuestMessage,
    GuestStay,
    MessageKind,
    MessageStatus,
    MessageStay,
)
from app.domain.guest_app.repositories import (
    AccountClash,
    GuestAccountRepository,
    GuestMessageRepository,
    GuestStayRepository,
)
from app.domain.property.value_objects import FactAudience
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.infrastructure.models.auth import CompanyModel
from app.infrastructure.models.booking import BookingModel, GuestModel
from app.infrastructure.models.guest_app import AnnouncementModel, GuestAccountModel, GuestMessageModel
from app.infrastructure.models.property import PropertyModel, PropertyPhotoModel
from app.infrastructure.models.settings import CompanySettingsModel
from app.infrastructure.models.site import CompanySiteModel

_FIELDS = (
    "phone",
    "telegram_id",
    "name",
    "language",
    "wants_news",
    "blocked_at",
    "referral_code",
    "token_version",
    "created_at",
    "last_seen_at",
)


def _to_entity(model: GuestAccountModel) -> GuestAccount:
    return GuestAccount(id=model.id, **{name: getattr(model, name) for name in _FIELDS})


class SqlGuestAccountRepository(GuestAccountRepository):
    # No company_id anywhere in this class: an account belongs to a phone number, not to a host.

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_by_id(self, account_id: uuid.UUID) -> GuestAccount | None:
        model = await self._session.get(GuestAccountModel, account_id)
        return _to_entity(model) if model else None

    async def get_by_phone(self, phone: str) -> GuestAccount | None:
        result = await self._session.execute(select(GuestAccountModel).where(GuestAccountModel.phone == phone))
        model = result.scalar_one_or_none()
        return _to_entity(model) if model else None

    async def get_by_telegram_id(self, telegram_id: int) -> GuestAccount | None:
        result = await self._session.execute(
            select(GuestAccountModel).where(GuestAccountModel.telegram_id == telegram_id)
        )
        model = result.scalar_one_or_none()
        return _to_entity(model) if model else None

    async def add(self, account: GuestAccount) -> None:
        model = GuestAccountModel(id=account.id, **{name: getattr(account, name) for name in _FIELDS})
        await self._flush_alone(lambda: self._session.add(model))

    async def save(self, account: GuestAccount) -> None:
        model = await self._session.get(GuestAccountModel, account.id)
        if model is None:
            raise LookupError(f"Guest account {account.id} does not exist")

        def apply() -> None:
            for name in _FIELDS:
                setattr(model, name, getattr(account, name))

        await self._flush_alone(apply)

    async def block(self, account_id: uuid.UUID, now: datetime) -> None:
        await self._session.execute(
            update(GuestAccountModel).where(GuestAccountModel.id == account_id).values(blocked_at=now)
        )

    async def _flush_alone(self, change) -> None:
        """Apply the change in a savepoint, so a clash rolls back only itself and the
        session stays usable for the retry."""
        try:
            async with self._session.begin_nested():
                change()
                await self._session.flush()
        except IntegrityError:
            # Fixed text, no cause: the driver's message holds the phone number, and the
            # webhook logs the traceback of whatever escapes.
            raise AccountClash("A unique value of a guest account is taken") from None


class SqlGuestStayRepository(GuestStayRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_for_phone(self, phone: str, now: datetime) -> list[GuestStay]:
        # The only read of bookings without a company_id besides the catalogue: a guest's own
        # stays at every host. The phone is the one the guest proved in Telegram, matched
        # exactly; never phone_key, which puts a 7 before any ten digits and would join a
        # stranger's number. The guest and the flat must be the booking's own company's.
        # Only the columns the cabinet shows are read: no address, codes, notes or names.
        stmt = (
            select(
                BookingModel.id,
                BookingModel.property_id,
                BookingModel.guest_code,
                BookingModel.check_in,
                BookingModel.check_out,
                BookingModel.rental_mode,
                BookingModel.status,
                BookingModel.expires_at,
                BookingModel.total_price,
                PropertyModel.name,
                PropertyModel.complex_name,
                CompanyModel.name,
                CompanySiteModel.title,
                CompanySiteModel.slug,
                CompanySettingsModel.time_zone,
            )
            .join(GuestModel, GuestModel.id == BookingModel.guest_id)
            .join(PropertyModel, PropertyModel.id == BookingModel.property_id)
            .join(CompanyModel, CompanyModel.id == BookingModel.company_id)
            .outerjoin(CompanySiteModel, CompanySiteModel.company_id == BookingModel.company_id)
            .outerjoin(CompanySettingsModel, CompanySettingsModel.company_id == BookingModel.company_id)
            .where(
                GuestModel.phone == phone,
                GuestModel.company_id == BookingModel.company_id,
                PropertyModel.company_id == BookingModel.company_id,
                BookingModel.status != BookingStatus.CANCELLED.value,
                # A hold that ran out is gone for the guest, even before the sweep cancels it.
                or_(
                    BookingModel.status != BookingStatus.PENDING.value,
                    BookingModel.expires_at.is_(None),
                    BookingModel.expires_at > now,
                ),
            )
            .order_by(BookingModel.check_out.desc(), BookingModel.id)
        )
        return [
            GuestStay(
                booking_id=row[0],
                property_id=row[1],
                guest_code=row[2],
                check_in=row[3],
                check_out=row[4],
                rental_mode=row[5],
                status=row[6],
                expires_at=row[7],
                total_price=Decimal(str(row[8])),
                flat_name=row[9],
                complex_name=row[10],
                host=row[12] or row[11],
                host_slug=row[13],
                time_zone=row[14] or DEFAULT_TIME_ZONE,
            )
            for row in await self._session.execute(stmt)
        ]

    async def covers(self, property_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, str]:
        if not property_ids:
            return {}
        # The guest pages' rule: a listing photo, the marked cover first, then the owner's order.
        # Never a check-in one: those show the way in.
        rows = await self._session.execute(
            select(PropertyPhotoModel.property_id, PropertyPhotoModel.url)
            .where(
                PropertyPhotoModel.property_id.in_(property_ids),
                PropertyPhotoModel.audience == FactAudience.PUBLIC.value,
            )
            .order_by(PropertyPhotoModel.is_cover.desc(), PropertyPhotoModel.sort_order, PropertyPhotoModel.id)
        )
        covers: dict[uuid.UUID, str] = {}
        for property_id, url in rows:
            covers.setdefault(property_id, url)
        return covers


# How far back planning looks: the thanks come within a day of check-out, and a host's clock is
# at most 14 hours off UTC. Anything older can have no message due.
_PLAN_LOOKBACK = timedelta(days=2)
# A hold is never due a message: it is not a stay until someone confirms it.
_PLANNED_STATUSES = (
    BookingStatus.CONFIRMED.value,
    BookingStatus.CHECKED_IN.value,
    BookingStatus.CHECKED_OUT.value,
    BookingStatus.COMPLETED.value,
)

_MESSAGE_FIELDS = (
    "id", "account_id", "booking_id", "announcement_id", "attempts", "next_attempt_at", "sent_at", "error",
    "telegram_message_id", "created_at",
)


def _message(model: GuestMessageModel) -> GuestMessage:
    return GuestMessage(
        kind=MessageKind(model.kind),
        status=MessageStatus(model.status),
        **{name: getattr(model, name) for name in _MESSAGE_FIELDS},
    )


def _row(message: GuestMessage) -> dict:
    return {
        "kind": message.kind.value,
        "status": message.status.value,
        **{name: getattr(message, name) for name in _MESSAGE_FIELDS},
    }


class SqlGuestMessageRepository(GuestMessageRepository):
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    def _stays(self):
        # Besides the cabinet's list, the only read of bookings without a company_id: a guest's
        # own stays at every host, for the bot that writes to that guest. The same ownership as
        # list_for_phone: the account's number equals the booking's guest's number exactly (never
        # phone_key), and the guest row and the flat are the booking's own company's. Only a
        # linked, unblocked account is written to. No address, code value or notes are read, and
        # the only name is the account's own: never the name a host typed into a booking.
        return (
            select(
                BookingModel.id,
                BookingModel.company_id,
                GuestAccountModel.id,
                GuestAccountModel.telegram_id,
                GuestAccountModel.language,
                BookingModel.guest_code,
                BookingModel.check_in,
                BookingModel.check_out,
                BookingModel.rental_mode,
                BookingModel.status,
                BookingModel.source,
                BookingModel.created_at,
                BookingModel.total_price,
                BookingModel.door_code.is_not(None) & (BookingModel.door_code != ""),
                PropertyModel.name,
                PropertyModel.complex_name,
                CompanyModel.name,
                CompanySiteModel.title,
                GuestAccountModel.name,
            )
            .join(GuestModel, GuestModel.id == BookingModel.guest_id)
            .join(GuestAccountModel, GuestAccountModel.phone == GuestModel.phone)
            .join(PropertyModel, PropertyModel.id == BookingModel.property_id)
            .join(CompanyModel, CompanyModel.id == BookingModel.company_id)
            .outerjoin(CompanySiteModel, CompanySiteModel.company_id == BookingModel.company_id)
            .where(
                GuestModel.company_id == BookingModel.company_id,
                PropertyModel.company_id == BookingModel.company_id,
                GuestAccountModel.telegram_id.is_not(None),
                GuestAccountModel.blocked_at.is_(None),
            )
        )

    @staticmethod
    def _stay(row) -> MessageStay:
        return MessageStay(
            booking_id=row[0],
            company_id=row[1],
            account_id=row[2],
            telegram_id=row[3],
            language=row[4],
            guest_code=row[5],
            check_in=row[6],
            check_out=row[7],
            rental_mode=row[8],
            status=row[9],
            source=row[10],
            created_at=row[11],
            total_price=Decimal(str(row[12])),
            has_door_code=bool(row[13]),
            flat_name=row[14],
            complex_name=row[15],
            host=row[17] or row[16],
            guest_name=row[18] or "",
        )

    async def stays_to_plan(self, now: datetime, phone: str | None = None) -> list[MessageStay]:
        stmt = self._stays().where(
            BookingModel.status.in_(_PLANNED_STATUSES),
            BookingModel.check_out > now - _PLAN_LOOKBACK,
        )
        if phone is not None:
            stmt = stmt.where(GuestAccountModel.phone == phone)
        return [self._stay(row) for row in await self._session.execute(stmt)]

    async def stay(self, booking_id: uuid.UUID, account_id: uuid.UUID) -> MessageStay | None:
        stmt = self._stays().where(BookingModel.id == booking_id, GuestAccountModel.id == account_id)
        row = (await self._session.execute(stmt)).first()
        return self._stay(row) if row else None

    async def planned(self, booking_ids: Sequence[uuid.UUID]) -> set[tuple[uuid.UUID, MessageKind]]:
        if not booking_ids:
            return set()
        rows = await self._session.execute(
            select(GuestMessageModel.booking_id, GuestMessageModel.kind).where(
                GuestMessageModel.booking_id.in_(booking_ids)
            )
        )
        return {(booking_id, MessageKind(kind)) for booking_id, kind in rows}

    async def add_many(self, messages: Sequence[GuestMessage]) -> None:
        if not messages:
            return
        # Two planners at once (two API instances, or a link during a round) insert the same
        # (booking, kind): the unique key keeps one row and the other insert does nothing.
        await self._session.execute(
            insert(GuestMessageModel)
            .values([_row(m) for m in messages])
            .on_conflict_do_nothing()
        )

    async def claim_next(self, now: datetime) -> GuestMessage | None:
        # A booking's message is news to one guest and waits on a clock; a mailing may take minutes.
        # So every claim looks at the bookings first, and an announcement row is taken only when none is due.
        for own_rows in (
            GuestMessageModel.booking_id.is_not(None),
            GuestMessageModel.announcement_id.in_(
                select(AnnouncementModel.id).where(AnnouncementModel.status == AnnouncementStatus.SENDING.value)
            ),
        ):
            stmt = (
                select(GuestMessageModel)
                .where(
                    GuestMessageModel.status == MessageStatus.PENDING.value,
                    own_rows,
                    or_(GuestMessageModel.next_attempt_at.is_(None), GuestMessageModel.next_attempt_at <= now),
                )
                .order_by(GuestMessageModel.created_at, GuestMessageModel.id)
                .limit(1)
                # Another worker's row is skipped, not waited for: two API instances never send one row twice.
                .with_for_update(skip_locked=True)
            )
            model = (await self._session.scalars(stmt)).first()
            if model:
                return _message(model)
        return None

    async def update(self, message: GuestMessage) -> None:
        await self._session.execute(
            update(GuestMessageModel)
            .where(GuestMessageModel.id == message.id)
            .values(
                status=message.status.value,
                attempts=message.attempts,
                next_attempt_at=message.next_attempt_at,
                sent_at=message.sent_at,
                error=message.error,
                telegram_message_id=message.telegram_message_id,
            )
        )

    async def live(self, booking_id: uuid.UUID, kinds: Sequence[MessageKind]) -> list[GuestMessage]:
        rows = await self._session.scalars(
            select(GuestMessageModel).where(
                GuestMessageModel.booking_id == booking_id,
                GuestMessageModel.kind.in_([k.value for k in kinds]),
                GuestMessageModel.telegram_message_id.is_not(None),
            )
        )
        return [_message(m) for m in rows]

    async def account_live(self, account_id: uuid.UUID, kind: MessageKind, but: uuid.UUID) -> list[GuestMessage]:
        rows = await self._session.scalars(
            select(GuestMessageModel).where(
                GuestMessageModel.account_id == account_id,
                GuestMessageModel.kind == kind.value,
                GuestMessageModel.id != but,
                GuestMessageModel.telegram_message_id.is_not(None),
            )
        )
        return [_message(m) for m in rows]

    async def forget_chat(self, account_id: uuid.UUID) -> None:
        await self._session.execute(
            update(GuestMessageModel)
            .where(GuestMessageModel.account_id == account_id, GuestMessageModel.telegram_message_id.is_not(None))
            .values(telegram_message_id=None)
        )

    async def delete(self, message_id: uuid.UUID) -> None:
        await self._session.execute(delete(GuestMessageModel).where(GuestMessageModel.id == message_id))
