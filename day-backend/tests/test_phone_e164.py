"""A phone number is stored in one form, E.164, however it was written."""

import pytest

from app.domain.phone import phone_digits, phone_e164
from app.infrastructure.repositories.booking import phone_key
from tests.test_property_facts import flat  # noqa: F401  (a fixture)


@pytest.mark.parametrize(
    "raw",
    ["87472455215", "8 747 245 52 15", "+7 (747) 245-52-15", "+77472455215", "77472455215", "7472455215"],
)
def test_a_kazakh_number_lands_on_one_form(raw):
    assert phone_e164(raw) == "+77472455215"


@pytest.mark.parametrize(
    ("raw", "stored"),
    [("+998 90 123 45 67", "+998901234567"), ("998901234567", "+998901234567"), ("+1 415 555 0100", "+14155550100")],
)
def test_a_foreign_number_keeps_its_country_code(raw, stored):
    assert phone_e164(raw) == stored


def test_what_is_no_number_stays_as_it_came_and_nothing_is_none():
    assert phone_e164(" вф ") == "вф"
    assert phone_e164("12345") == "12345"
    assert phone_e164("") is None and phone_e164(None) is None and phone_e164("   ") is None


@pytest.mark.parametrize("raw", ["87472455215", "7472455215", "9161234567", "+3541234567", "+998901234567", "вф"])
def test_a_guest_is_matched_on_the_same_digits_before_and_after(raw):
    # Migration 071 rewrote saved numbers: phone_key must find every guest as before.
    assert phone_key(phone_e164(raw)) == phone_key(raw)


@pytest.mark.integration
async def test_whatever_way_a_number_comes_it_is_stored_as_e164(flat):  # noqa: F811
    from app.domain.auth.permissions import Permission

    client, prop, use = flat
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE)
    made = await client.post(
        "/api/v1/bookings",
        json={"property_id": str(prop), "guest_name": "Ерлан", "guest_phone": "8 747 245 52 15",
              "check_in": "2027-04-01T14:00:00", "check_out": "2027-04-02T12:00:00"},
    )
    assert made.status_code == 201, made.text
    guest = made.json()["guest_id"]
    assert (await client.get(f"/api/v1/guests/{guest}")).json()["phone"] == "+77472455215"

    changed = await client.patch(f"/api/v1/guests/{guest}", json={"phone": "+998 90 123 45 67"})
    assert changed.status_code == 200, changed.text
    assert changed.json()["phone"] == "+998901234567"


@pytest.mark.parametrize(
    ("raw", "digits"),
    [
        ("8 747 245 52 15", "77472455215"),
        ("+998 90 123 45 67", "998901234567"),
        # Vietnam: eleven digits from 8 keep their code when written with "+".
        ("+84 91 234 5678", "84912345678"),
        ("не помню", None),
        ("", None),
        (None, None),
    ],
)
def test_the_crm_key_is_the_digits_of_the_e164_number(raw, digits):
    assert phone_digits(raw) == digits
