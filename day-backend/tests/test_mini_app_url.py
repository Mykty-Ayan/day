"""The Mini App opens on the cabinet's address once the cabinet has its own
(app.… beside the guests' day.…); until then, on the one address of the app."""

from app.config import Settings


def _settings(**env) -> Settings:
    return Settings(JWT_SECRET="x" * 16, **env)


def test_the_mini_app_follows_the_cabinet():
    split = _settings(PUBLIC_APP_URL="https://day.day.test", PUBLIC_CABINET_URL="https://app.day.test/")
    assert split.mini_app_url == "https://app.day.test/tma"


def test_one_address_keeps_the_mini_app():
    assert (
        _settings(PUBLIC_APP_URL="https://day.day.test/", PUBLIC_CABINET_URL="").mini_app_url
        == "https://day.day.test/tma"
    )
