"""A company's public site: its address in a link, how it looks, how a guest reaches it.

The owner edits it in the web, no release needed: the pages read it on each visit.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime

# Lower-case letters, digits and inner hyphens: "munar", "auezov-city-apart".
SLUG = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$")
# A company's site lives at /<slug>, beside Day's own pages: it may take none of their names.
# The first block is every first word of a path the web app serves (day-frontend/src/routes);
# a new section there needs its word here, or a company with that address loses its site.
# The catalogue's own page of each city lives at /<slug> too (day-frontend/src/lib/cities.ts, the owner's
# choice of 10 Dec 2026): its word is no company's. The name is the one a flat's address bears.
CITY_PAGES = {
    "almaty": "Алматы",
    "astana": "Астана",
    "shymkent": "Шымкент",
    "karaganda": "Караганда",
    "aktobe": "Актобе",
    "atyrau": "Атырау",
    "aktau": "Актау",
    "pavlodar": "Павлодар",
    "taraz": "Тараз",
    "oskemen": "Усть-Каменогорск",
    "semey": "Семей",
    "kostanay": "Костанай",
    "oral": "Уральск",
    "kyzylorda": "Кызылорда",
    "petropavl": "Петропавловск",
    "turkistan": "Туркестан",
    "kokshetau": "Кокшетау",
}
# The city after «в», for a Russian heading: inRu of day-frontend/src/lib/cities.ts.
CITY_IN = {
    "almaty": "в Алматы",
    "astana": "в Астане",
    "shymkent": "в Шымкенте",
    "karaganda": "в Караганде",
    "aktobe": "в Актобе",
    "atyrau": "в Атырау",
    "aktau": "в Актау",
    "pavlodar": "в Павлодаре",
    "taraz": "в Таразе",
    "oskemen": "в Усть-Каменогорске",
    "semey": "в Семее",
    "kostanay": "в Костанае",
    "oral": "в Уральске",
    "kyzylorda": "в Кызылорде",
    "petropavl": "в Петропавловске",
    "turkistan": "в Туркестане",
    "kokshetau": "в Кокшетау",
}
# The city in Kazakh: kk of day-frontend/src/lib/cities.ts. In English it is its address: Almaty.
CITY_KK = {
    "almaty": "Алматы",
    "astana": "Астана",
    "shymkent": "Шымкент",
    "karaganda": "Қарағанды",
    "aktobe": "Ақтөбе",
    "atyrau": "Атырау",
    "aktau": "Ақтау",
    "pavlodar": "Павлодар",
    "taraz": "Тараз",
    "oskemen": "Өскемен",
    "semey": "Семей",
    "kostanay": "Қостанай",
    "oral": "Орал",
    "kyzylorda": "Қызылорда",
    "petropavl": "Петропавл",
    "turkistan": "Түркістан",
    "kokshetau": "Көкшетау",
}
RESERVED_SLUGS = frozenset({
    "agents", "ai-import", "analytics", "blacklist", "bookings", "catalog", "cleaner", "cleaning", "expenses",
    "forgot-password", "guide", "host", "inventory", "login", "promo-codes", "properties", "readiness", "register",
    "settings", "site", "tma", "assets",
    # Words a link might read as Day's own.
    "day", "admin", "api", "app", "public", "www",
}) | frozenset(CITY_PAGES)
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


@dataclass
class CompanySite:
    company_id: uuid.UUID
    slug: str
    title: str
    # The big line on top of the site («Flats by the night in Almaty»); the title then sits by the logo.
    tagline: str | None = None
    about: str | None = None
    logo_url: str | None = None
    cover_url: str | None = None
    # The site's accent: buttons and links. None is Day's own.
    accent_color: str | None = None
    # Digits of the number a guest writes to (wa.me/<digits>); and an Instagram handle.
    whatsapp: str | None = None
    instagram: str | None = None
    # The owner's yes to Day's common catalogue, where a guest sees flats of every company.
    # Off until said: a company's flats are for those who hold its links.
    in_catalog: bool = False
    # Day's answer to that yes, read only: «none», «pending», «approved» or «refused». It changes through
    # the repository's own methods and never with the owner's fields; the catalogue shows only «approved».
    catalog_review: str = "none"
    catalog_review_note: str | None = None
    catalog_review_at: datetime | None = None
    updated_at: datetime | None = None
