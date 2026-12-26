"""A guest's own page for their booking, by a link with no sign-in (/g/<code>).

The code names one booking. How to get in (instructions, Wi-Fi, guest facts)
leaves the server only for a confirmed or checked-in stay paid in full, from N
hours before check-in (the company's setting) until check-out. A closed booking
shows only that it is closed, and whom to write to.
"""

import asyncio
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.application.booking.guest_panel import GuestPanelService
from app.domain.booking.entities import Booking, BookingDeposit, Guest, new_guest_code
from app.domain.booking.value_objects import BookingStatus, DepositStatus
from app.domain.property.entities import PropertyFact, PropertyPhoto
from app.domain.property.value_objects import FactAudience, GuestMediaSection, MediaKind
from app.domain.site.entities import CompanySite
from app.presentation.schemas.guest_panel import GuestPanelResponse
from tests.test_property_facts import flat  # noqa: F401  (a fixture)
from tests.test_property_services import COMPANY_ID, _make_property

CODE = "abcdefghjkmnpqrs"


class _Repo:
    def __init__(self, *rows):
        self.rows = {r.id: r for r in rows}

    async def get_by_id(self, row_id):
        return self.rows.get(row_id)

    async def get_by_guest_code(self, code):
        return next((b for b in self.rows.values() if b.guest_code == code), None)

    async def get_for_update(self, row_id):
        return self.rows.get(row_id)

    async def get_by_property_and_dates(self, property_id, check_in, check_out, *, exclude_id=None, **_):
        return [
            b for b in self.rows.values()
            if getattr(b, "property_id", None) == property_id and b.id != exclude_id
            # As SQL compares a stay's times with a day: from its midnight.
            and b.check_in < datetime.combine(check_out, datetime.min.time())
            and b.check_out > datetime.combine(check_in, datetime.min.time())
        ]

    async def list_blocks(self, property_id, date_from, date_to):
        return []


class _Deposits:
    def __init__(self, *deposits):
        self.deposits = list(deposits)

    async def get_by_booking(self, booking_id):
        return [d for d in self.deposits if d.booking_id == booking_id]


class _Paid:
    def __init__(self, amount):
        self.amount = amount

    async def sum_paid_by_bookings(self, ids):
        return {i: self.amount for i in ids} if self.amount else {}


class _Facts:
    def __init__(self, *facts):
        self.facts = list(facts)

    async def list_by_property(self, property_id):
        return [f for f in self.facts if f.property_id == property_id]


class _Photos:
    def __init__(self, *photos):
        self.photos = list(photos)

    async def list_by_property(self, property_id):
        return [p for p in self.photos if p.property_id == property_id]


class _Site:
    async def get(self, company_id):
        return CompanySite(company_id=company_id, slug="munar", title="Munar", whatsapp="77001234567")


class _Settings:
    async def get_by_company(self, company_id):
        return SimpleNamespace(time_zone="Asia/Almaty", secrets_lead_hours_daily=24, secrets_lead_hours_hourly=1)


def _setup(
    status=BookingStatus.CONFIRMED, paid=Decimal("40000"), total=Decimal("40000"), photos=None, others=(), deposits=(),
    **stay,
):
    flat_ = _make_property(
        name="Т13 у Байтерека", check_in_instructions="Подъезд 2, сейф у двери", wifi_name="T13",
        wifi_password="secret-wifi", house_rules="Не курить", address_full="Астана, Кабанбай батыра 11",
    )
    guest = Guest(company_id=COMPANY_ID, name="Жалгас", phone="+77079011161")
    booking = Booking(
        company_id=COMPANY_ID, property_id=flat_.id, guest_id=guest.id, status=status, total_price=total,
        check_in=datetime(2026, 10, 25, 14), check_out=datetime(2026, 10, 27, 12), guest_code=CODE,
    )
    for name, value in stay.items():
        setattr(booking, name, value)
    facts = _Facts(
        PropertyFact(company_id=COMPANY_ID, property_id=flat_.id, text="Код сейфа 4512", audience=FactAudience.GUEST),
        PropertyFact(company_id=COMPANY_ID, property_id=flat_.id, text="Рядом парк", audience=FactAudience.PUBLIC),
    )
    pictures = _Photos(*(photos(flat_.id) if photos else ()))
    later = [o(booking) for o in others]
    return GuestPanelService(
        _Repo(booking, *later), _Paid(paid), _Repo(guest), _Repo(flat_), facts, _Site(), _Settings(), photos=pictures,
        deposits=_Deposits(*(d(booking) for d in deposits)),
    )


# 25 Oct, 20:00 in Almaty is still the 25th there, 15:00 in UTC.
NOW = datetime(2026, 10, 25, 15, tzinfo=timezone.utc)


async def test_a_paid_confirmed_stay_shows_how_to_get_in():
    panel = await _setup().execute(CODE, NOW)
    assert panel.access is not None
    assert (panel.access.instructions, panel.access.wifi_password) == ("Подъезд 2, сейф у двери", "secret-wifi")
    # Only the guest facts: a public one is for the listing.
    assert panel.access.facts == ["Код сейфа 4512"]
    assert (panel.remaining, panel.today.isoformat()) == (Decimal("0"), "2026-10-25")


async def test_the_page_opens_on_the_flat_s_cover_never_on_a_check_in_photo():
    def photos(flat_id):
        return [
            PropertyPhoto(property_id=flat_id, url="https://s3/lock.jpg", audience=FactAudience.GUEST, is_cover=True),
            PropertyPhoto(property_id=flat_id, url="https://s3/kitchen.jpg", sort_order=1),
            PropertyPhoto(property_id=flat_id, url="https://s3/living.jpg", sort_order=2, is_cover=True),
        ]

    panel = await _setup(photos=photos).execute(CODE, NOW)
    assert panel.photo_url == "https://s3/living.jpg"
    assert GuestPanelResponse.from_panel(panel).flat.photo_url == "https://s3/living.jpg"
    # No public photo: no picture, and the page falls back to a plain header.
    assert (await _setup().execute(CODE, NOW)).photo_url is None


async def test_the_path_shows_the_check_in_photos_in_order_with_their_words():
    def photos(flat_id):
        return [
            PropertyPhoto(property_id=flat_id, url="https://s3/door.jpg", audience=FactAudience.GUEST, sort_order=3,
                          caption="Дверь и замок"),
            PropertyPhoto(property_id=flat_id, url="https://s3/yard.jpg", audience=FactAudience.GUEST, sort_order=1,
                          caption="Калитка во двор"),
            PropertyPhoto(property_id=flat_id, url="https://s3/kitchen.jpg", sort_order=0, caption="Кухня"),
        ]

    panel = await _setup(photos=photos).execute(CODE, NOW)
    page = GuestPanelResponse.from_panel(panel)
    # The path to the door: the check-in photos only, by the owner's order.
    assert [(p.url, p.caption) for p in page.path] == [
        ("https://s3/yard.jpg", "Калитка во двор"),
        ("https://s3/door.jpg", "Дверь и замок"),
    ]
    # The bucket keeps check-in photos private: the page hands out links that expire.
    signed = GuestPanelResponse.from_panel(panel, sign=lambda url: f"{url}?expires=1")
    assert [p.url for p in signed.path] == ["https://s3/yard.jpg?expires=1", "https://s3/door.jpg?expires=1"]


async def test_the_path_opens_with_the_hours_not_the_payment_and_brings_nothing_else():
    def photos(flat_id):
        def guest(section):
            return PropertyPhoto(property_id=flat_id, url=f"https://s3/{section.value}.mp4", kind=MediaKind.VIDEO,
                                 audience=FactAudience.GUEST, section=section)

        return [guest(section) for section in GuestMediaSection]

    # The nights are paid at the door: the guest still has to find it.
    for paid in ("0", "10000", "39999.99"):
        page = GuestPanelResponse.from_panel(
            await _setup(paid=Decimal(paid), door_code="9087#", photos=photos).execute(CODE, NOW)
        )
        assert [p.url for p in page.path] == ["https://s3/path.mp4"], paid
        dumped = page.model_dump_json()
        assert page.access is None and "door.mp4" not in dumped and "howto.mp4" not in dumped, paid
        assert "9087" not in dumped and "secret-wifi" not in dumped and "сейф" not in dumped, paid
    closed = {
        "pending": _setup(status=BookingStatus.PENDING, photos=photos),
        "pending with a deposit": _setup(status=BookingStatus.PENDING, paid=Decimal("10000"), photos=photos),
        "too early": _setup(
            check_in=datetime(2026, 10, 26, 21), check_out=datetime(2026, 10, 28, 12), photos=photos
        ),
        "after check-out": _setup(
            check_in=datetime(2026, 10, 24, 14), check_out=datetime(2026, 10, 25, 19), photos=photos
        ),
        "cancelled": _setup(status=BookingStatus.CANCELLED, photos=photos),
        "left": _setup(status=BookingStatus.CHECKED_OUT, photos=photos),
    }
    for name, svc in closed.items():
        page = GuestPanelResponse.from_panel(await svc.execute(CODE, NOW))
        assert page.path == [] and ".mp4" not in page.model_dump_json(), name


async def test_the_lock_video_and_how_to_use_stand_in_their_own_places_once_paid():
    def photos(flat_id):
        def guest(url, section, sort_order, kind=MediaKind.VIDEO, caption=None):
            return PropertyPhoto(property_id=flat_id, url=url, audience=FactAudience.GUEST, sort_order=sort_order,
                                 kind=kind, section=section, caption=caption)

        return [
            guest("https://s3/stove.mp4", GuestMediaSection.HOWTO, 4, caption="Плита\nиндукционная"),
            guest("https://s3/lock.mp4", GuestMediaSection.DOOR, 2),
            guest("https://s3/yard.jpg", GuestMediaSection.PATH, 1, kind=MediaKind.PHOTO),
            guest("https://s3/ac.mp4", GuestMediaSection.HOWTO, 3, caption="Кондиционер\nпульт в тумбочке"),
        ]

    page = GuestPanelResponse.from_panel(await _setup(photos=photos).execute(CODE, NOW), sign=lambda u: f"{u}?s=1")
    assert [(p.url, p.kind) for p in page.access.door] == [("https://s3/lock.mp4?s=1", MediaKind.VIDEO)]
    assert [(p.url, p.kind) for p in page.path] == [("https://s3/yard.jpg?s=1", MediaKind.PHOTO)]
    assert [p.caption for p in page.access.howto] == ["Кондиционер\nпульт в тумбочке", "Плита\nиндукционная"]
    # Unpaid, the videos wait with the code.
    unpaid = GuestPanelResponse.from_panel(await _setup(paid=Decimal("0"), photos=photos).execute(CODE, NOW))
    assert ".mp4" not in unpaid.model_dump_json()


async def test_the_flat_number_and_entrance_come_with_the_way_in_the_complex_and_floor_before():
    svc = _setup(paid=Decimal("0"))
    flat_ = next(iter(svc._properties.rows.values()))
    flat_.complex_name, flat_.floor = "Auezov City", 10
    flat_.entrance, flat_.block, flat_.apartment_number = "2", "Б", "54"
    page = GuestPanelResponse.from_panel(await svc.execute(CODE, NOW))
    assert (page.flat.complex_name, page.flat.floor) == ("Auezov City", 10)
    assert page.access is None and '"54"' not in page.model_dump_json()
    # What is near the flat is no secret: the guest reads it before paying too.
    flat_.nearby = [{"name": "Аптека у калитки", "minutes": 1, "by": "walk"}]
    near = GuestPanelResponse.from_panel(await svc.execute(CODE, NOW))
    assert [(p.name, p.minutes, p.by) for p in near.flat.nearby] == [("Аптека у калитки", 1, "walk")]
    svc._payments.amount = Decimal("40000")
    paid = GuestPanelResponse.from_panel(await svc.execute(CODE, NOW))
    assert (paid.access.entrance, paid.access.block, paid.access.apartment_number) == ("2", "Б", "54")


async def test_the_page_says_until_when_the_flat_is_free_after_the_stay():
    def next_guest(b):
        return Booking(
            company_id=COMPANY_ID, property_id=b.property_id, guest_id=uuid.uuid4(), status=BookingStatus.CONFIRMED,
            check_in=datetime(2026, 10, 30, 14), check_out=datetime(2026, 11, 1, 12),
        )

    page = GuestPanelResponse.from_panel(await _setup(others=[next_guest]).execute(CODE, NOW))
    # The next guest arrives on the 30th: the stay may run until then.
    assert page.booking.free_until.isoformat() == "2026-10-30"
    # Nobody after: no date to tell, and the page says nothing it cannot.
    assert GuestPanelResponse.from_panel(await _setup().execute(CODE, NOW)).booking.free_until is None


async def test_an_unpaid_hold_says_until_when_on_the_flats_own_clock():
    # Kept in UTC, told as the flat's clock shows it: 15:30 UTC is 20:30 in Almaty.
    held = {"status": BookingStatus.PENDING, "paid": Decimal("0"), "expires_at": datetime(2026, 10, 25, 15, 30)}
    page = GuestPanelResponse.from_panel(await _setup(**held).execute(CODE, NOW))
    assert page.booking.hold_until == datetime(2026, 10, 25, 20, 30)
    # A hold with no end, and a confirmed stay, have none to tell.
    for other in ({**held, "expires_at": None}, {}):
        page = GuestPanelResponse.from_panel(await _setup(**other).execute(CODE, NOW))
        assert page.booking.hold_until is None


async def test_a_late_check_out_is_offered_while_nobody_comes_that_day():
    def arriving(day):
        def stay(b):
            return Booking(
                company_id=COMPANY_ID, property_id=b.property_id, guest_id=uuid.uuid4(),
                status=BookingStatus.CONFIRMED,
                check_in=datetime(2026, 10, day, 14), check_out=datetime(2026, 10, 30, 12),
            )

        return stay

    def selling(svc, hour=15, price=Decimal("5000")):
        flat_ = next(iter(svc._properties.rows.values()))
        flat_.late_check_out_hour, flat_.late_check_out_price = hour, price
        return svc

    # Check-out on the 27th; the next guest on the 28th: the 27th afternoon is free to sell.
    page = GuestPanelResponse.from_panel(await selling(_setup(others=[arriving(28)])).execute(CODE, NOW))
    assert (page.late_check_out.until_hour, page.late_check_out.price) == (15, 5000.0)
    # The next guest arrives on the day of check-out: the button only asks, as before.
    taken = GuestPanelResponse.from_panel(await selling(_setup(others=[arriving(27)])).execute(CODE, NOW))
    assert taken.late_check_out is None
    # A later hour for free: no price to tell.
    free = GuestPanelResponse.from_panel(await selling(_setup(), price=None).execute(CODE, NOW))
    assert (free.late_check_out.until_hour, free.late_check_out.price) == (15, None)
    # This stay already ends at 12:00: a late check-out until noon sells nothing.
    assert GuestPanelResponse.from_panel(await selling(_setup(), hour=12).execute(CODE, NOW)).late_check_out is None
    # The flat sells none: nothing offered.
    assert GuestPanelResponse.from_panel(await _setup().execute(CODE, NOW)).late_check_out is None


async def test_an_earlier_stay_the_same_day_does_not_cut_the_extension_short():
    def morning(b):
        # By the hour on the same day, before this stay: it ends before this one does.
        return Booking(
            company_id=COMPANY_ID, property_id=b.property_id, guest_id=uuid.uuid4(), status=BookingStatus.CONFIRMED,
            check_in=datetime(2026, 10, 27, 8), check_out=datetime(2026, 10, 27, 10),
        )

    def next_week(b):
        return Booking(
            company_id=COMPANY_ID, property_id=b.property_id, guest_id=uuid.uuid4(), status=BookingStatus.CONFIRMED,
            check_in=datetime(2026, 11, 3, 14), check_out=datetime(2026, 11, 5, 12),
        )

    page = GuestPanelResponse.from_panel(await _setup(others=[morning, next_week]).execute(CODE, NOW))
    assert page.booking.free_until.isoformat() == "2026-11-03"


async def test_after_check_out_the_deposit_and_the_flat_s_page_stay():
    def deposit(b):
        return BookingDeposit(booking_id=b.id, amount=Decimal("10000"), status=DepositStatus.RETURNED)

    svc = _setup(status=BookingStatus.CHECKED_OUT, deposits=[deposit])
    flat_ = next(iter(svc._properties.rows.values()))
    flat_.public_code = "vk7nys9"
    page = GuestPanelResponse.from_panel(await svc.execute(CODE, NOW))
    assert page.closed and (page.deposit.status, page.flat.code) == ("returned", "vk7nys9")
    # Still nothing of the stay's address or way in.
    assert page.flat.address is None and page.access is None


async def test_the_deposit_shows_its_amount_and_state_never_the_owner_s_reason():
    def deposit(b):
        return BookingDeposit(booking_id=b.id, amount=Decimal("10000"), status=DepositStatus.PARTIALLY_HELD,
                              held_amount=Decimal("3000"), reason="Разбита ваза, хозяин злой")

    page = GuestPanelResponse.from_panel(await _setup(deposits=[deposit]).execute(CODE, NOW))
    assert (page.deposit.amount, page.deposit.status, page.deposit.held) == (10000, "partially_held", 3000)
    assert "ваза" not in page.model_dump_json()


async def test_the_guest_reads_what_was_kept_line_by_line_with_photos_and_never_the_note():
    def deposit(b):
        return BookingDeposit(
            booking_id=b.id, amount=Decimal("10000"), status=DepositStatus.PARTIALLY_HELD, held_amount=Decimal("4500"),
            reason="Гость грубил", deductions=[
                {"amount": "3000.00", "reason": "Разбит бокал", "photos": ["https://s3/deposits/b/glass.jpg"]},
                {"amount": "1500.00", "reason": "Пятно на диване", "photos": []},
            ],
        )

    panel = await _setup(deposits=[deposit]).execute(CODE, NOW)
    page = GuestPanelResponse.from_panel(panel, sign=lambda url: f"{url}?expires=1")
    assert [(d.amount, d.reason, d.photos) for d in page.deposit.deductions] == [
        (3000.0, "Разбит бокал", ["https://s3/deposits/b/glass.jpg?expires=1"]),
        (1500.0, "Пятно на диване", []),
    ]
    assert "грубил" not in page.model_dump_json()
    assert GuestPanelResponse.from_panel(await _setup().execute(CODE, NOW)).deposit is None


async def test_the_page_links_to_the_flat_s_own_page():
    svc = _setup()
    flat_ = next(iter(svc._properties.rows.values()))
    flat_.public_code = "vk7nys9"
    assert GuestPanelResponse.from_panel(await svc.execute(CODE, NOW)).flat.code == "vk7nys9"


async def test_a_debt_or_a_pending_booking_keeps_the_door_code_back():
    for svc in (_setup(paid=Decimal("39999.99")), _setup(paid=Decimal("0")), _setup(status=BookingStatus.PENDING)):
        panel = await svc.execute(CODE, NOW)
        assert panel.access is None
        dumped = GuestPanelResponse.from_panel(panel).model_dump_json()
        assert "secret-wifi" not in dumped and "4512" not in dumped and "сейф" not in dumped
    assert (await _setup(paid=Decimal("10000")).execute(CODE, NOW)).remaining == Decimal("30000")


async def test_the_stay_s_door_code_comes_with_the_way_in_and_with_nothing_before_it():
    page = GuestPanelResponse.from_panel(await _setup(door_code="9087#").execute(CODE, NOW))
    assert page.access.door_code == "9087#"
    # No code set: the block shows none.
    assert GuestPanelResponse.from_panel(await _setup().execute(CODE, NOW)).access.door_code is None
    # Unpaid, pending, before the lead time, after check-out: nowhere on the page.
    closed = {
        "unpaid": _setup(paid=Decimal("39999.99"), door_code="9087#"),
        "nothing paid": _setup(paid=Decimal("0"), door_code="9087#"),
        "pending": _setup(status=BookingStatus.PENDING, door_code="9087#"),
        "too early": _setup(
            check_in=datetime(2026, 10, 26, 21), check_out=datetime(2026, 10, 28, 12), door_code="9087#"
        ),
        "after check-out": _setup(
            check_in=datetime(2026, 10, 24, 14), check_out=datetime(2026, 10, 25, 19), door_code="9087#"
        ),
        "cancelled": _setup(status=BookingStatus.CANCELLED, door_code="9087#"),
    }
    for name, svc in closed.items():
        dumped = GuestPanelResponse.from_panel(await svc.execute(CODE, NOW)).model_dump_json()
        assert "9087" not in dumped, name


async def test_the_way_in_opens_n_hours_before_check_in_and_closes_at_check_out():
    from app.domain.booking.value_objects import RentalMode

    # NOW is 25 Oct, 20:00 in Almaty.
    far = await _setup(check_in=datetime(2026, 10, 26, 21), check_out=datetime(2026, 10, 28, 12)).execute(CODE, NOW)
    assert (far.access, far.lead_hours) == (None, 24)
    near = await _setup(check_in=datetime(2026, 10, 26, 19), check_out=datetime(2026, 10, 28, 12)).execute(CODE, NOW)
    assert near.access is not None
    gone = await _setup(check_in=datetime(2026, 10, 24, 14), check_out=datetime(2026, 10, 25, 19)).execute(CODE, NOW)
    assert gone.access is None
    # By the hour: one hour before.
    hourly = dict(rental_mode=RentalMode.HOURLY, check_out=datetime(2026, 10, 25, 23))
    early = await _setup(check_in=datetime(2026, 10, 25, 21, 30), **hourly).execute(CODE, NOW)
    assert (early.access, early.lead_hours) == (None, 1)
    assert (await _setup(check_in=datetime(2026, 10, 25, 20, 45), **hourly).execute(CODE, NOW)).access is not None
    page = GuestPanelResponse.from_panel(early)
    assert page.lead_hours == 1 and page.access is None


async def test_a_closed_booking_keeps_back_the_address_the_rules_and_the_way_in():
    for status in (BookingStatus.CANCELLED, BookingStatus.CHECKED_OUT, BookingStatus.COMPLETED):
        page = GuestPanelResponse.from_panel(await _setup(status=status).execute(CODE, NOW))
        assert page.closed and page.access is None and page.company.whatsapp == "77001234567"
        # The site's address: the page to book the flat again is /<slug>/<the flat's code>.
        assert page.company.slug == "munar" and page.flat.code
        # What a message to the host names (documents for the books): the guest, the flat, the dates.
        assert (page.guest_name, page.flat.name, page.booking.status) == ("Жалгас", "Т13 у Байтерека", status.value)
        assert (page.flat.address, page.flat.house_rules) == (None, None)
        assert "Кабанбай" not in page.model_dump_json() and "secret-wifi" not in page.model_dump_json()


async def test_the_page_names_the_guest_but_never_a_phone():
    page = GuestPanelResponse.from_panel(await _setup().execute(CODE, NOW))
    assert page.guest_name == "Жалгас"
    assert "79011161" not in page.model_dump_json()


async def test_the_page_tells_the_company_s_clock_for_the_countdown():
    page = GuestPanelResponse.from_panel(await _setup().execute(CODE, NOW))
    # 15:00 UTC is 20:00 in Almaty: the clock check-in and check-out are read on.
    assert page.now.isoformat() == "2026-10-25T20:00:00"


async def test_a_wrong_code_finds_nothing():
    for code in ("nosuchcodeatall0", "short", CODE + "x"):
        with pytest.raises(ValueError):
            await _setup().execute(code, NOW)


def test_a_guest_code_is_sixteen_unmistakable_characters():
    codes = {new_guest_code() for _ in range(200)}
    assert len(codes) == 200
    assert all(len(c) == 16 and not set(c) & set("01ilo") for c in codes)


# ---------- HTTP ----------


@pytest.mark.integration
async def test_the_guest_reads_the_page_and_gets_the_code_after_paying(flat):  # noqa: F811  (the imported fixture)
    from app.domain.auth.permissions import Permission

    client, prop, use = flat
    use(Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE, Permission.PROPERTIES_READ,
        Permission.PROPERTIES_WRITE, Permission.PROPERTY_SECRETS_READ, Permission.PROPERTY_FACTS_WRITE)
    wifi = await client.patch(f"/api/v1/properties/{prop}", json={"wifi_name": "T13", "wifi_password": "secret-wifi"})
    assert wifi.status_code == 200, wifi.text
    fact = await client.post(f"/api/v1/properties/{prop}/facts", json={"text": "Код сейфа 4512", "audience": "guest"})
    assert fact.status_code == 201, fact.text
    from datetime import timedelta
    from zoneinfo import ZoneInfo

    # Arriving today: the way in opens 24 hours before check-in.
    today = datetime.now(ZoneInfo("Asia/Almaty")).date()
    stay = {"property_id": str(prop), "guest_name": "Жалгас", "guest_phone": "+77079011161",
            "check_in": f"{today}T14:00:00", "check_out": f"{today + timedelta(days=2)}T12:00:00",
            "rental_mode": "daily", "adults_count": 1, "total_price": 40000}
    made = await client.post("/api/v1/bookings", json=stay)
    assert made.status_code == 201, made.text
    booking = made.json()["id"]
    from app.infrastructure.models.booking import BookingModel

    code = await _guest_code(BookingModel, booking)
    assert len(code) == 16

    page = await client.get(f"/api/v1/public/guest/{code}")
    assert page.status_code == 200, page.text
    body = page.json()
    assert (body["closed"], body["guest_name"], body["access"]) == (False, "Жалгас", None)
    assert (body["booking"]["total"], body["booking"]["remaining"], body["flat"]["name"]) == (40000, 40000, "Т13")
    assert "secret-wifi" not in page.text and "+7707" not in page.text and "t13" not in page.text

    paid = await client.post(f"/api/v1/bookings/{booking}/payments", json={"amount": 40000})
    assert paid.status_code == 201, paid.text
    # The payment confirms the booking by itself; confirming again is not needed.
    assert (await client.get(f"/api/v1/bookings/{booking}")).json()["booking"]["status"] == "confirmed"
    body = (await client.get(f"/api/v1/public/guest/{code}")).json()
    assert body["access"]["wifi_password"] == "secret-wifi" and body["access"]["facts"] == ["Код сейфа 4512"]

    assert (await client.get("/api/v1/public/guest/nosuchcodeatall0")).status_code == 404


async def _guest_code(model, booking_id) -> str:
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.config import settings

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine)() as session:
            return await session.scalar(select(model.guest_code).where(model.id == uuid.UUID(booking_id)))
    finally:
        await engine.dispose()


@pytest.mark.integration
async def test_the_migration_gives_every_old_booking_its_own_code():
    import importlib.util
    from pathlib import Path

    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy.ext.asyncio import create_async_engine
    from sqlalchemy.pool import NullPool

    from app.config import settings

    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "055_guest_codes.py"
    spec = importlib.util.spec_from_file_location("migration_055", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    def _down_up(sync_conn):
        with Operations.context(MigrationContext.configure(sync_conn)):
            module.downgrade()
            module.upgrade()

    engine = create_async_engine(settings.DATABASE_URL, poolclass=NullPool)
    try:
        async with engine.connect() as conn:
            trans = await conn.begin()
            try:
                await conn.run_sync(_down_up)
                rows = (await conn.execute(sa.text("SELECT guest_code FROM bookings"))).scalars().all()
                assert rows and all(len(c) == 16 for c in rows) and len(set(rows)) == len(rows)
            finally:
                await trans.rollback()
    finally:
        await engine.dispose()


# ---------- «I have left» ----------


class _Tasks:
    def __init__(self, *tasks):
        self.tasks = list(tasks)

    async def list_by_property(self, property_id, *, offset=0, limit=50):
        return [t for t in self.tasks if t.property_id == property_id]

    async def create(self, task):
        self.tasks.append(task)
        return task


def _checkout(
    status=BookingStatus.CHECKED_IN,
    tasks=None,
    check_in=datetime(2026, 10, 25, 14),
    check_out=datetime(2026, 10, 27, 12),
):
    from app.application.booking.guest_checkout import GuestCheckoutService

    flat_ = _make_property(name="Т13")
    guest = Guest(company_id=COMPANY_ID, name="Жалгас")
    booking = Booking(company_id=COMPANY_ID, property_id=flat_.id, guest_id=guest.id, status=status,
                      check_in=check_in, check_out=check_out, guest_code=CODE)
    tasks = tasks if tasks is not None else _Tasks()
    return GuestCheckoutService(_Repo(booking), _Repo(guest), _Repo(flat_), tasks, _Settings()), tasks, flat_


async def test_leaving_makes_a_cleaning_task_once_and_keeps_the_status():
    svc, tasks, flat_ = _checkout()
    left = await svc.execute(CODE, NOW)
    assert (left.cleaning_created, left.flat_name, left.guest_name) == (True, "Т13", "Жалгас")
    [task] = tasks.tasks
    assert (task.property_id, task.booking_id, task.scheduled_date.isoformat()) == (flat_.id, left.booking.id,
                                                                                   "2026-10-25")
    assert left.booking.status == BookingStatus.CHECKED_IN
    # Pressed again: the open task is there already.
    assert (await svc.execute(CODE, NOW)).cleaning_created is False
    assert len(tasks.tasks) == 1


async def test_leaving_needs_a_stay_that_began():
    from app.application.booking.guest_checkout import NotStayingError

    for status, check_in in ((BookingStatus.PENDING, datetime(2026, 10, 25, 14)),
                             (BookingStatus.CANCELLED, datetime(2026, 10, 25, 14)),
                             (BookingStatus.CONFIRMED, datetime(2026, 10, 26, 14))):
        svc, tasks, _ = _checkout(status=status, check_in=check_in)
        with pytest.raises(NotStayingError):
            await svc.execute(CODE, NOW)
        assert tasks.tasks == []
    # A stay long over, never moved to checked out: the old link must not raise a false
    # "guest left" nor send a cleaner into the next guest's flat.
    svc, tasks, _ = _checkout(
        status=BookingStatus.CONFIRMED, check_in=datetime(2026, 10, 10, 14), check_out=datetime(2026, 10, 12, 12)
    )
    with pytest.raises(NotStayingError):
        await svc.execute(CODE, NOW)
    assert tasks.tasks == []
    svc, *_ = _checkout()
    with pytest.raises(LookupError):
        await svc.execute("nosuchcodeatall0", NOW)


def test_the_host_hears_the_guest_left_with_a_button_to_the_booking():
    from starlette.requests import Request

    from app.application.messaging.notifications import NotificationDispatcher, render
    from app.domain.messaging.entities import OutboundNotification
    from app.domain.messaging.value_objects import Channel, NotificationEvent
    from app.infrastructure.rate_limiter import _limit_for

    payload = {"property_name": "Т13", "guest_name": "Жалгас", "cleaning_created": True, "booking_id": "b1"}
    text = render(NotificationEvent.GUEST_CHECKED_OUT, payload)
    assert "Гость выехал" in text and "Т13" in text and "Жалгас" in text and "уборки" in text
    note = OutboundNotification(company_id=COMPANY_ID, channel=Channel.TELEGRAM, target="12345",
                                event=NotificationEvent.GUEST_CHECKED_OUT, payload=payload)
    [button] = NotificationDispatcher(None, {}, mini_app_url="https://day.test/tma")._buttons(note)
    assert button.url == "https://day.test/tma?booking=b1"
    path = f"/api/v1/public/guest/{CODE}/checked-out"
    post = Request({"type": "http", "method": "POST", "path": path, "headers": []})
    assert _limit_for(post) == ("guestbook", 5)


@pytest.mark.integration
async def test_the_owner_sets_the_hours_and_the_guest_marks_leaving(flat):  # noqa: F811  (the imported fixture)
    from app.domain.auth.permissions import Permission
    from app.infrastructure.models.booking import BookingModel

    client, prop, use = flat
    use(Permission.SETTINGS_READ, Permission.SETTINGS_WRITE, Permission.BOOKINGS_READ, Permission.BOOKINGS_WRITE,
        Permission.PROPERTIES_READ, Permission.CLEANING_READ)
    for wrong in (-1, 169):
        assert (await client.patch("/api/v1/settings", json={"secrets_lead_hours_daily": wrong})).status_code == 422
    hours = {"secrets_lead_hours_daily": 48, "secrets_lead_hours_hourly": 2}
    saved = await client.patch("/api/v1/settings", json=hours)
    assert saved.status_code == 200, saved.text
    assert (saved.json()["secrets_lead_hours_daily"], saved.json()["secrets_lead_hours_hourly"]) == (48, 2)

    from datetime import timedelta
    from zoneinfo import ZoneInfo

    today = datetime.now(ZoneInfo("Asia/Almaty")).date()
    stay = {"property_id": str(prop), "guest_name": "Жалгас", "guest_phone": "+77079011163",
            "check_in": f"{today}T14:00:00", "check_out": f"{today + timedelta(days=1)}T12:00:00",
            "rental_mode": "daily", "adults_count": 1}
    booking = (await client.post("/api/v1/bookings", json=stay)).json()["id"]
    code = await _guest_code(BookingModel, booking)
    assert (await client.get(f"/api/v1/public/guest/{code}")).json()["lead_hours"] == 48
    path = f"/api/v1/public/guest/{code}/checked-out"
    assert (await client.post(path)).status_code == 409  # still pending
    await client.post(f"/api/v1/bookings/{booking}/status", json={"status": "confirmed"})
    # Two taps at once (two tabs): one makes the cleaning, the other finds it.
    first, second = await asyncio.gather(client.post(path), client.post(path))
    assert sorted([first.json()["cleaning_created"], second.json()["cleaning_created"]]) == [False, True]
    assert (await client.post(path)).json() == {"cleaning_created": False}
    # The booking's history keeps it once, however often the guest taps.
    logs = (await client.get(f"/api/v1/bookings/{booking}")).json()["audit_logs"]
    assert [log["field_name"] for log in logs].count("guest_left") == 1
    tasks = (await client.get("/api/v1/cleaning", params={"property_id": str(prop)})).json()
    items = tasks["items"] if isinstance(tasks, dict) else tasks
    assert [t["booking_id"] for t in items] == [booking]
    assert (await client.get(f"/api/v1/bookings/{booking}")).json()["booking"]["status"] == "confirmed"


# ---------- the address before payment ----------
# The owner's decision of 27 Nov 2026: before anything is paid the guest sees the complex only;
# the address, the floor and the map open once the deposit is paid or the host confirms the stay.


async def test_an_unpaid_site_booking_shows_the_complex_not_the_address():
    service = _setup(status=BookingStatus.PENDING, paid=Decimal("0"))
    flat_ = next(iter(service._properties.rows.values()))
    flat_.complex_name, flat_.floor, flat_.map_url = "Auezov City", 10, "https://2gis.kz/astana/geo/1"
    flat_.latitude, flat_.longitude = 51.12, 71.43

    page = GuestPanelResponse.from_panel(await service.execute(CODE, NOW))

    assert page.address_open is False
    shown = page.flat
    assert shown.complex_name == "Auezov City"
    assert [shown.address, shown.floor, shown.latitude, shown.longitude, shown.map_url] == [None] * 5


async def test_a_paid_deposit_opens_the_address():
    service = _setup(status=BookingStatus.PENDING, paid=Decimal("10000"))

    page = GuestPanelResponse.from_panel(await service.execute(CODE, NOW))

    assert page.address_open is True
    assert page.flat.address == "Астана, Кабанбай батыра 11"


async def test_a_confirmed_stay_shows_the_address_even_paid_elsewhere():
    # A stay from a listing's calendar: confirmed, paid on the listing, nothing paid in Day.
    page = GuestPanelResponse.from_panel(await _setup(paid=Decimal("0")).execute(CODE, NOW))

    assert page.address_open is True
    assert page.flat.address == "Астана, Кабанбай батыра 11"


async def test_the_booking_page_says_where_to_leave_the_car():
    service = _setup()
    next(iter(service._properties.rows.values())).parking = "Бесплатно во дворе, въезд с Кабанбай батыра"

    page = GuestPanelResponse.from_panel(await service.execute(CODE, NOW))

    assert page.flat.parking == "Бесплатно во дворе, въезд с Кабанбай батыра"
