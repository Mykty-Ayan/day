"""The city a flat is in: the owner's word, one spelling, for the search across companies."""

import pytest

from app.domain.auth.permissions import Permission
from tests.test_property_facts import flat  # noqa: F401  (a fixture)


@pytest.mark.integration
async def test_the_owner_names_the_city_and_it_is_kept_in_one_spelling(flat):  # noqa: F811
    client, prop, use = flat
    path = f"/api/v1/properties/{prop}"
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)

    saved = await client.patch(path, json={"city": "  Алматы  "})

    assert saved.status_code == 200, saved.text
    assert (await client.get(path)).json()["city"] == "Алматы"
    history = (await client.get(f"{path}/audit-log")).json()
    assert any(entry.get("field_name") == "city" for entry in history), history


@pytest.mark.integration
async def test_a_city_has_a_limit_and_clears(flat):  # noqa: F811
    client, prop, use = flat
    path = f"/api/v1/properties/{prop}"
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)

    assert (await client.patch(path, json={"city": "x" * 101})).status_code == 422
    assert (await client.patch(path, json={"city": "Нур-Султан   Астана"})).status_code == 200
    assert (await client.get(path)).json()["city"] == "Нур-Султан Астана"
    # Spaces alone are no city.
    assert (await client.patch(path, json={"city": "   "})).status_code == 200
    assert (await client.get(path)).json()["city"] is None


@pytest.mark.integration
async def test_a_new_flat_takes_its_city_and_a_copy_keeps_it(flat):  # noqa: F811
    client, prop, use = flat
    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    await client.patch(f"/api/v1/properties/{prop}", json={"city": "Шымкент"})

    copy = await client.post(f"/api/v1/properties/{prop}/clone")

    assert copy.status_code == 201, copy.text
    assert copy.json()["city"] == "Шымкент"
