import pytest

from app.config import settings


@pytest.fixture(autouse=True)
def _no_auto_approval_of_the_catalogue(monkeypatch):
    """The stand's env file (local.env) turns CATALOG_AUTO_APPROVE on; a test that wants it says so."""
    monkeypatch.setattr(settings, "CATALOG_AUTO_APPROVE", False)
