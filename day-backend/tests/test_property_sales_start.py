"""The day a flat went on sale: the owner writes it, the reports count from it."""

import pytest

from app.domain.auth.permissions import Permission
from tests.test_property_facts import flat  # noqa: F401  (a fixture)


@pytest.mark.integration
async def test_the_owner_writes_the_sales_start_and_clears_it(flat):  # noqa: F811
    client, prop, use = flat
    path = f"/api/v1/properties/{prop}"
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)

    saved = await client.patch(path, json={"sales_start_date": "2026-10-06"})

    assert saved.status_code == 200, saved.text
    assert (await client.get(path)).json()["sales_start_date"] == "2026-10-06"
    history = (await client.get(f"{path}/audit-log")).json()
    assert any(entry.get("field_name") == "sales_start_date" for entry in history), history

    cleared = await client.patch(path, json={"sales_start_date": None})
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["sales_start_date"] is None
