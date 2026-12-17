import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.domain.booking.entities import new_guest_code
from app.infrastructure.database import Base


class GuestModel(Base):
    __tablename__ = "guests"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(255))
    # Indexed: the guest cabinet finds a guest's stays by exact phone across every host (migration 076).
    phone: Mapped[str | None] = mapped_column(String(50), nullable=True, index=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        default=datetime.utcnow, onupdate=datetime.utcnow
    )

    bookings: Mapped[list["BookingModel"]] = relationship(
        back_populates="guest", cascade="all, delete-orphan"
    )


class GroupBookingModel(Base):
    __tablename__ = "group_bookings"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(index=True)
    adults_count: Mapped[int] = mapped_column(Integer, default=1)
    children_count: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(50), default="pending")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        default=datetime.utcnow, onupdate=datetime.utcnow
    )

    bookings: Mapped[list["BookingModel"]] = relationship(
        back_populates="group_booking"
    )


class BookingModel(Base):
    __tablename__ = "bookings"
    __table_args__ = (
        # A code's uses are counted from its bookings.
        Index("ix_bookings_promo_code_id", "promo_code_id", postgresql_where=text("promo_code_id IS NOT NULL")),
        # A guest's friends and spent rewards are counted from the bookings (migration 081).
        Index("ix_bookings_invited_by", "invited_by", postgresql_where=text("invited_by IS NOT NULL")),
        Index(
            "ix_bookings_rewards_account_id",
            "rewards_account_id",
            postgresql_where=text("rewards_account_id IS NOT NULL"),
        ),
        CheckConstraint("rewards_used BETWEEN 0 AND 2", name="ck_bookings_rewards_used"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(index=True)
    property_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("properties.id", ondelete="CASCADE"), index=True
    )
    guest_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("guests.id", ondelete="CASCADE"), index=True
    )
    group_booking_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("group_bookings.id", ondelete="SET NULL"), nullable=True, index=True
    )
    check_in: Mapped[datetime] = mapped_column(DateTime)
    check_out: Mapped[datetime] = mapped_column(DateTime)
    rental_mode: Mapped[str] = mapped_column(String(20), default="daily")
    source: Mapped[str] = mapped_column(String(50), default="direct")
    status: Mapped[str] = mapped_column(String(50), default="pending")
    gantt_color: Mapped[str] = mapped_column(String(20), default="#3B82F6")
    gantt_icon: Mapped[str | None] = mapped_column(String(50), nullable=True)
    total_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    calculated_price: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    adults_count: Mapped[int] = mapped_column(Integer, default=1)
    children_count: Mapped[int] = mapped_column(Integer, default=0)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Exempts the row from the bookings_no_overlap exclusion constraint
    # (migration 018): no two active, unflagged stays of one property may share
    # a moment of [check_in, check_out).
    overbooking: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("agents.id", name="fk_bookings_agent_id", ondelete="SET NULL"), nullable=True
    )
    # Unique per company where set (uq_bookings_company_idempotency_key, migration 019).
    idempotency_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    idempotency_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    guest_code: Mapped[str] = mapped_column(String(16), unique=True, default=new_guest_code)
    door_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    promo_code_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("promo_codes.id", name="fk_bookings_promo_code_id", ondelete="SET NULL"), nullable=True
    )
    # The code's terms when the booking was made (PromoTerms.to_dict).
    promo_terms: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    promo_discount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, server_default="0")
    # The guest account whose personal code the booking was made with.
    invited_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("guest_accounts.id", name="fk_bookings_invited_by", ondelete="SET NULL"), nullable=True
    )
    # The guest account whose rewards the booking spent, and how many (0 to 2); used from 0.14.0's rewards on.
    rewards_account_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("guest_accounts.id", name="fk_bookings_rewards_account_id", ondelete="SET NULL"), nullable=True
    )
    rewards_used: Mapped[int] = mapped_column(SmallInteger, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        default=datetime.utcnow, onupdate=datetime.utcnow
    )

    # Relationships
    property: Mapped["PropertyModel"] = relationship(back_populates="bookings")  # type: ignore[name-defined]  # noqa: F821
    guest: Mapped["GuestModel"] = relationship(back_populates="bookings")
    group_booking: Mapped["GroupBookingModel | None"] = relationship(
        back_populates="bookings"
    )
    payments: Mapped[list["BookingPaymentModel"]] = relationship(
        back_populates="booking", cascade="all, delete-orphan"
    )
    deposits: Mapped[list["BookingDepositModel"]] = relationship(
        back_populates="booking", cascade="all, delete-orphan"
    )
    files: Mapped[list["BookingFileModel"]] = relationship(
        back_populates="booking", cascade="all, delete-orphan"
    )
    comments: Mapped[list["BookingCommentModel"]] = relationship(
        back_populates="booking", cascade="all, delete-orphan"
    )
    contracts: Mapped[list["BookingContractModel"]] = relationship(
        back_populates="booking", cascade="all, delete-orphan"
    )
    audit_logs: Mapped[list["BookingAuditLogModel"]] = relationship(
        back_populates="booking", cascade="all, delete-orphan"
    )


class BookingPaymentModel(Base):
    __tablename__ = "booking_payments"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bookings.id", ondelete="CASCADE"), index=True
    )
    amount: Mapped[float] = mapped_column(Numeric(12, 2))
    type: Mapped[str] = mapped_column(String(50), default="payment")
    method: Mapped[str] = mapped_column(String(50), default="cash")
    status: Mapped[str] = mapped_column(String(50), default="pending")
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(nullable=True)
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Unique per booking where set (uq_booking_payments_booking_idempotency_key, migration 022).
    idempotency_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    idempotency_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    booking: Mapped["BookingModel"] = relationship(back_populates="payments")


class VoidedIdempotencyKeyModel(Base):
    """An Idempotency-Key whose client gave up on it: a late request with it makes nothing.

    A booking key is per company (booking_id empty), a payment key per booking,
    as on the records themselves. Unique for each (migration 032).
    """

    __tablename__ = "voided_idempotency_keys"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(index=True)
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("bookings.id", ondelete="CASCADE"), nullable=True
    )
    key: Mapped[str] = mapped_column(String(255))
    voided_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)


class BookingDepositModel(Base):
    __tablename__ = "booking_deposits"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bookings.id", ondelete="CASCADE"), index=True
    )
    amount: Mapped[float] = mapped_column(Numeric(12, 2))
    status: Mapped[str] = mapped_column(String(50), default="pending")
    held_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    deductions: Mapped[list] = mapped_column(JSON, nullable=False, default=list, server_default="[]")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        default=datetime.utcnow, onupdate=datetime.utcnow
    )

    booking: Mapped["BookingModel"] = relationship(back_populates="deposits")


class BookingFileModel(Base):
    __tablename__ = "booking_files"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bookings.id", ondelete="CASCADE"), index=True
    )
    file_url: Mapped[str] = mapped_column(String(1024))
    file_name: Mapped[str] = mapped_column(String(255))
    file_type: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    booking: Mapped["BookingModel"] = relationship(back_populates="files")


class BookingCommentModel(Base):
    __tablename__ = "booking_comments"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bookings.id", ondelete="CASCADE"), index=True
    )
    author_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    booking: Mapped["BookingModel"] = relationship(back_populates="comments")


class BookingContractModel(Base):
    __tablename__ = "booking_contracts"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bookings.id", ondelete="CASCADE"), index=True
    )
    template_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    generated_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    status: Mapped[str] = mapped_column(String(50), default="draft")
    signed_at: Mapped[datetime | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    booking: Mapped["BookingModel"] = relationship(back_populates="contracts")


class BookingAuditLogModel(Base):
    __tablename__ = "booking_audit_logs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    booking_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bookings.id", ondelete="CASCADE"), index=True
    )
    changed_by: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    field_name: Mapped[str] = mapped_column(String(255))
    old_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    new_value: Mapped[str | None] = mapped_column(Text, nullable=True)
    action: Mapped[str] = mapped_column(String(50))
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    booking: Mapped["BookingModel"] = relationship(back_populates="audit_logs")


class PropertyBlockModel(Base):
    """Nights a flat is closed without a booking (migration 037)."""

    __tablename__ = "property_blocks"
    __table_args__ = (
        CheckConstraint("end_date > start_date", name="ck_property_blocks_nights"),
        UniqueConstraint("feed_id", "external_uid", name="uq_property_blocks_feed_event"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"), index=True)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    # The span itself, fixed when the block is made (see PropertyBlock).
    starts_at: Mapped[datetime] = mapped_column(DateTime)
    ends_at: Mapped[datetime] = mapped_column(DateTime)
    reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Who closed the nights; like the audit log's changed_by, a plain id.
    created_by: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
    # Taken from a platform calendar (migration 039): that calendar and its event.
    feed_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("calendar_feeds.id", ondelete="CASCADE"), nullable=True, index=True
    )
    external_uid: Mapped[str | None] = mapped_column(String(500), nullable=True)
    source: Mapped[str | None] = mapped_column(String(20), nullable=True)
    reserved: Mapped[bool | None] = mapped_column(Boolean, nullable=True)


class CalendarFeedModel(Base):
    """A platform's iCal calendar of a flat, read on a timer (migration 039)."""

    __tablename__ = "calendar_feeds"
    __table_args__ = (UniqueConstraint("property_id", "url", name="uq_calendar_feeds_url"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    property_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("properties.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    url: Mapped[str] = mapped_column(Text)
    source: Mapped[str | None] = mapped_column(String(20), nullable=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(nullable=True)
    last_error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)


class GuestOfferModel(Base):
    """A personal link for a guest: flats for the guest's dates (migration 041)."""

    __tablename__ = "guest_offers"
    __table_args__ = (CheckConstraint("check_out > check_in", name="ck_guest_offers_nights"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    company_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("companies.id"), index=True)
    code: Mapped[str] = mapped_column(String(16), unique=True)
    guest_name: Mapped[str] = mapped_column(String(255))
    guest_phone: Mapped[str] = mapped_column(String(50))
    check_in: Mapped[date] = mapped_column(Date)
    check_out: Mapped[date] = mapped_column(Date)
    guests: Mapped[int] = mapped_column(Integer)
    property_ids: Mapped[list] = mapped_column(JSON)
    created_by: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    # Migration 042.
    booking_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("bookings.id", name="fk_guest_offers_booking_id", ondelete="SET NULL"), nullable=True
    )
    # Migration 050.
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Migration 051: an hourly link's local start and end.
    rental_mode: Mapped[str] = mapped_column(String(10), default="daily", server_default="daily")
    starts_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)
