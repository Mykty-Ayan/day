"""Recent WhatsApp chats over HTTP: the CRM reports, the Mini App reads, each company its own."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.domain.auth.permissions import Permission
from app.domain.leads.entities import RecentChat
from tests.test_property_facts import flat  # noqa: F401  (a fixture)

_PHONE = "+77079011170"


def _at(minutes_ago: int) -> str:
    return (datetime.now(UTC) - timedelta(minutes=minutes_ago)).isoformat()


@pytest.mark.integration
async def test_only_a_key_with_chats_write_reports_a_chat(flat):  # noqa: F811  (the imported fixture)
    client, _prop, use = flat
    body = {"name": "Алия", "last_message": "Свободно на выходные?", "last_message_at": _at(5)}

    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)
    assert (await client.put(f"/api/v1/recent-chats/{_PHONE}", json=body)).status_code == 403

    use(Permission.CHATS_WRITE)
    assert (await client.put(f"/api/v1/recent-chats/{_PHONE}", json=body)).status_code == 204
    assert (await client.put("/api/v1/recent-chats/12", json=body)).status_code == 422
    naive = {**body, "last_message_at": "2030-01-01T10:00:00"}
    assert (await client.put(f"/api/v1/recent-chats/{_PHONE}", json=naive)).status_code == 422

    use(Permission.CHATS_WRITE)
    assert (await client.get("/api/v1/recent-chats")).status_code == 403


@pytest.mark.integration
async def test_the_mini_app_reads_the_freshest_first_with_the_guest_kept(flat):  # noqa: F811
    client, prop, use = flat
    use(Permission.CHATS_WRITE)
    hello = {"name": "Алия", "last_message": "здравствуйте", "last_message_at": _at(30)}
    await client.put(f"/api/v1/recent-chats/{_PHONE}", json=hello)
    # The same number written the Kazakh way, a later message: one chat, updated.
    await client.put(
        "/api/v1/recent-chats/87079011170",
        json={"last_message": "Свободно на выходные? " + "а" * 200, "last_message_at": _at(2)},
    )
    await client.put("/api/v1/recent-chats/+77079011171", json={"name": "Ерлан", "last_message_at": _at(10)})
    # Older than 30 days: not on the list.
    await client.put("/api/v1/recent-chats/+77079011172", json={"last_message_at": _at(31 * 24 * 60)})

    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)
    stay = {
        "property_id": str(prop), "guest_name": "Алия", "guest_phone": "87079011170",
        "check_in": "2030-11-01T14:00:00", "check_out": "2030-11-02T12:00:00", "rental_mode": "daily",
        "adults_count": 1,
    }
    booked = await client.post("/api/v1/bookings", json=stay)
    assert booked.status_code == 201, booked.text

    chats = (await client.get("/api/v1/recent-chats")).json()

    assert [c["phone"] for c in chats] == [_PHONE, "+77079011171"]
    first, second = chats
    assert first["name"] == "Алия"
    assert len(first["last_message"]) == 100
    assert first["guest_id"] == booked.json()["guest_id"]
    assert first["bookings_count"] == 1
    assert (second["guest_id"], second["bookings_count"], second["last_message"]) == (None, 0, None)
    assert len((await client.get("/api/v1/recent-chats?limit=1")).json()) == 1


@pytest.mark.integration
async def test_another_companys_chats_stay_out_of_the_list(flat):  # noqa: F811
    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.repositories.leads import SqlRecentChatRepository

    client, _prop, use = flat
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    other = uuid.uuid4()
    try:
        async with maker() as session:
            session.add(CompanyModel(id=other, name=f"Chats test {other.hex[:6]}"))
            await session.flush()
            repo = SqlRecentChatRepository(session)
            await repo.save(
                RecentChat(company_id=other, phone=_PHONE, name="Чужой", last_message_at=datetime.now(UTC))
            )
            await session.commit()

        use(Permission.BOOKINGS_READ)
        assert (await client.get("/api/v1/recent-chats")).json() == []

        # Our own report of the same number does not touch theirs.
        use(Permission.CHATS_WRITE)
        await client.put(f"/api/v1/recent-chats/{_PHONE}", json={"name": "Свой", "last_message_at": _at(1)})
        use(Permission.BOOKINGS_READ)
        assert [c["name"] for c in (await client.get("/api/v1/recent-chats")).json()] == ["Свой"]
        async with maker() as session:
            theirs = await SqlRecentChatRepository(session).get(other, _PHONE)
            assert theirs is not None and theirs.name == "Чужой"
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_two_reports_of_a_new_number_at_once_keep_one_row_and_the_later_message():
    import asyncio

    from app.infrastructure.models.auth import CompanyModel
    from app.infrastructure.repositories.leads import SqlRecentChatRepository

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    company = uuid.uuid4()
    now = datetime.now(UTC)
    try:
        async with maker() as session:
            session.add(CompanyModel(id=company, name=f"Chats race {company.hex[:6]}"))
            await session.commit()
        async with maker() as first, maker() as second:
            later = RecentChat(company_id=company, phone=_PHONE, last_message="позже", last_message_at=now)
            earlier = RecentChat(
                company_id=company, phone=_PHONE, last_message="раньше", last_message_at=now - timedelta(minutes=1)
            )
            await SqlRecentChatRepository(first).save(later)
            # The earlier report lands as the later one commits: it neither fails on the
            # unique index nor writes its older text over the later one.
            await asyncio.gather(SqlRecentChatRepository(second).save(earlier), first.commit())
            await second.commit()
        async with maker() as session:
            kept = await SqlRecentChatRepository(session).list_since(company, now - timedelta(days=1), 10)
        assert [c.last_message for c in kept] == ["позже"]
    finally:
        await engine.dispose()
