"""Finding the promo code a guest named, and whether a new booking may take it."""

from __future__ import annotations

import re
import uuid
from datetime import datetime

from app.application.booking.stay_rules import company_now
from app.domain.booking.repositories import GuestRepository
from app.domain.phone import phone_e164
from app.domain.promo.entities import FriendCode, PromoCode, PromoRefusedError, friend_terms, normalise_code
from app.domain.promo.repositories import FriendCodeRepository, PromoCodeRepository
from app.domain.settings.repositories import CompanySettingsRepository

_E164 = re.compile(r"^\+\d{10,15}$")


class CheckPromoCodeService:
    def __init__(
        self,
        promo_repo: PromoCodeRepository,
        guest_repo: GuestRepository,
        settings_repo: CompanySettingsRepository | None = None,
        friends: FriendCodeRepository | None = None,
    ) -> None:
        self._promo_repo = promo_repo
        self._guest_repo = guest_repo
        # The company's clock for book_until, and whether it accepts invited guests; without it,
        # the default zone and no guest's personal code.
        self._settings_repo = settings_repo
        # Without it only the host's own codes are known.
        self._friends = friends

    async def execute(
        self, company_id: uuid.UUID, raw: str, phone: str | None, *, lock: bool
    ) -> PromoCode | FriendCode:
        """The host's code, else a Day code the host takes part in, else a guest's personal code,
        or PromoRefusedError. lock: in the booking's transaction, so two bookings racing for the
        last use, or for a number's first booking, count one after the other. Whether the code
        takes anything off the stay is the price's to tell."""
        code = normalise_code(raw)
        promo = await self._promo_repo.get_by_code(company_id, code, lock=lock)
        if promo is None or not promo.is_active:
            # The host's own code wins: a Day code is looked for only when there is none.
            return await self._day(company_id, code, phone, lock=lock)
        if promo.book_until is not None:
            # Inclusive, by the company's own date.
            if (await company_now(self._settings_repo, company_id)).date() > promo.book_until:
                raise PromoRefusedError("expired")
        if promo.max_uses is not None and await self._promo_repo.count_uses(company_id, promo.id) >= promo.max_uses:
            raise PromoRefusedError("used_up")
        if promo.once_per_guest and phone:
            guests = await self._guest_repo.list_by_phone(company_id, phone)
            if guests and await self._promo_repo.count_uses(company_id, promo.id, guest_ids=[g.id for g in guests]):
                raise PromoRefusedError("guest_used")
        return promo

    async def _day(
        self, company_id: uuid.UUID, code: str, phone: str | None, *, lock: bool
    ) -> PromoCode | FriendCode:
        """A Day code, if this host takes part and this booking may take it. Used up and taken by
        this number read alike, "unavailable", on every path: the host, its manager or its CRM key
        must not learn from a refusal that a number booked with the code at another host.
        Locks, with lock, always in this order: the code's row, the host's participation row, the
        number (after the host's own code's row, which execute read first). A booking and the
        host's leaving meet on the participation row only."""
        promo = await self._promo_repo.get_day_by_code(code, lock=lock)
        takes_part = promo is not None and await self._promo_repo.takes_part(promo.id, company_id, lock=lock)
        if not takes_part or not promo.is_active:
            # A host that does not take part reads "unknown", as for no code at all, and does
            # not learn that the code exists. Day codes never share a personal code's name.
            return await self._friend(company_id, code, phone, lock=lock)
        if promo.book_until is not None:
            # By the date of the company the booking is at, as a host's code.
            if (await company_now(self._settings_repo, company_id)).date() > promo.book_until:
                raise PromoRefusedError("expired")
        now = datetime.utcnow()
        # Uses at every host: the code's row, held with lock, makes racing bookings count in turn.
        if promo.max_uses is not None and await self._promo_repo.count_day_uses(promo.id, now=now) >= promo.max_uses:
            raise PromoRefusedError("unavailable")
        # The number only for a booking being made, never for a price: asking the price with any
        # number would tell whether it took the code somewhere in Day. Not E.164, or none: not checked.
        number = phone_e164(phone)
        if promo.once_per_guest and lock and number is not None and _E164.match(number):
            if self._friends is not None:  # None over the tests' fakes, which hold nothing
                await self._friends.lock_phone(number)
            if await self._promo_repo.count_day_uses(promo.id, now=now, phone=number):
                raise PromoRefusedError("unavailable")
        return promo

    async def _friend(self, company_id: uuid.UUID, code: str, phone: str | None, *, lock: bool) -> FriendCode:
        """A guest's personal code, if this booking may take it. Every failure is "unknown", the
        answer to a code that does not exist: another answer would tell a host, or a stranger
        on a public page, that a number has booked somewhere in Day, or whose code it is.
        Without a phone (a public quote) the number is not checked; a booking needs one."""
        inviter = await self._friends.inviter(code) if self._friends else None
        settings = await self._settings_repo.get_by_company(company_id) if self._settings_repo else None
        if inviter is None or settings is None or not settings.accepts_referrals:
            raise PromoRefusedError("unknown")
        if phone is not None or lock:
            number = phone_e164(phone)
            if number is None or not _E164.match(number):
                raise PromoRefusedError("unknown")
            if lock:
                await self._friends.lock_phone(number)
            if number == inviter.phone or await self._friends.has_booked(number, datetime.utcnow()):
                raise PromoRefusedError("unknown")
        return FriendCode(inviter_id=inviter.id, terms=friend_terms(code))
