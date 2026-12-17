"""What the guests' app sends and gets. Every field is named here on purpose: the list of
stays crosses every host, so nothing reaches it unless it is listed (no address, no codes,
no Wi-Fi, no names or phones, no notes)."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, field_validator

from app.application.guest_app.stays import StayItem
from app.domain.guest_app.entities import GuestAccount


class GuestSessionRequest(BaseModel):
    # The raw `window.Telegram.WebApp.initData` of the guests' bot, signature included.
    init_data: str


class GuestMe(BaseModel):
    name: str
    phone: str
    language: str
    # None: the guest has not answered yet.
    wants_news: bool | None

    @classmethod
    def from_account(cls, account: GuestAccount) -> GuestMe:
        return cls(name=account.name, phone=account.phone, language=account.language, wants_news=account.wants_news)


class GuestSessionResponse(BaseModel):
    token: str
    me: GuestMe


class GuestMeUpdate(BaseModel):
    # The phone is not here: it is the one the guest shared in Telegram.
    name: str | None = None
    language: Literal["ru", "kz", "en"] | None = None
    wants_news: bool | None = None

    @field_validator("name")
    @classmethod
    def _a_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not 1 <= len(value) <= 255:
            raise ValueError("The name takes 1 to 255 characters")
        return value


class GuestReferral(BaseModel):
    """The guest's personal code and rewards for friends. Counts and dates only: nothing tells
    who the friends are, where they stayed or when."""

    code: str
    # The site with the code: it works without Telegram too.
    link: str
    # Every friend's stay that counts, those past the limit of ten included.
    friends_came: int
    available: int
    # What the next booking may take: 10 % a reward, two at most.
    percent: int
    # The last day of the reward that burns out first; null without any.
    burns_at: date | None
    # Ten rewards in the last 365 days: the next friend brings none for now.
    limit_reached: bool


class GuestStayItem(BaseModel):
    # The /g/ page's code; None when the booking has none.
    code: str | None
    title: str
    complex_name: str | None
    photo_url: str | None
    # The host's local times.
    check_in: datetime
    check_out: datetime
    rental_mode: str
    nights: int | None
    hours: int | None
    # waiting_deposit, confirmed, paid or past.
    state: str
    # The host's local time an unpaid hold lets the dates go.
    pay_until: datetime | None
    total_price: float
    left_to_pay: float
    host: str
    # The host's site (/<slug>); None without one.
    host_slug: str | None

    @classmethod
    def from_item(cls, item: StayItem) -> GuestStayItem:
        s = item.stay
        return cls(
            code=s.guest_code,
            title=s.flat_name,
            complex_name=s.complex_name,
            photo_url=item.photo_url,
            check_in=s.check_in,
            check_out=s.check_out,
            rental_mode=s.rental_mode,
            nights=item.nights,
            hours=item.hours,
            state=item.state,
            pay_until=item.pay_until,
            total_price=float(s.total_price),
            left_to_pay=float(item.left_to_pay),
            host=s.host,
            host_slug=s.host_slug,
        )


class GuestStaysResponse(BaseModel):
    current: list[GuestStayItem]
    upcoming: list[GuestStayItem]
    # Newest first, at most 50.
    past: list[GuestStayItem]


class PublicConfig(BaseModel):
    # The guests' bot's @name without "@"; None while the bot is off.
    guest_bot: str | None

