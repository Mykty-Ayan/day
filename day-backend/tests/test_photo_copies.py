"""A public photo is stored as uploaded, with smaller copies beside it for guest pages."""

import io
import struct
import uuid
import zlib

import pytest
from PIL import Image

from app.infrastructure.storage import photo_copies, s3


class _Bucket:
    def __init__(self):
        self.objects = {}

    def upload_fileobj(self, file_obj, bucket, key, ExtraArgs):
        self.objects[key] = {"Body": file_obj.read(), **ExtraArgs}

    def put_object(self, Bucket, Key, Body, **extra):
        self.objects[Key] = {"Body": Body, **extra}


@pytest.fixture
def bucket(monkeypatch):
    b = _Bucket()
    monkeypatch.setattr(s3, "_s3_client", lambda: b)
    monkeypatch.setattr(s3, "_ensure_bucket", lambda client: None)
    monkeypatch.setattr(s3, "apply_read_policy", lambda client: None)
    return b


def _jpeg(width, height, *, orientation=None, gps=False) -> bytes:
    img = Image.new("RGB", (width, height), (200, 30, 30))
    exif = Image.Exif()
    if orientation:
        exif[0x0112] = orientation
    if gps:
        exif.get_ifd(0x8825)[2] = (43.0, 15.0, 0.0)  # GPSLatitude
    out = io.BytesIO()
    img.save(out, "JPEG", exif=exif.tobytes())
    return out.getvalue()


def _png_header(width, height) -> bytes:
    """A PNG that only declares its size: a few dozen bytes standing for a gigantic image."""

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IEND", b"")


def _size(data: bytes) -> tuple[int, int]:
    with Image.open(io.BytesIO(data)) as img:
        return img.size


async def _upload(data, *, private=False):
    return await s3.upload_property_photo(
        property_id=uuid.uuid4(), file_obj=io.BytesIO(data), content_type="image/jpeg", private=private
    )


def _key(url: str) -> str:
    return s3._extract_key(url)


def test_a_turned_phone_photo_is_stored_upright():
    # Orientation 6: the camera was held upright, the pixels lie on their side.
    copies = photo_copies.make_copies(_jpeg(1600, 800, orientation=6), (720, 1200))
    assert _size(copies[720]) == (720, 1440)
    assert _size(copies[1200]) == (800, 1600)  # narrower than 1200: kept, not enlarged


def test_a_small_photo_is_not_enlarged():
    copies = photo_copies.make_copies(_jpeg(300, 200), (720, 1200))
    assert _size(copies[720]) == _size(copies[1200]) == (300, 200)


def test_the_gps_point_does_not_reach_the_copies():
    original = _jpeg(1000, 800, gps=True)
    with Image.open(io.BytesIO(original)) as img:
        assert img.getexif().get_ifd(0x8825)  # the test's photo does carry it
    for copy in photo_copies.make_copies(original, (720,)).values():
        with Image.open(io.BytesIO(copy)) as img:
            assert "exif" not in img.info and not img.getexif()


def test_a_gigantic_declared_image_is_refused_before_decoding():
    with pytest.raises(photo_copies.TooManyPixelsError):
        photo_copies.make_copies(_png_header(10_000, 7_000), (720,))


@pytest.mark.asyncio
async def test_the_original_is_kept_as_uploaded_and_copies_stand_beside_it(bucket):
    original = _jpeg(2000, 1500, gps=True)
    key = _key(await _upload(original))
    assert bucket.objects[key]["Body"] == original
    assert set(bucket.objects) == {key, f"{key}.w720.webp", f"{key}.w1200.webp"}
    for stored in bucket.objects.values():
        assert stored["CacheControl"] == "public, max-age=31536000, immutable"
    assert bucket.objects[f"{key}.w720.webp"]["ContentType"] == "image/webp"
    assert _size(bucket.objects[f"{key}.w720.webp"]["Body"]) == (720, 540)


@pytest.mark.asyncio
@pytest.mark.parametrize("data", [b"\xff\xd8\xff\xe0" + b"\x00" * 64, _png_header(10_000, 7_000)])
async def test_a_copy_that_cannot_be_made_does_not_fail_the_upload(bucket, data, caplog):
    key = _key(await _upload(data))
    assert set(bucket.objects) == {key}
    assert "No smaller copies" in caplog.text


@pytest.mark.asyncio
async def test_a_check_in_photo_gets_no_copies_and_no_cache_header(bucket):
    key = _key(await _upload(_jpeg(2000, 1500), private=True))
    assert key.startswith("checkin/")
    assert set(bucket.objects) == {key}
    assert "CacheControl" not in bucket.objects[key]


@pytest.mark.asyncio
async def test_a_minibar_product_gets_one_small_copy(bucket):
    url = await s3.upload_product_photo(
        company_id=uuid.uuid4(), file_obj=io.BytesIO(_jpeg(1500, 1500)), content_type="image/jpeg"
    )
    key = _key(url)
    assert set(bucket.objects) == {key, f"{key}.w720.webp"}
    assert bucket.objects[key]["CacheControl"] == "public, max-age=31536000, immutable"
