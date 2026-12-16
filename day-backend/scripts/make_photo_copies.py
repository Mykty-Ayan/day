"""Give older photos what an upload now gives: smaller copies beside them and a cache header.

    python scripts/make_photo_copies.py            # counts only, writes nothing
    python scripts/make_photo_copies.py --apply    # makes the copies, sets the header

Reads the bucket from the app's settings (S3_* env vars). Goes through listing photos
(properties/) and minibar products (products/); check-in and deposit photos are private and
are not touched. A copy already there is not made again and a header already set is not set
again, so a second run writes nothing. A photo whose copy cannot be made is counted and skipped:
its page shows the original.
"""

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings  # noqa: E402
from app.infrastructure.storage.photo_copies import CACHE_CONTROL, PHOTO_WIDTHS, PRODUCT_WIDTHS, copy_key  # noqa: E402
from app.infrastructure.storage.s3 import (  # noqa: E402
    PRODUCT_PHOTOS_PREFIX,
    PROPERTY_PHOTOS_PREFIX,
    _s3_client,
    store_copies,
)

COPY = re.compile(r"\.w\d+\.webp$")


def run(apply: bool) -> dict[str, int]:
    client = _s3_client()
    bucket = settings.S3_BUCKET
    counts = {"photos": 0, "copies missing": 0, "header missing": 0, "failed": 0}
    for prefix, widths in ((PROPERTY_PHOTOS_PREFIX, PHOTO_WIDTHS), (PRODUCT_PHOTOS_PREFIX, PRODUCT_WIDTHS)):
        keys = {
            obj["Key"]
            for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix)
            for obj in page.get("Contents", [])
        }
        for key in sorted(k for k in keys if not COPY.search(k)):
            counts["photos"] += 1
            missing = any(copy_key(key, w) not in keys for w in widths)
            head = client.head_object(Bucket=bucket, Key=key)
            no_header = head.get("CacheControl") != CACHE_CONTROL
            counts["copies missing"] += missing
            counts["header missing"] += no_header
            if not apply:
                continue
            if missing:
                try:
                    store_copies(client, key, client.get_object(Bucket=bucket, Key=key)["Body"].read(), widths)
                except Exception as exc:
                    counts["failed"] += 1
                    print(f"no copies for {key}: {exc!r}")
            if no_header:
                # Only a copy onto itself changes an object's headers; its type must be given again.
                client.copy_object(
                    Bucket=bucket,
                    Key=key,
                    CopySource={"Bucket": bucket, "Key": key},
                    MetadataDirective="REPLACE",
                    ContentType=head.get("ContentType", "application/octet-stream"),
                    CacheControl=CACHE_CONTROL,
                    Metadata=head.get("Metadata", {}),
                )
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="write; without it only counts are printed")
    apply = parser.parse_args().apply
    print(f"bucket {settings.S3_BUCKET} at {settings.S3_ENDPOINT}, {'applying' if apply else 'dry run'}")
    for name, value in run(apply).items():
        print(f"{name}: {value}")


if __name__ == "__main__":
    main()
