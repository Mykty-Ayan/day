"""The notice that tells a host's owner about a new Day promo code (0.15.0, PR 9): the staff bot, owners of
companies in the catalogue only, once per chat, only when a code is made. The test database is shared and kept,
so each test reads the queue of its own companies and never the whole of it."""

import uuid
from datetime import date

import pytest

from app.application.messaging.notifications import render
from app.domain.messaging.value_objects import NotificationEvent
from tests import test_catalog_review as review
from tests.test_catalog_review import _link_chat, _notices, _put_in, _register, _sql, _staff
from tests.test_day_promo_store import _name

# The client of test_catalog_review: the same sign-in, hosts and shared database.
api = review.api

URL = "/api/v1/day/promo-codes"
EVENT = "day_promo_created"
NBSP = " "


def _chat() -> str:
    return str(uuid.uuid4().int)[:12]


async def _listed(api) -> review.Person:
    """An owner whose company is in the catalogue: the tick and Day's yes."""
    host = (await review._host(api, True))[0]
    await _put_in(api, host, "approved", True)
    return host


async def _manager(api, host: review.Person) -> str:
    email = f"mgr-{uuid.uuid4().hex[:8]}@example.com"
    made = await api.post("/api/v1/users", headers=host.headers,
                          json={"email": email, "password": "long-enough-pass", "role": "manager"})
    assert made.status_code in (200, 201), made.text
    return (await _sql(api, "SELECT id FROM users WHERE email = :e", e=email)).scalar()


async def _targets(api, *hosts: review.Person) -> list[str]:
    """The chats told, over the given companies."""
    told = [n["target"] for h in hosts for n in await _notices(api, h.company_id, EVENT)]
    return sorted(told)


@pytest.mark.integration
async def test_the_owner_of_a_company_in_the_catalogue_is_told_and_no_one_else(api):
    staff = await _staff(api)
    listed, pending, no_site = await _listed(api), (await review._host(api, True))[0], await _register(api)
    await _put_in(api, pending, "pending", True)
    owner_chat, manager_chat, orphan_chat, pending_chat, bare_chat = (_chat() for _ in range(5))
    await _link_chat(api, listed, owner_chat)
    await _link_chat(api, pending, pending_chat)
    await _link_chat(api, no_site, bare_chat)
    manager_id = await _manager(api, listed)
    await _sql(api, "INSERT INTO channel_identities (id, company_id, channel, external_id, display_name, user_id,"
               " is_active, created_at) VALUES (:i, :c, 'telegram', :x, '', :u, true, now())",
               i=uuid.uuid4(), c=listed.company_id, x=manager_chat, u=manager_id)
    await _sql(api, "INSERT INTO channel_identities (id, company_id, channel, external_id, display_name, user_id,"
               " is_active, created_at) VALUES (:i, :c, 'telegram', :x, '', NULL, true, now())",
               i=uuid.uuid4(), c=listed.company_id, x=orphan_chat)

    code = _name()
    made = await api.post(URL, headers=staff.headers, json={"code": code, "discount_percent": "10"})
    assert made.status_code == 201, made.text

    assert await _targets(api, listed, pending, no_site) == [owner_chat]
    told = (await _notices(api, listed.company_id, EVENT))[0]["payload"]
    assert told["code"] == code
    text = render(NotificationEvent.DAY_PROMO_CREATED, told)
    assert code in text and f"10{NBSP}%" in text and "скидку оплачиваете вы" in text


@pytest.mark.integration
async def test_each_chat_of_an_owner_and_each_owner_of_a_company_is_told_once(api):
    staff = await _staff(api)
    host = await _listed(api)
    second = await _manager(api, host)
    await _sql(api, "UPDATE users SET role = 'owner' WHERE id = :u", u=second)
    first_chat, second_chat, partner_chat = _chat(), _chat(), _chat()
    await _link_chat(api, host, first_chat)
    await _link_chat(api, host, second_chat)
    await _sql(api, "INSERT INTO channel_identities (id, company_id, channel, external_id, display_name, user_id,"
               " is_active, created_at) VALUES (:i, :c, 'telegram', :x, '', :u, true, now())",
               i=uuid.uuid4(), c=host.company_id, x=partner_chat, u=second)

    made = await api.post(URL, headers=staff.headers, json={"code": _name(), "discount_fixed": "2000"})
    assert made.status_code == 201
    assert await _targets(api, host) == sorted([first_chat, second_chat, partner_chat])


@pytest.mark.integration
async def test_switching_a_code_off_and_on_a_taken_name_and_a_bad_code_tell_no_one(api):
    staff = await _staff(api)
    host = await _listed(api)
    await _link_chat(api, host, _chat())
    code = _name()
    made = (await api.post(URL, headers=staff.headers, json={"code": code, "discount_percent": "10"})).json()
    assert len(await _notices(api, host.company_id, EVENT)) == 1

    for active in (False, True):
        switched = await api.patch(f"{URL}/{made['id']}", headers=staff.headers, json={"is_active": active})
        assert switched.status_code == 200
    taken = await api.post(URL, headers=staff.headers, json={"code": code, "discount_percent": "5"})
    assert taken.status_code == 409
    too_much = await api.post(URL, headers=staff.headers, json={"code": _name(), "discount_percent": "99"})
    assert too_much.status_code == 422
    assert len(await _notices(api, host.company_id, EVENT)) == 1


@pytest.mark.integration
async def test_a_notice_that_fails_to_queue_does_not_undo_the_code(api, monkeypatch):
    from app.presentation.api.v1 import day as day_api

    async def _broken(*args, **kwargs):
        raise RuntimeError("the queue is down")

    monkeypatch.setattr(day_api, "notify_day_code_made", _broken)
    staff = await _staff(api)
    made = await api.post(URL, headers=staff.headers, json={"code": _name(), "discount_percent": "10"})
    assert made.status_code == 201, made.text
    listed = (await api.get(URL, headers=staff.headers)).json()
    assert made.json()["id"] in [c["id"] for c in listed]


def test_the_words_for_a_percent_code_with_every_condition_set():
    text = render(NotificationEvent.DAY_PROMO_CREATED, {
        "code": "ZIMA", "discount_percent": "12.50", "discount_fixed": None, "book_until": "2027-01-31",
        "stay_from": "2027-02-01", "stay_until": "2027-02-28", "min_nights": 3, "max_uses": 50,
        "once_per_guest": True, "calendar_nights": True,
    })
    assert "ZIMA" in text and f"12,5{NBSP}% на ночи" in text
    for line in ("Забронировать до 31 января 2027", "Ночи с 1 февраля 2027 по 28 февраля 2027", "От 3 ночей",
                 "Скидка и на цены, которые вы поставили в календаре", "Одна бронь на номер гостя",
                 "Броней всего: 50"):
        assert line in text
    assert "Брони → Промокоды" in text and "Промокоды Day" in text and "!" not in text


def test_the_words_for_a_sum_code_with_no_conditions_and_what_a_person_typed():
    text = render(NotificationEvent.DAY_PROMO_CREATED, {
        "code": "A&B<i>", "discount_percent": None, "discount_fixed": "5000.00", "book_until": None,
        "stay_from": None, "stay_until": None, "min_nights": 1, "max_uses": None, "once_per_guest": False,
    })
    assert f"5{NBSP}000{NBSP}₸ с цены ночей" in text and "A&amp;B&lt;i&gt;" in text and "<i>" not in text
    for absent in ("Забронировать до", "Ночи с", "Ночи по", "От ", "календаре", "Одна бронь", "Броней всего"):
        assert absent not in text
    assert "!" not in text and "скидку оплачиваете вы" in text


def test_a_date_of_this_year_has_no_year():
    today = date.today()
    text = render(NotificationEvent.DAY_PROMO_CREATED, {
        "code": "X1", "discount_percent": "10", "book_until": date(today.year, 12, 31).isoformat(), "min_nights": 1,
    })
    assert "Забронировать до 31 декабря" in text and str(today.year) not in text
