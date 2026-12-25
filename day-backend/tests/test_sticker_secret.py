"""The secret in the link on a flat's sticker: who reads it, who changes it, what a change does."""

import uuid

import pytest

from app.application.property.sticker_secret import ChangeStickerSecretService
from app.domain.auth.permissions import Permission
from app.domain.property.entities import new_sticker_secret
from tests.test_property_facts import flat  # noqa: F401  (a fixture)
from tests.test_property_services import (
    COMPANY_ID,
    OTHER_COMPANY_ID,
    USER_ID,
    FakePropertyAuditLogRepository,
    FakePropertyRepository,
    _make_property,
)


def test_a_secret_is_never_read_as_a_number():
    # The frontend's router turns digits in an address into a number and loses the last ones.
    assert all(new_sticker_secret().startswith("s") for _ in range(50))
    assert len({new_sticker_secret() for _ in range(50)}) == 50


async def _flat_with_a_sticker():
    repo, audit = FakePropertyRepository(), FakePropertyAuditLogRepository()
    prop = _make_property()
    prop.sticker_secret = "sold"
    return repo, audit, await repo.save(prop)


async def test_a_new_secret_takes_the_place_of_the_old_and_the_history_does_not_tell_it():
    repo, audit, prop = await _flat_with_a_sticker()
    secret = await ChangeStickerSecretService(repo, audit).execute(prop.id, COMPANY_ID, changed_by=USER_ID)
    assert (await repo.get_by_id(prop.id)).sticker_secret == secret != "sold"
    (log,) = await audit.list_by_property(prop.id)
    assert (log.field_name, log.old_value, log.new_value, log.changed_by) == ("sticker_secret", "***", "***", USER_ID)


async def test_another_company_changes_nothing():
    repo, audit, prop = await _flat_with_a_sticker()
    for property_id, company_id in ((prop.id, OTHER_COMPANY_ID), (uuid.uuid4(), COMPANY_ID)):
        with pytest.raises(ValueError):
            await ChangeStickerSecretService(repo, audit).execute(property_id, company_id)
    assert prop.sticker_secret == "sold" and await audit.list_by_property(prop.id) == []


@pytest.mark.integration
async def test_the_secret_goes_only_to_those_who_hand_codes_to_guests(flat):  # noqa: F811  (the imported fixture)
    client, prop, use = flat
    path = f"/api/v1/properties/{prop}/sticker-secret"

    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE)
    assert (await client.get(path)).status_code == 403
    assert (await client.post(path)).status_code == 403
    use(Permission.PROPERTIES_READ, Permission.PROPERTY_SECRETS_READ)
    first = (await client.get(path)).json()["secret"]
    assert first.startswith("s") and len(first) == 17
    # Reading is not changing.
    assert (await client.post(path)).status_code == 403

    use(Permission.PROPERTIES_READ, Permission.PROPERTIES_WRITE, Permission.PROPERTY_SECRETS_READ)
    second = (await client.post(path)).json()["secret"]
    assert second != first
    # Saving the flat's card later does not bring the old one back, and its answer does not tell the secret.
    card = await client.patch(f"/api/v1/properties/{prop}", json={"name": "Новое название"})
    assert card.status_code == 200 and second not in card.text
    assert (await client.get(path)).json() == {"secret": second}
    assert (await client.get(f"/api/v1/properties/{uuid.uuid4()}/sticker-secret")).status_code == 404
