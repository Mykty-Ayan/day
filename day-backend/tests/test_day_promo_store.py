"""How Day's promo codes are stored: a code with no company, its name against the hosts' codes and
the guests' personal codes, the hosts that take part, and its uses across every host. The plan
of 0.15.0, sections 7 and 8; checking a code at a booking is in later tests."""

import asyncio
import secrets
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.domain.promo.entities import PromoCode, PromoTerms
from app.domain.promo.repositories import CodeTakenError

NOW = datetime(2030, 7, 1, 12)


def _name() -> str:
    # The test database is shared and kept: a Day code's name would take it from every host.
    return f"T{secrets.token_hex(5).upper()}"


def _code(company_id: uuid.UUID | None, code: str | None = None, **fields) -> PromoCode:
    return PromoCode(company_id=company_id, code=code or _name(), discount_percent=Decimal("10"), **fields)


@asynccontextmanager
async def _session():
    """A session of its own, committed at the end."""
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as session:
            yield session
            await session.commit()
    finally:
        await engine.dispose()


def _repo(session):
    from app.infrastructure.repositories.promo import SqlPromoCodeRepository

    return SqlPromoCodeRepository(session)


async def _seed(*rows) -> None:
    async with _session() as session:
        for row in rows:
            session.add(row)
            await session.flush()


async def _company() -> uuid.UUID:
    from app.infrastructure.models.auth import CompanyModel

    company_id = uuid.uuid4()
    await _seed(CompanyModel(id=company_id, name=f"Day code host {company_id.hex[:6]}"))
    return company_id


async def _add(promo: PromoCode) -> PromoCode:
    async with _session() as session:
        repo = _repo(session)
        return await (repo.add_day(promo) if promo.is_day else repo.add(promo))


async def _booking(company_id, promo_id, phone, *, days: int, status="confirmed", expires_at=None) -> None:
    """A night at this host with the code, on its own flat."""
    import app.infrastructure.models.agents  # noqa: F401  (bookings.agent_id points at it)
    from app.infrastructure.models.booking import BookingModel, GuestModel
    from tests.test_property_tag_filter import _flat

    flat, guest = _flat(company_id, "Т"), GuestModel(id=uuid.uuid4(), company_id=company_id, name="Гость", phone=phone)
    start = datetime(2030, 7, 1, 14) + timedelta(days=days)
    await _seed(
        flat,
        guest,
        BookingModel(
            company_id=company_id, property_id=flat.id, guest_id=guest.id, check_in=start,
            check_out=start + timedelta(days=1, hours=-2), rental_mode="daily", status=status,
            total_price=18000, calculated_price=20000, expires_at=expires_at, promo_code_id=promo_id,
        ),
    )


def _phone() -> str:
    return f"+7707{secrets.randbelow(10**7):07d}"


# ---------- The entity ----------


def test_a_code_with_no_company_is_days_and_its_terms_say_so():
    day, host = _code(None), _code(uuid.uuid4())
    assert day.is_day and not host.is_day
    assert day.terms.kind == "day" and host.terms.kind == "promo"
    assert PromoTerms.from_dict(day.terms.to_dict()) == day.terms


# ---------- Names ----------


@pytest.mark.integration
async def test_a_host_cannot_take_the_name_of_a_day_code():
    day = await _add(_code(None))
    with pytest.raises(CodeTakenError):
        await _add(_code(await _company(), day.code))


@pytest.mark.integration
async def test_day_cannot_take_the_name_of_any_hosts_code_switched_off_included():
    host = await _add(_code(await _company(), is_active=False))
    with pytest.raises(CodeTakenError):
        await _add(_code(None, host.code))


@pytest.mark.integration
async def test_two_day_codes_cannot_share_a_name():
    day = await _add(_code(None))
    with pytest.raises(CodeTakenError):
        await _add(_code(None, day.code))


@pytest.mark.integration
async def test_two_hosts_may_still_share_a_name():
    name = _name()
    await _add(_code(await _company(), name))
    await _add(_code(await _company(), name))


@pytest.mark.integration
async def test_day_cannot_take_the_name_of_a_guests_personal_code():
    from app.infrastructure.models.guest_app import GuestAccountModel

    personal = "".join(secrets.choice("23456789ABCDEFGHJKMNPQRSTUVWXYZ") for _ in range(7))
    await _seed(GuestAccountModel(id=uuid.uuid4(), phone=_phone(), language="ru", referral_code=personal))
    with pytest.raises(CodeTakenError):
        await _add(_code(None, personal))


@pytest.mark.integration
async def test_a_host_and_day_naming_a_code_at_the_same_moment_only_one_wins():
    name, company_id = _name(), await _company()

    async def make(promo: PromoCode) -> bool:
        try:
            await _add(promo)
        except CodeTakenError:
            return False
        return True

    results = await asyncio.gather(make(_code(company_id, name)), make(_code(None, name)))
    assert sorted(results) == [False, True]


@pytest.mark.integration
async def test_the_second_writer_waits_for_the_first_and_then_is_refused():
    name, company_id = _name(), await _company()
    async with _session() as first:
        await _repo(first).add(_code(company_id, name))
        second = asyncio.create_task(_add(_code(None, name)))
        await asyncio.sleep(0.5)
        # Held by the first transaction's lock on the name, not refused by a stale read.
        assert not second.done()
    with pytest.raises(CodeTakenError):
        await second


@pytest.mark.integration
async def test_the_name_check_a_new_personal_code_asks():
    day = await _add(_code(None))
    host = await _add(_code(await _company()))
    async with _session() as session:
        assert await _repo(session).day_name_taken(day.code)
        # Only Day's codes: a host's code of the same text as a personal code is the host's own matter.
        assert not await _repo(session).day_name_taken(host.code)


# ---------- Day's codes and the host's methods ----------


@pytest.mark.integration
async def test_day_codes_are_added_listed_and_switched_off_and_on():
    day = await _add(_code(None, max_uses=5))
    async with _session() as session:
        repo = _repo(session)
        assert (await repo.get_day(day.id)).max_uses == 5
        assert (await repo.get_day_by_code(day.code, lock=True)).id == day.id
        off = await repo.set_day_active(day.id, False)
        assert off.is_active is False
        assert day.id in [p.id for p in await repo.list_day()]
        assert (await repo.set_day_active(day.id, True)).is_active is True


@pytest.mark.integration
async def test_a_hosts_code_is_not_found_by_days_methods():
    company_id = await _company()
    host = await _add(_code(company_id))
    await _booking(company_id, host.id, _phone(), days=0)
    async with _session() as session:
        repo = _repo(session)
        assert await repo.get_day(host.id) is None
        assert await repo.get_day_by_code(host.code) is None
        assert await repo.set_day_active(host.id, False) is None
        assert host.id not in [p.id for p in await repo.list_day()]
        assert await repo.join_day(host.id, company_id, uuid.uuid4(), NOW) is False
        assert await repo.count_day_uses(host.id, now=NOW) == 0
        assert await repo.day_uses_by_company(host.id, now=NOW) == {}
        assert (await repo.get(company_id, host.id)).is_active is True


@pytest.mark.integration
async def test_a_day_code_is_not_found_by_the_hosts_methods():
    company_id = await _company()
    day = await _add(_code(None))
    await _booking(company_id, day.id, _phone(), days=0)
    async with _session() as session:
        repo = _repo(session)
        assert await repo.get(company_id, day.id) is None
        assert await repo.get_by_code(company_id, day.code) is None
        assert day.id not in [p.id for p in await repo.list(company_id, include_inactive=True)]
        assert day.id not in await repo.uses_by_code(company_id)
        day.discount_percent = Decimal("50")
        with pytest.raises(LookupError):
            await repo.update(day)
    async with _session() as session:
        assert (await _repo(session).get_day(day.id)).discount_percent == Decimal("10")


# ---------- Taking part ----------


@pytest.mark.integration
async def test_a_host_joins_leaves_and_joins_again():
    day = await _add(_code(None))
    munar, altyn = await _company(), await _company()
    owner, second_owner = uuid.uuid4(), uuid.uuid4()
    async with _session() as session:
        repo = _repo(session)
        assert await repo.join_day(day.id, munar, owner, NOW) is True
        assert await repo.takes_part(day.id, munar)
        assert not await repo.takes_part(day.id, altyn)

        await repo.leave_day(day.id, munar, NOW + timedelta(hours=1))
        assert not await repo.takes_part(day.id, munar, lock=True)
        (left,) = await repo.day_hosts(day.id)
        assert (left.company_id, left.joined_by, left.left_at) == (munar, owner, NOW + timedelta(hours=1))

        assert await repo.join_day(day.id, munar, second_owner, NOW + timedelta(days=1)) is True
        assert await repo.takes_part(day.id, munar, lock=True)
        (back,) = await repo.day_hosts(day.id)
        assert (back.joined_by, back.joined_at, back.left_at) == (second_owner, NOW + timedelta(days=1), None)


@pytest.mark.integration
async def test_the_hosts_of_a_code_are_its_own():
    first, second = await _add(_code(None)), await _add(_code(None))
    munar, altyn = await _company(), await _company()
    async with _session() as session:
        repo = _repo(session)
        await repo.join_day(first.id, munar, uuid.uuid4(), NOW)
        await repo.join_day(first.id, altyn, uuid.uuid4(), NOW)
        await repo.join_day(second.id, altyn, uuid.uuid4(), NOW)
        assert {h.company_id for h in await repo.day_hosts(first.id)} == {munar, altyn}
        assert [h.company_id for h in await repo.day_hosts(second.id)] == [altyn]
        assert not await repo.takes_part(second.id, munar)


# ---------- Uses ----------


@pytest.mark.integration
async def test_uses_count_across_every_host_without_cancelled_and_run_out_holds():
    day = await _add(_code(None))
    munar, altyn = await _company(), await _company()
    aigerim, bek = _phone(), _phone()
    await _booking(munar, day.id, aigerim, days=0)
    await _booking(altyn, day.id, bek, days=0)
    await _booking(altyn, day.id, aigerim, days=1, status="cancelled")
    # A hold that ran out, not yet cancelled by the sweep, and one still running.
    await _booking(altyn, day.id, aigerim, days=2, status="pending", expires_at=NOW - timedelta(minutes=1))
    await _booking(munar, day.id, bek, days=3, status="pending", expires_at=NOW + timedelta(minutes=10))
    async with _session() as session:
        repo = _repo(session)
        assert await repo.count_day_uses(day.id, now=NOW) == 3
        assert await repo.count_day_uses(day.id, now=NOW, phone=aigerim) == 1
        assert await repo.count_day_uses(day.id, now=NOW, phone=bek) == 2
        assert await repo.count_day_uses(day.id, now=NOW, phone=_phone()) == 0
        # The hosts' numbers add up to the total: the run-out hold is in neither.
        assert await repo.day_uses_by_company(day.id, now=NOW) == {munar: 2, altyn: 1}
