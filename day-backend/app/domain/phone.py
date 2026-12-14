"""How Day stores a phone number: E.164, "+" and 10 to 15 digits, no spaces.

People write a number many ways ("8 747 245 52 15", "7747…", "+7 (747) 245-52-15",
"+998 90 123 45 67"); screens space it for reading (formatPhone in the frontend,
display_phone for messages), the database keeps one form. Migration 071 brought
the numbers saved before to it.
"""

from __future__ import annotations

import re


def phone_e164(raw: str | None) -> str | None:
    """"+77472455215" for any way a number is written; the text as it came when
    it is no number (too short, letters only), and None for nothing.

    A number written with "+" keeps its own country code. Without one, a leading
    8 and eleven digits is Kazakhstan's way to write +7, and ten digits from 7 are
    a Kazakh number without its code. Any other digits carry their code ("998…").
    Twin of phoneDigits in the frontend. The digits phone_key matches guests on
    stay the same, so a guest is found by the number before and after.
    """
    text = (raw or "").strip()
    if not text:
        return None
    digits = re.sub(r"\D", "", text)
    if not text.startswith("+"):
        if len(digits) == 11 and digits.startswith("8"):
            digits = "7" + digits[1:]
        elif len(digits) == 10 and digits.startswith("7"):
            digits = "7" + digits
    return f"+{digits}" if 10 <= len(digits) <= 15 else text


def phone_digits(raw: str | None) -> str | None:
    """The digits of the E.164 number without "+" ("77472455215", "998901234567"):
    a WhatsApp id, the key the CRM matches a guest on. None when it is no number."""
    number = phone_e164(raw)
    return number[1:] if number and number.startswith("+") else None
