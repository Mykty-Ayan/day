"""Who wrote to the company's WhatsApp lately, as the CRM reports it: the newest
message wins whatever order the reports come in, the text is cut, and nothing is
kept past 30 days."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest

from app.application.leads.recent_chats import RecentChatsService, chat_phone
from app.domain.leads.entities import RecentChat
from app.domain.leads.repositories import RecentChatRepository

NOW = datetime(2026, 12, 7, 12, 0, tzinfo=UTC)


class FakeChats(RecentChatRepository):
    def __init__(self) -> None:
        self.rows: dict[tuple[uuid.UUID, str], RecentChat] = {}

    async def get(self, company_id, phone):
        return self.rows.get((company_id, phone))

    async def save(self, chat):
        self.rows[(chat.company_id, chat.phone)] = chat
        return chat

    async def list_since(self, company_id, since, limit):
        rows = [c for (company, _), c in self.rows.items() if company == company_id and c.last_message_at >= since]
        return sorted(rows, key=lambda c: c.last_message_at, reverse=True)[:limit]

    async def delete_before(self, company_id, cutoff):
        gone = [key for key, c in self.rows.items() if key[0] == company_id and c.last_message_at < cutoff]
        for key in gone:
            del self.rows[key]
        return len(gone)


def test_a_kazakh_number_in_any_form_is_one_number_and_others_keep_their_code():
    assert chat_phone("8 701 555 12 34") == chat_phone("+7 701 555 12 34") == chat_phone("7015551234") == "+77015551234"
    assert chat_phone("+852 9123 4567") == "+85291234567"
    assert chat_phone("12345") == ""


async def test_the_newest_message_wins_whatever_order_the_reports_come_in():
    chats = FakeChats()
    svc = RecentChatsService(chats)
    company = uuid.uuid4()
    at = NOW - timedelta(hours=1)
    await svc.record(
        company, "+77015551234", name="Алия", last_message="на выходные свободно?", last_message_at=at, now=NOW
    )
    # The same report twice, then an older one late: nothing changes.
    await svc.record(company, "87015551234", last_message="на выходные свободно?", last_message_at=at, now=NOW)
    await svc.record(
        company, "87015551234", last_message="здравствуйте", last_message_at=at - timedelta(minutes=5), now=NOW
    )
    [chat] = await svc.recent(company, now=NOW)
    assert (chat.name, chat.last_message, chat.last_message_at) == ("Алия", "на выходные свободно?", at)

    # A newer one replaces the text and keeps the name it does not carry.
    await svc.record(company, "+7 701 555 12 34", last_message="а парковка есть?", last_message_at=NOW, now=NOW)
    [chat] = await svc.recent(company, now=NOW)
    assert (chat.name, chat.last_message) == ("Алия", "а парковка есть?")


async def test_the_text_is_cut_and_a_clock_ahead_of_ours_does_not_pin_the_chat():
    chats = FakeChats()
    svc = RecentChatsService(chats)
    company = uuid.uuid4()
    chat = await svc.record(
        company, "+77015551234", last_message="а" * 300, last_message_at=NOW + timedelta(days=3), now=NOW
    )
    assert len(chat.last_message) == 100
    assert chat.last_message_at == NOW


async def test_a_chat_older_than_30_days_is_neither_listed_nor_kept():
    chats = FakeChats()
    svc = RecentChatsService(chats)
    company, other = uuid.uuid4(), uuid.uuid4()
    await svc.record(company, "+77015551234", last_message_at=NOW - timedelta(days=31), now=NOW - timedelta(days=2))
    await svc.record(other, "+77015551234", last_message_at=NOW - timedelta(days=40), now=NOW - timedelta(days=40))
    assert await svc.recent(company, now=NOW) == []
    # The next report clears the company's old chats, and only the company's.
    await svc.record(company, "+77770000000", last_message_at=NOW, now=NOW)
    assert [c.phone for c in chats.rows.values() if c.company_id == company] == ["+77770000000"]
    assert (other, "+77015551234") in chats.rows


async def test_no_number_no_chat():
    with pytest.raises(ValueError):
        await RecentChatsService(FakeChats()).record(uuid.uuid4(), "abc", last_message_at=NOW, now=NOW)
