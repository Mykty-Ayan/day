"""The guests' app: sign in by the guests' Telegram bot, the guest's own details, and their
stays at every host. Signed in with a guest token only (`guest_deps`)."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.guest_app.stays import ListGuestStaysService
from app.application.promo.rewards import RewardsService
from app.config import settings
from app.domain.guest_app.entities import GuestAccount
from app.domain.promo.rewards import REWARD_PERCENT, REWARDS_PER_BOOKING
from app.domain.settings.entities import DEFAULT_TIME_ZONE
from app.infrastructure.database import get_session
from app.infrastructure.repositories.booking import SqlBookingPaymentRepository
from app.infrastructure.repositories.guest_app import SqlGuestAccountRepository, SqlGuestStayRepository
from app.infrastructure.repositories.promo import SqlRewardRepository
from app.infrastructure.security import create_guest_token
from app.infrastructure.telegram_init_data import InitDataError, verify_init_data
from app.presentation.api.guest_deps import get_guest
from app.presentation.schemas.guest_app import (
    GuestMe,
    GuestMeUpdate,
    GuestReferral,
    GuestSessionRequest,
    GuestSessionResponse,
    GuestStayItem,
    GuestStaysResponse,
)

guest_app_router = APIRouter(prefix="/guest-app", tags=["guest-app"])


@guest_app_router.post("/session", response_model=GuestSessionResponse)
async def guest_session(body: GuestSessionRequest, session: AsyncSession = Depends(get_session)):
    """Telegram's signed initData of the guests' bot for a guest token.

    Only the guests' bot's token checks it: never the staff bot's, whose Mini App is the cabinet.
    No account for this Telegram yet: 404 `no_phone`, the app asks to share the number in the chat.
    """
    if not settings.GUEST_BOT_TOKEN:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="The guests' bot is off")
    try:
        user = verify_init_data(body.init_data, settings.GUEST_BOT_TOKEN)
    except InitDataError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e))

    accounts = SqlGuestAccountRepository(session)
    account = await accounts.get_by_telegram_id(user.id)
    if account is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail={"code": "no_phone"})
    account.last_seen_at = datetime.utcnow()
    await accounts.save(account)
    await session.commit()
    return GuestSessionResponse(
        token=create_guest_token(account.id, account.token_version), me=GuestMe.from_account(account)
    )


@guest_app_router.get("/me", response_model=GuestMe)
async def get_me(guest: GuestAccount = Depends(get_guest)):
    return GuestMe.from_account(guest)


@guest_app_router.patch("/me", response_model=GuestMe)
async def update_me(
    body: GuestMeUpdate,
    guest: GuestAccount = Depends(get_guest),
    session: AsyncSession = Depends(get_session),
):
    if body.name is not None:
        guest.name = body.name
    if body.language is not None:
        guest.language = body.language
    if body.wants_news is not None:
        guest.wants_news = body.wants_news
    await SqlGuestAccountRepository(session).save(guest)
    await session.commit()
    return GuestMe.from_account(guest)


@guest_app_router.get("/bookings", response_model=GuestStaysResponse)
async def list_bookings(guest: GuestAccount = Depends(get_guest), session: AsyncSession = Depends(get_session)):
    """The guest's own stays at every host, by the exact number they shared in Telegram."""
    stays = await ListGuestStaysService(SqlGuestStayRepository(session), SqlBookingPaymentRepository(session)).execute(
        guest.phone
    )
    return GuestStaysResponse(
        current=[GuestStayItem.from_item(i) for i in stays.current],
        upcoming=[GuestStayItem.from_item(i) for i in stays.upcoming],
        past=[GuestStayItem.from_item(i) for i in stays.past],
    )


@guest_app_router.get("/referral", response_model=GuestReferral)
async def referral(guest: GuestAccount = Depends(get_guest), session: AsyncSession = Depends(get_session)):
    """The guest's code and rewards for friends, by Day's own date: the rewards are spent at
    any host, and each booking counts them again by its host's date."""
    rewards = await RewardsService(SqlRewardRepository(session)).rewards(guest.id, DEFAULT_TIME_ZONE)
    balance = rewards.balance
    return GuestReferral(
        code=guest.referral_code,
        link=f"{settings.PUBLIC_APP_URL.rstrip('/')}/?promo={guest.referral_code}",
        friends_came=rewards.friends_came,
        available=balance.available,
        percent=int(REWARD_PERCENT) * min(balance.available, REWARDS_PER_BOOKING),
        burns_at=balance.burns_at,
        limit_reached=balance.limit_reached,
    )
