"""Day's own staff decide who is in the common catalogue: the owner's tick is a request, Day's
yes puts the company there. Everything here goes through the API with real sign-in, because
who may call /day/* is the point."""

import asyncio
import importlib.util
import re
import uuid
from decimal import Decimal
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.application.messaging.notifications import render
from app.config import settings
from app.domain.messaging.value_objects import NotificationEvent
from tests.test_property_tag_filter import _seed

HOSTS = "/api/v1/day/hosts"
CATALOG = "/api/v1/public/catalog"


@pytest.fixture
async def api(monkeypatch):
    from app.infrastructure.database import get_session
    from app.main import app
    from app.presentation.api.v1 import site as site_api

    # The whole catalogue, not its first 60: the test base keeps other runs' flats at the same price.
    monkeypatch.setattr(site_api, "MAX_CATALOG_FLATS", 10_000)
    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)

    async def _session():
        async with maker() as session:
            yield session

    app.dependency_overrides[get_session] = _session
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            client.maker = maker
            yield client
    finally:
        app.dependency_overrides.pop(get_session, None)
        await engine.dispose()


async def _sql(api, statement: str, **params):
    async with api.maker() as session:
        result = await session.execute(text(statement), params)
        await session.commit()
        return result


async def _scalar(api, statement: str, **params):
    async with api.maker() as session:
        return await session.scalar(text(statement), params)


class Person:
    def __init__(self, tokens: dict, me: dict):
        self.headers = {"Authorization": f"Bearer {tokens['access_token']}"}
        self.email, self.id, self.company_id = me["email"], me["id"], me["company_id"]


async def _register(api, name="Host") -> Person:
    email = f"review-{uuid.uuid4().hex[:10]}@example.com"
    tokens = (await api.post(
        "/api/v1/auth/register", json={"email": email, "password": "long-enough-pass", "company_name": name}
    )).json()
    me = (await api.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})).json()
    return Person(tokens, me)


async def _staff(api, *, two_factor=True, flag=True) -> Person:
    person = await _register(api, "Day")
    await _sql(api, "UPDATE users SET is_day_staff = :f, two_factor_enabled = :t WHERE email = :e",
               f=flag, t=two_factor, e=person.email)
    return person


def _site(slug: str, ticked: bool, **extra) -> dict:
    return {"slug": slug, "title": "Munar", "in_catalog": ticked, **extra}


async def _save_site(api, host: Person, ticked: bool, slug: str, **extra):
    answer = await api.put("/api/v1/site", json=_site(slug, ticked, **extra), headers=host.headers)
    assert answer.status_code == 200, answer.text
    return answer.json()


async def _host(api, ticked: bool | None = None) -> tuple[Person, str]:
    """A company with a site; ticked the box or not."""
    host, slug = await _register(api), f"r-{uuid.uuid4().hex[:8]}"
    await _save_site(api, host, bool(ticked), slug)
    return host, slug


async def _state(api, host: Person) -> tuple[str, bool]:
    row = (await _sql(api, "SELECT catalog_review, in_catalog FROM company_sites WHERE company_id = :c",
                      c=host.company_id)).one()
    return row[0], row[1]


# ---------- the owner's box ----------


@pytest.mark.integration
async def test_the_owner_s_tick_is_a_request_that_waits_for_day(api):
    host, slug = await _host(api)
    assert await _state(api, host) == ("none", False)

    ticked = await _save_site(api, host, True, slug)
    assert (ticked["catalog_review"], ticked["catalog_review_note"], ticked["in_catalog"]) == ("pending", None, True)

    # Saving again with the box ticked changes nothing, and so does reading it.
    assert (await _save_site(api, host, True, slug, title="Munar 2"))["catalog_review"] == "pending"
    assert (await api.get("/api/v1/site", headers=host.headers)).json()["catalog_review"] == "pending"

    # Unticked, the request is withdrawn.
    assert (await _save_site(api, host, False, slug))["catalog_review"] == "none"


@pytest.mark.integration
async def test_a_save_cannot_name_day_s_answer(api):
    host, slug = await _host(api)
    sneaky = await _save_site(api, host, False, slug, catalog_review="approved", catalog_review_note="x")
    assert (sneaky["catalog_review"], sneaky["catalog_review_note"]) == ("none", None)
    assert await _state(api, host) == ("none", False)


@pytest.mark.integration
async def test_the_tick_goes_straight_to_approved_only_where_the_stand_says_so(api, monkeypatch):
    monkeypatch.setattr(settings, "CATALOG_AUTO_APPROVE", True)
    host, slug = await _host(api)
    answer = await _save_site(api, host, True, slug)
    assert answer["catalog_review"] == "approved"
    assert await _state(api, host) == ("approved", True)


# ---------- Day's answer ----------


async def _put_in(api, host: Person, state: str, ticked: bool) -> None:
    await _sql(api, "UPDATE company_sites SET catalog_review = :s, in_catalog = :t WHERE company_id = :c",
               s=state, t=ticked, c=host.company_id)


@pytest.mark.integration
@pytest.mark.parametrize(
    ("start", "ticked", "action", "expected", "end"),
    [
        ("pending", True, "approve", 204, ("approved", True)),
        ("refused", False, "approve", 204, ("approved", True)),
        ("approved", True, "approve", 409, ("approved", True)),
        ("none", False, "approve", 409, ("none", False)),
        ("pending", True, "refuse", 204, ("refused", False)),
        ("approved", True, "refuse", 204, ("refused", False)),
        ("refused", False, "refuse", 409, ("refused", False)),
        ("none", False, "refuse", 409, ("none", False)),
    ],
)
async def test_every_move_of_day_s_answer_and_the_ones_it_refuses(api, start, ticked, action, expected, end):
    staff, (host, _) = await _staff(api), await _host(api)
    await _put_in(api, host, start, ticked)
    body = {"note": "  Фото не те  "} if action == "refuse" else None
    answer = await api.post(f"{HOSTS}/{host.company_id}/{action}", json=body, headers=staff.headers)
    assert answer.status_code == expected, answer.text
    assert await _state(api, host) == end
    if action == "refuse" and expected == 204:
        assert (await api.get("/api/v1/site", headers=host.headers)).json()["catalog_review_note"] == "Фото не те"


@pytest.mark.integration
async def test_a_refused_host_fixes_it_and_ticks_again_and_an_approved_one_stays(api):
    staff, (host, slug) = await _staff(api), await _host(api, ticked=True)
    refused = await api.post(f"{HOSTS}/{host.company_id}/refuse", json={"note": "Нет фото"}, headers=staff.headers)
    assert refused.status_code == 204
    shown = (await api.get("/api/v1/site", headers=host.headers)).json()
    assert (shown["catalog_review"], shown["in_catalog"], shown["catalog_review_note"]) == (
        "refused", False, "Нет фото"
    )

    # Saving the site with the box off does not hide the reason; the tick asks again.
    assert (await _save_site(api, host, False, slug))["catalog_review"] == "refused"
    again = await _save_site(api, host, True, slug)
    assert (again["catalog_review"], again["catalog_review_note"]) == ("pending", None)

    assert (await api.post(f"{HOSTS}/{host.company_id}/approve", headers=staff.headers)).status_code == 204
    # Approved: unticking and ticking again is the owner's own switch; Day is not asked a second time.
    assert (await _save_site(api, host, False, slug))["catalog_review"] == "approved"
    assert await _state(api, host) == ("approved", False)
    assert (await _save_site(api, host, True, slug))["catalog_review"] == "approved"
    assert await _state(api, host) == ("approved", True)


@pytest.mark.integration
@pytest.mark.parametrize("note", [None, "", "   ", "я" * 501])
async def test_a_refusal_needs_a_reason_of_up_to_500_characters(api, note):
    staff, (host, _) = await _staff(api), await _host(api, ticked=True)
    body = {} if note is None else {"note": note}
    answer = await api.post(f"{HOSTS}/{host.company_id}/refuse", json=body, headers=staff.headers)
    assert answer.status_code == 422
    assert (await _state(api, host))[0] == "pending"


@pytest.mark.integration
async def test_a_company_with_no_site_is_not_found_and_two_approvals_at_once_leave_one_winner(api):
    staff, (host, _) = await _staff(api), await _host(api, ticked=True)
    assert (await api.post(f"{HOSTS}/{uuid.uuid4()}/approve", headers=staff.headers)).status_code == 404
    await _link_chat(api, host, str(uuid.uuid4().int)[:12])

    first, second = await asyncio.gather(
        api.post(f"{HOSTS}/{host.company_id}/approve", headers=staff.headers),
        api.post(f"{HOSTS}/{host.company_id}/approve", headers=staff.headers),
    )
    assert sorted([first.status_code, second.status_code]) == [204, 409]
    assert await _state(api, host) == ("approved", True)
    # One approval, one notice to the host.
    assert len(await _notices(api, host.company_id, "catalog_decided")) == 1


@pytest.mark.integration
async def test_an_approved_host_saves_the_site_and_stays_in_the_catalogue(api):
    """The trap: the site's fields and Day's answer must not share a save."""
    staff, (host, slug) = await _staff(api), await _host(api, ticked=True)
    city, name = f"Город {uuid.uuid4().hex[:6]}", f"Студия {uuid.uuid4().hex[:6]}"
    flat = await _seed_flat(host, city, name)
    assert (await api.post(f"{HOSTS}/{host.company_id}/approve", headers=staff.headers)).status_code == 204
    assert flat in await _codes(api, city)

    for title in ("Munar", "Munar, другое имя", "Munar"):
        saved = await _save_site(api, host, True, slug, title=title, tagline="Квартиры у парка")
        assert saved["catalog_review"] == "approved"
    assert await _state(api, host) == ("approved", True)
    assert flat in await _codes(api, city)


@pytest.mark.integration
async def test_what_the_staff_list_names_and_nothing_else(api):
    staff, (host, slug) = await _staff(api), await _host(api, ticked=True)
    quiet, _ = await _host(api)
    await _seed_flat(host, "Алматы", f"Студия {uuid.uuid4().hex[:6]}")
    rows = {r["company_id"]: r for r in (await api.get(HOSTS, headers=staff.headers)).json()}
    assert host.company_id in rows and quiet.company_id not in rows
    assert set(rows[host.company_id]) == {
        "company_id", "company_name", "site_title", "site_slug", "flats", "state", "note", "at",
    }
    assert (rows[host.company_id]["state"], rows[host.company_id]["flats"], rows[host.company_id]["site_slug"]) == (
        "pending", 1, slug
    )


# ---------- what the catalogue shows ----------


async def _seed_flat(host: Person, city: str, name: str) -> str:
    from app.infrastructure.models.property import PricingConfigModel, PropertyModel

    flat, code = uuid.uuid4(), f"r{uuid.uuid4().hex[:9]}"
    await _seed(
        PropertyModel(id=flat, company_id=uuid.UUID(host.company_id), name=name, internal_name=name, type="apartment",
                      status="active", rental_mode="daily", city=city, public_code=code),
        PricingConfigModel(property_id=flat, base_price=Decimal("20000")),
    )
    return code


async def _codes(api, city: str) -> list[str]:
    return [f["code"] for f in (await api.get(CATALOG, params={"city": city})).json()["flats"]]


async def _shown(api, consumer: str, slug: str, city: str, code: str) -> bool:
    if consumer == "flats":
        return code in await _codes(api, city)
    if consumer == "cities":
        return city in [c["name"] for c in (await api.get(CATALOG)).json()["cities"]]
    if consumer == "sitemap":
        return f"/{slug}/{code}</loc>" in (await api.get("/api/v1/public/preview/sitemap.xml")).text
    if consumer == "robots_page":
        return city in (await api.get("/api/v1/public/preview/catalog")).text
    return city in (await api.get("/api/v1/public/preview/llms.txt")).text


@pytest.mark.integration
@pytest.mark.parametrize("consumer", ["flats", "cities", "sitemap", "robots_page", "llms"])
async def test_the_catalogue_its_cities_the_sitemap_and_the_robots_pages_all_wait_for_day(api, consumer):
    staff, (host, slug) = await _staff(api), await _host(api, ticked=True)
    city = f"Город {uuid.uuid4().hex[:6]}"
    code = await _seed_flat(host, city, f"Студия {uuid.uuid4().hex[:6]}")

    assert not await _shown(api, consumer, slug, city, code)  # ticked, waiting
    await api.post(f"{HOSTS}/{host.company_id}/approve", headers=staff.headers)
    assert await _shown(api, consumer, slug, city, code)
    await api.post(f"{HOSTS}/{host.company_id}/refuse", json={"note": "Скрыто"}, headers=staff.headers)
    assert not await _shown(api, consumer, slug, city, code)


# ---------- who may call /day/* ----------


def _day_routes() -> list[tuple[str, str]]:
    from app.main import app

    # FastAPI includes a router lazily: app.routes holds it as one item that lists its routes on request.
    flat = [
        inner
        for route in app.routes
        for inner in (route.effective_route_contexts() if hasattr(route, "effective_route_contexts") else [route])
    ]
    return sorted(
        (method, route.path)
        for route in flat
        if getattr(route, "path", "").startswith("/api/v1/day")
        for method in route.methods - {"HEAD", "OPTIONS"}
    )


def test_the_walk_finds_the_routes_by_itself():
    routes = _day_routes()
    assert ("GET", "/api/v1/day/hosts") in routes
    assert ("POST", "/api/v1/day/hosts/{company_id}/approve") in routes
    assert ("POST", "/api/v1/day/hosts/{company_id}/refuse") in routes
    for method, path in (
        ("GET", "/api/v1/day/promo-codes"), ("POST", "/api/v1/day/promo-codes"),
        ("GET", "/api/v1/day/promo-codes/{promo_id}"), ("PATCH", "/api/v1/day/promo-codes/{promo_id}"),
    ):
        assert (method, path) in routes


@pytest.mark.integration
async def test_every_route_under_day_is_shut_to_all_but_staff_with_two_factor(api):
    from app.infrastructure.security import create_guest_token

    owner = await _register(api)
    members = {}
    for role in ("manager", "cleaner"):
        email = f"{role}-{uuid.uuid4().hex[:8]}@example.com"
        made = await api.post("/api/v1/users", headers=owner.headers,
                              json={"email": email, "password": "long-enough-pass", "role": role})
        assert made.status_code == 201, made.text
        login = await api.post("/api/v1/auth/login", json={"email": email, "password": "long-enough-pass"})
        members[role] = {"Authorization": f"Bearer {login.json()['access_token']}"}
    scopes = (await api.get("/api/v1/api-keys/scopes", headers=owner.headers)).json()
    key = (await api.post("/api/v1/api-keys", headers=owner.headers, json={"name": "all", "scopes": scopes})).json()
    # A staff member's own API key: the flag is the user's, a key never carries it.
    staff = await _staff(api)
    staff_key = (
        await api.post("/api/v1/api-keys", headers=staff.headers, json={"name": "all", "scopes": scopes})
    ).json()
    no_two_factor = await _staff(api, two_factor=False)

    callers = {
        "owner": ({**owner.headers}, 403),
        "manager": (members["manager"], 403),
        "cleaner": (members["cleaner"], 403),
        "api key with all scopes": ({"X-API-Key": key["key"]}, 403),
        "a staff member's api key": ({"X-API-Key": staff_key["key"]}, 403),
        "guest token": ({"Authorization": f"Bearer {create_guest_token(uuid.uuid4(), 0)}"}, 401),
        "staff without two-factor": (no_two_factor.headers, 403),
        "nobody": ({}, 401),
    }
    routes = _day_routes()
    assert routes
    for method, path in routes:
        url = re.sub(r"\{[^}]+\}", str(uuid.uuid4()), path)
        for who, (headers, expected) in callers.items():
            answer = await api.request(method, url, headers=headers, json={} if method != "GET" else None)
            assert answer.status_code == expected, (method, path, who, answer.status_code, answer.text)

    # Without two-factor the page is told why, by a code it can read.
    answer = await api.get(HOSTS, headers=no_two_factor.headers)
    assert answer.json()["detail"] == {"code": "two_factor_required"}
    assert (await api.get(HOSTS, headers=owner.headers)).json()["detail"] == "Not allowed"
    # And the staff themselves get in.
    assert (await api.get(HOSTS, headers=staff.headers)).status_code == 200


@pytest.mark.integration
async def test_a_staff_member_whose_account_is_off_is_shut_out(api):
    staff = await _staff(api)
    await _sql(api, "UPDATE users SET is_active = false WHERE email = :e", e=staff.email)
    assert (await api.get(HOSTS, headers=staff.headers)).status_code == 401


# ---------- the flag has one way in ----------


@pytest.mark.integration
async def test_no_request_sets_the_staff_flag(api):
    owner = await _register(api)
    email = f"mate-{uuid.uuid4().hex[:8]}@example.com"
    made = await api.post("/api/v1/users", headers=owner.headers, json={
        "email": email, "password": "long-enough-pass", "role": "manager", "is_day_staff": True})
    assert made.status_code == 201 and made.json()["is_day_staff"] is False
    patched = await api.patch(f"/api/v1/users/{made.json()['id']}", headers=owner.headers,
                              json={"full_name": "Мате", "is_day_staff": True})
    assert patched.status_code == 200 and patched.json()["is_day_staff"] is False
    # One's own profile.
    own = await api.patch(
        f"/api/v1/users/{owner.id}", headers=owner.headers, json={"full_name": "Я", "is_day_staff": True}
    )
    assert own.status_code == 200 and own.json()["is_day_staff"] is False
    email2 = f"reg-{uuid.uuid4().hex[:8]}@example.com"
    registered = await api.post("/api/v1/auth/register", json={
        "email": email2, "password": "long-enough-pass", "company_name": "Sneaky", "is_day_staff": True})
    assert registered.status_code == 201

    assert await _scalar(api, "SELECT count(*) FROM users WHERE email IN (:a, :b, :c) AND is_day_staff",
                         a=email, b=email2, c=owner.email) == 0
    me = await api.get("/api/v1/auth/me", headers=owner.headers)
    assert me.json()["is_day_staff"] is False
    # An update of the user the flag belongs to does not undo it either.
    staff = await _staff(api)
    await api.patch(f"/api/v1/users/{staff.id}", headers=staff.headers, json={"full_name": "Сотрудник"})
    assert (await api.get("/api/v1/auth/me", headers=staff.headers)).json()["is_day_staff"] is True


def _script():
    path = Path(__file__).resolve().parent.parent / "scripts" / "make_day_staff.py"
    spec = importlib.util.spec_from_file_location("make_day_staff", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.integration
async def test_the_script_sets_and_removes_the_flag_and_warns_about_two_factor(api, capsys):
    person = await _register(api)
    script = _script()
    assert await script.main(person.email, False) == 0
    said = capsys.readouterr().out
    assert "now in Day's staff" in said and "two-factor" in said
    assert await _scalar(api, "SELECT is_day_staff FROM users WHERE email = :e", e=person.email) is True

    await _sql(api, "UPDATE users SET two_factor_enabled = true WHERE email = :e", e=person.email)
    await script.main(person.email, False)
    assert "WARNING" not in capsys.readouterr().out

    assert await script.main(person.email, True) == 0
    assert await _scalar(api, "SELECT is_day_staff FROM users WHERE email = :e", e=person.email) is False
    assert await script.main("nobody@example.com", False) == 1


# ---------- the migration and the notices ----------


@pytest.mark.integration
async def test_after_the_migration_a_host_in_the_catalogue_stays_and_one_not_in_it_stays_out(api):
    path = Path(__file__).resolve().parent.parent / "alembic" / "versions" / "079_day_admin.py"
    spec = importlib.util.spec_from_file_location("migration_079", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    listed, unlisted = await _host(api, ticked=True), await _host(api)
    # What the new column holds the moment it is added: «none» for every row.
    await _sql(api, "UPDATE company_sites SET catalog_review = 'none', in_catalog = :t WHERE company_id = :c",
               t=True, c=listed[0].company_id)
    await _sql(api, "UPDATE company_sites SET catalog_review = 'none' WHERE company_id = :c", c=unlisted[0].company_id)
    await _sql(api, migration.APPROVE_THOSE_IN_CATALOG)
    assert await _state(api, listed[0]) == ("approved", True)
    assert await _state(api, unlisted[0]) == ("none", False)


async def _notices(api, company_id: str, event: str) -> list[dict]:
    rows = await _sql(api, "SELECT target, payload FROM outbound_notifications WHERE company_id = :c AND event = :e",
                      c=company_id, e=event)
    return [{"target": r[0], "payload": r[1]} for r in rows]


async def _link_chat(api, person: Person, chat: str) -> None:
    await _sql(api, "INSERT INTO channel_identities (id, company_id, channel, external_id, display_name, user_id,"
               " is_active, created_at) VALUES (:i, :c, 'telegram', :x, '', :u, true, now())",
               i=uuid.uuid4(), c=person.company_id, x=chat, u=person.id)


@pytest.mark.integration
async def test_staff_hear_of_a_request_and_the_host_of_the_answer(api):
    staff, host = await _staff(api), await _register(api, "Munar <b>Apart</b>")
    manager = f"mgr-{uuid.uuid4().hex[:8]}@example.com"
    await api.post("/api/v1/users", headers=host.headers,
                   json={"email": manager, "password": "long-enough-pass", "role": "manager"})
    staff_chat, host_chat, other_chat = (str(uuid.uuid4().int)[:12] for _ in range(3))
    await _link_chat(api, staff, staff_chat)
    await _link_chat(api, host, host_chat)
    # A colleague of the staff member in the same company is no staff: no notice for them.
    colleague = await _register(api)
    await _link_chat(api, colleague, other_chat)

    await _save_site(api, host, True, f"r-{uuid.uuid4().hex[:8]}")
    asked = await _notices(api, staff.company_id, "catalog_requested")
    assert [n["target"] for n in asked] == [staff_chat]
    assert asked[0]["payload"]["company_name"] == "Munar <b>Apart</b>"
    # Saving again with the box ticked asks nobody a second time.
    await _save_site(api, host, True, f"r-{uuid.uuid4().hex[:8]}")
    assert len(await _notices(api, staff.company_id, "catalog_requested")) == 1

    refused = await api.post(f"{HOSTS}/{host.company_id}/refuse", json={"note": "Нужны <фото> & адрес"},
                             headers=staff.headers)
    assert refused.status_code == 204
    told = await _notices(api, host.company_id, "catalog_decided")
    assert [n["target"] for n in told] == [host_chat]
    assert told[0]["payload"] == {"approved": False, "note": "Нужны <фото> & адрес"}


def test_the_words_of_the_notices_escape_what_a_person_typed():
    asked = render(NotificationEvent.CATALOG_REQUESTED, {"company_name": "Munar <b>Apart</b> & Co"})
    assert "Munar &lt;b&gt;Apart&lt;/b&gt; &amp; Co" in asked and "<b>Apart" not in asked
    refused = render(NotificationEvent.CATALOG_DECIDED, {"approved": False, "note": "Нужны <фото> & адрес"})
    assert "Причина: Нужны &lt;фото&gt; &amp; адрес" in refused
    assert "в каталоге" in render(NotificationEvent.CATALOG_DECIDED, {"approved": True, "note": None})
