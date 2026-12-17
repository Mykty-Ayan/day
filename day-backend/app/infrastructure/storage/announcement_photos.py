"""Announcement photos in the object store, behind the port the service uses."""

from __future__ import annotations

import uuid

from app.infrastructure.storage import s3


class S3PhotoStore:
    async def put(self, announcement_id: uuid.UUID, jpeg: bytes) -> str:
        return await s3.upload_announcement_photo(announcement_id=announcement_id, jpeg=jpeg)

    async def read(self, key: str) -> bytes:
        return await s3.read_announcement_photo(key)

    async def delete(self, key: str) -> None:
        await s3.delete_announcement_photo(key)

    def url(self, key: str) -> str:
        # Private prefix: a link that expires, signed here without a request to the store.
        return s3.signed_photo_url(s3.build_public_url(key))
