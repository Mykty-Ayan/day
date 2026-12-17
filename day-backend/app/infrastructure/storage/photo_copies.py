"""Smaller copies of a public photo, stored beside the original for guest pages.

An owner's original weighs 0.5–5 MB; a catalogue card needs some 60 KB. The original stays
as uploaded, and each copy is a WebP named after it: `<key>.w720.webp`. A page that finds
no copy shows the original, so a copy that could not be made is logged and skipped.
"""

from __future__ import annotations

import io

from PIL import Image, ImageOps

#: Card and strip width, and the width a laptop's full-screen viewer looks sharp at.
PHOTO_WIDTHS = (720, 1200)
#: A minibar product shows only as a small tile.
PRODUCT_WIDTHS = (720,)
#: About 60 megapixels, past any phone's camera. A small file may declare a far bigger
#: image; it is refused before its pixels are decoded.
MAX_PIXELS = 60_000_000
#: Keys and copies are never rewritten, so a browser may keep them for a year.
CACHE_CONTROL = "public, max-age=31536000, immutable"


class TooManyPixelsError(Exception):
    pass


def copy_key(key: str, width: int) -> str:
    return f"{key}.w{width}.webp"


def make_copies(data: bytes, widths: tuple[int, ...]) -> dict[int, bytes]:
    """WebP copies no wider than each width, upright, with no metadata (a phone's photo
    carries the GPS point of the flat). An image narrower than a width is not enlarged:
    its copy keeps its own size, so every copy exists and the page needs no guess."""
    with Image.open(io.BytesIO(data)) as img:
        if img.width * img.height > MAX_PIXELS:
            raise TooManyPixelsError(f"{img.width}x{img.height}")
        # A JPEG decodes at a fraction of its size when that is still at least the widest copy;
        # a square box keeps that true whichever way the photo is turned.
        img.draft("RGB", (max(widths), max(widths)))
        upright = ImageOps.exif_transpose(img)
        has_alpha = upright.mode in ("RGBA", "LA", "PA") or "transparency" in upright.info
        upright = upright.convert("RGBA" if has_alpha else "RGB")
        icc = img.info.get("icc_profile")
        # Nothing of the original's metadata may ride along, whatever a later Pillow saves by default.
        upright.info.clear()
        copies = {}
        # Widest first, shrinking the one image in place: no second full-size bitmap is held.
        for width in sorted(widths, reverse=True):
            upright.thumbnail((width, upright.height), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            # Only the colour profile is kept, for the colours to look right.
            upright.save(out, "WEBP", quality=80, method=4, **({"icc_profile": icc} if icc else {}))
            copies[width] = out.getvalue()
        return copies


#: Telegram takes a photo at most 10 MB, width and height together at most 10000, and a side ratio of
#: at most 20. The longer side stays well inside the sum.
ANNOUNCEMENT_MAX_SIDE = 2560
ANNOUNCEMENT_MAX_RATIO = 20
ANNOUNCEMENT_MAX_BYTES = 10 * 1024 * 1024


class BadProportionsError(Exception):
    pass


def announcement_jpeg(data: bytes) -> bytes:
    """The photo of an announcement: upright, a JPEG, the longer side at most 2560 px, and nothing of the
    original's metadata (a phone's photo carries the GPS point of the shot). Raises TooManyPixelsError,
    BadProportionsError, or Pillow's own error for bytes that are not an image."""
    with Image.open(io.BytesIO(data)) as img:
        if img.width * img.height > MAX_PIXELS:
            raise TooManyPixelsError(f"{img.width}x{img.height}")
        img.draft("RGB", (ANNOUNCEMENT_MAX_SIDE, ANNOUNCEMENT_MAX_SIDE))
        upright = ImageOps.exif_transpose(img)
        if "transparency" in upright.info or upright.mode in ("RGBA", "LA", "PA", "P"):
            # JPEG has no transparency: lay the picture on white, as a chat does.
            rgba = upright.convert("RGBA")
            flat = Image.new("RGB", rgba.size, (255, 255, 255))
            flat.paste(rgba, mask=rgba.getchannel("A"))
            upright = flat
        else:
            upright = upright.convert("RGB")
        long_side, short_side = max(upright.size), min(upright.size)
        if long_side > short_side * ANNOUNCEMENT_MAX_RATIO:
            raise BadProportionsError(f"{upright.width}x{upright.height}")
        upright.thumbnail((ANNOUNCEMENT_MAX_SIDE, ANNOUNCEMENT_MAX_SIDE), Image.Resampling.LANCZOS)
        upright.info.clear()
        for quality in (85, 70, 55):
            out = io.BytesIO()
            # No exif, no profile, nothing else is passed: only the pixels are written.
            upright.save(out, "JPEG", quality=quality, optimize=True)
            if out.tell() <= ANNOUNCEMENT_MAX_BYTES:
                break
        return out.getvalue()
