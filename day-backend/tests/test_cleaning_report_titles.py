"""The owner reads a cleaning report by its points' names, not «Пункт 1, Пункт 2».

A report keeps only the ids of the checklist points; the owner's screen had nothing
else to show. The point's title comes with it now, and only a point of the company's
own templates: an id from another company's template gives no title.
"""

import uuid
from datetime import date

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.domain.auth.value_objects import UserRole


@pytest.mark.integration
async def test_a_report_names_its_points_and_only_the_company_own():
    from app.domain.auth.permissions import permissions_for_role
    from app.infrastructure.database import get_session
    from app.infrastructure.models.auth import CompanyModel, UserModel
    from app.infrastructure.models.cleaning import (
        CleaningChecklistItemModel,
        CleaningChecklistTemplateModel,
        CleaningReportChecklistModel,
        CleaningReportModel,
        CleaningTaskModel,
    )
    from app.infrastructure.models.property import PropertyModel
    from app.main import app
    from app.presentation.api.deps import Principal, get_principal

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    ours, theirs, owner_id, prop_id, task_id, report_id = (uuid.uuid4() for _ in range(6))
    own_template, other_template, beds, floor, secret = (uuid.uuid4() for _ in range(5))
    async with maker() as session:
        session.add_all([
            CompanyModel(id=ours, name=f"Report titles {ours.hex[:6]}"),
            CompanyModel(id=theirs, name=f"Report titles other {theirs.hex[:6]}"),
        ])
        await session.flush()
        session.add(UserModel(id=owner_id, email=f"{owner_id.hex[:10]}@example.com", hashed_password="x",
                              company_id=ours, role="owner"))
        session.add(PropertyModel(id=prop_id, company_id=ours, name="Т14", internal_name="t14",
                                  type="apartment", status="active", rental_mode="daily"))
        session.add_all([
            CleaningChecklistTemplateModel(id=own_template, company_id=ours, name="Обычная"),
            CleaningChecklistTemplateModel(id=other_template, company_id=theirs, name="Чужая"),
        ])
        await session.flush()
        session.add_all([
            CleaningChecklistItemModel(id=beds, template_id=own_template, title="Застелить кровати", sort_order=0),
            CleaningChecklistItemModel(id=floor, template_id=own_template, title="Помыть пол", sort_order=1),
            CleaningChecklistItemModel(id=secret, template_id=other_template, title="Чужой пункт", sort_order=0),
            CleaningTaskModel(id=task_id, company_id=ours, property_id=prop_id, cleaner_id=owner_id,
                              status="done", scheduled_date=date(2026, 12, 14)),
        ])
        await session.flush()
        session.add(CleaningReportModel(id=report_id, task_id=task_id, cleaner_id=owner_id))
        await session.flush()
        session.add_all([
            CleaningReportChecklistModel(report_id=report_id, checklist_item_id=beds, is_done=True),
            CleaningReportChecklistModel(report_id=report_id, checklist_item_id=floor, is_done=False),
            CleaningReportChecklistModel(report_id=report_id, checklist_item_id=secret, is_done=True),
        ])
        await session.commit()

    async def _session():
        async with maker() as session:
            yield session

    app.dependency_overrides[get_session] = _session
    app.dependency_overrides[get_principal] = lambda: Principal(
        company_id=ours, permissions=permissions_for_role(UserRole.OWNER), kind="user",
        user_id=owner_id, role=UserRole.OWNER, actor_id=owner_id,
    )
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get(f"/api/v1/cleaning/{task_id}")
    finally:
        app.dependency_overrides.pop(get_session, None)
        app.dependency_overrides.pop(get_principal, None)
        await engine.dispose()

    assert response.status_code == 200, response.text
    titles = {row["checklist_item_id"]: row["title"] for row in response.json()["report"]["checklist"]}
    assert titles == {str(beds): "Застелить кровати", str(floor): "Помыть пол", str(secret): None}
