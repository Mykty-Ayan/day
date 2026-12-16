"""Another company's records, named by their own ids: a checklist's items, a booking's files,
comments and change log, and everything the assistant reaches in words.

Each request is the manager's of one company with an id of the other's. The answer is a
refusal, and the other company's rows are there, as they were, afterwards.
"""

import uuid
from datetime import date

import pytest
from sqlalchemy import func, select

from app.domain.auth.permissions import Permission
from app.domain.auth.value_objects import UserRole
from app.infrastructure.models.booking import (
    BookingAuditLogModel,
    BookingCommentModel,
    BookingFileModel,
    BookingModel,
    BookingPaymentModel,
)
from app.infrastructure.models.cleaning import (
    CleaningChecklistItemModel,
    CleaningChecklistTemplateModel,
    CleaningTaskModel,
)
from app.presentation.api.v1.assistant import _tools_for
from tests.test_api_permissions import _api_key_principal, _user_principal
from tests.test_cleaner_company_guard import _booking, tenants  # noqa: F401


@pytest.fixture
async def theirs(tenants):  # noqa: F811  (the imported fixture)
    """The other company's checklist and a stay of theirs with a file, a comment and a change."""
    booking = await _booking(tenants, tenants.their_company, tenants.their_prop_id)
    ids = {name: uuid.uuid4() for name in ("template", "item", "file", "my_template", "my_item")}
    async with tenants.maker() as session:
        for template, item, company in (("template", "item", tenants.their_company),
                                        ("my_template", "my_item", tenants.company)):
            session.add(CleaningChecklistTemplateModel(id=ids[template], company_id=company, name="Генеральная"))
            await session.flush()
            session.add(CleaningChecklistItemModel(id=ids[item], template_id=ids[template], title="Окна"))
        session.add(BookingFileModel(id=ids["file"], booking_id=booking, file_url="http://minio/x/passport.jpg",
                                     file_name="passport.jpg", file_type="image/jpeg"))
        session.add(BookingCommentModel(booking_id=booking, content="Приедет ночью"))
        session.add(BookingAuditLogModel(booking_id=booking, field_name="total_price", new_value="50000",
                                         action="update"))
        await session.commit()
    return ids | {"booking": booking}


async def _count(tenants, model, *where) -> int:  # noqa: F811
    async with tenants.maker() as session:
        return await session.scalar(select(func.count()).select_from(model).where(*where))


async def _item_title(tenants, item_id) -> str | None:  # noqa: F811
    async with tenants.maker() as session:
        return await session.scalar(
            select(CleaningChecklistItemModel.title).where(CleaningChecklistItemModel.id == item_id)
        )


# ---------- a checklist's items ----------


@pytest.mark.integration
# Under their own template, and under one of the caller's: the item's id alone must not do.
@pytest.mark.parametrize("template", ["template", "my_template"])
async def test_a_checklist_item_of_another_company_is_not_deleted(tenants, theirs, template):  # noqa: F811
    response = await tenants.call("DELETE", f"/checklists/{theirs[template]}/items/{theirs['item']}")
    assert (response.status_code, response.json()) == (404, {"detail": "Checklist item not found"})
    assert await _item_title(tenants, theirs["item"]) == "Окна"


@pytest.mark.integration
async def test_a_checklist_item_of_ones_own_is_deleted(tenants, theirs):  # noqa: F811
    response = await tenants.call("DELETE", f"/checklists/{theirs['my_template']}/items/{theirs['my_item']}")
    assert response.status_code == 204
    assert await _item_title(tenants, theirs["my_item"]) is None


@pytest.mark.integration
async def test_a_checklist_of_another_company_is_not_edited(tenants, theirs):  # noqa: F811
    template, item = theirs["template"], theirs["item"]
    for method, path, body in (
        ("PATCH", f"/checklists/{template}/items/{item}", {"title": "Чужое"}),
        ("POST", f"/checklists/{template}/items", {"title": "Чужое"}),
        ("POST", f"/checklists/{template}/items/reorder", {"item_ids": [str(item)]}),
    ):
        response = await tenants.call(method, path, body)
        assert response.status_code == 400, (path, response.text)
    assert await _item_title(tenants, item) == "Окна"
    assert await _count(tenants, CleaningChecklistItemModel, CleaningChecklistItemModel.template_id == template) == 1


# ---------- a booking's files, comments, change log ----------


@pytest.mark.integration
async def test_a_booking_of_another_company_shows_and_takes_nothing(tenants, theirs):  # noqa: F811
    booking, file = theirs["booking"], theirs["file"]
    for method, path, body in (
        ("GET", "files", None),
        ("GET", f"files/{file}/download", None),
        ("DELETE", f"files/{file}", None),
        ("GET", "comments", None),
        ("POST", "comments", {"content": "Чужой"}),
        ("GET", "audit-log", None),
    ):
        response = await tenants.call(method, f"/bookings/{booking}/{path}", body)
        assert response.status_code == 404, (method, path, response.text)
    assert await _count(tenants, BookingFileModel, BookingFileModel.booking_id == booking) == 1
    assert await _count(tenants, BookingCommentModel, BookingCommentModel.booking_id == booking) == 1


# ---------- the assistant ----------


@pytest.mark.integration
async def test_the_assistant_finds_nothing_of_another_company(tenants, theirs):  # noqa: F811
    from app.infrastructure.assistant.factory import build_assistant_tools

    async with tenants.maker() as session:
        tools = build_assistant_tools(session, tenants.company, today=date(2030, 12, 1), sees_secrets=True)
        assert await tools["bookings"].run(search="Жалгас") == []
        today = await tools["today"].run(day="2030-12-01")
        found = await tools["property_info"].run(query=f"t-{tenants.their_prop_id.hex[:6]}")
    assert "Жалгас" not in str(today)
    assert str(tenants.their_prop_id) not in str(found) and "address" not in found


@pytest.mark.integration
async def test_the_assistant_changes_nothing_of_another_company(tenants, theirs):  # noqa: F811
    booking, flat = str(theirs["booking"]), f"t-{tenants.their_prop_id.hex[:6]}"
    for tool, arguments in (
        ("extend_booking", {"booking_id": booking, "nights": 1}),
        ("record_payment", {"booking_id": booking, "amount": 1000}),
        ("create_booking", {"property_query": flat, "guest_name": "Чужой", "check_in": "2031-01-10"}),
        ("schedule_cleaning", {"property_query": flat, "day": "2031-01-10"}),
    ):
        response = await tenants.call("POST", "/assistant/confirm", {"tool": tool, "arguments": arguments})
        assert response.status_code == 400, (tool, response.text)
        assert "не найдена" in response.json()["detail"], tool
    async with tenants.maker() as session:
        row = await session.get(BookingModel, theirs["booking"])
        assert row.check_out.date() == date(2030, 12, 3)
    assert await _count(tenants, BookingPaymentModel, BookingPaymentModel.booking_id == theirs["booking"]) == 0
    assert await _count(tenants, BookingModel, BookingModel.property_id == tenants.their_prop_id) == 1
    assert await _count(tenants, CleaningTaskModel, CleaningTaskModel.property_id == tenants.their_prop_id) == 1


# ---------- the assistant gives a key no more than the API does ----------


def test_a_key_with_bookings_alone_is_not_told_the_revenue_nor_plans_cleanings():
    narrow = _tools_for(_api_key_principal(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE), None, None)
    assert {"bookings", "create_booking", "record_payment"} <= narrow.keys()
    assert not {"money", "schedule_cleaning"} & narrow.keys()

    wide = _tools_for(
        _api_key_principal(Permission.BOOKINGS_READ, Permission.ANALYTICS_READ, Permission.CLEANING_WRITE), None, None
    )
    assert {"money", "schedule_cleaning"} <= wide.keys()


@pytest.mark.parametrize("role", [UserRole.OWNER, UserRole.MANAGER])
def test_the_owner_and_the_manager_keep_every_tool(role):
    from app.infrastructure.assistant.factory import build_assistant_tools

    assert _tools_for(_user_principal(role), None, None).keys() == build_assistant_tools(None, uuid.uuid4()).keys()
