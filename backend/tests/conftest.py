from typing import Optional, cast

import pytest
from django.http import SimpleCookie
from django_utils_lib.testing.utils import TestClient as _TestClient
from django_utils_lib.testing.utils import TestDataManager as _TestDataManager

from common.seed_data import DEFAULT_PASSWORD, SeedUserType, create_seed_data

pytest_plugins = ["django_utils_lib.testing.pytest_plugin"]


class NoopCookies(SimpleCookie):
    def output(self, *args) -> str:
        return ""


class TestClient(_TestClient):
    __test__ = False
    SESSION_TOKEN_HEADER: str = "X-Session-Token"
    session_token_header_value: Optional[str] = None
    cookies_store: SimpleCookie
    cookies_disabled = False

    @property
    def cookies(self):
        if self.cookies_disabled:
            return NoopCookies()
        return self.cookies_store

    @cookies.setter
    def cookies(self, cookies: SimpleCookie):
        self.cookies_store = cookies

    # Inject session token header, if appropriate
    def generic(
        self,
        *args,
        headers=None,
        **extra,
    ):
        session_key: Optional[str] = None
        if self.session_token_header_value is not None:
            session_key = self.session_token_header_value
        elif not self.cookies_disabled and not self.session.is_empty():
            session_key = self.session.session_key

        if session_key is not None:
            headers = headers or {}
            cast(dict, headers)[self.SESSION_TOKEN_HEADER] = session_key
        response = super().generic(
            *args,
            headers=headers,
            **extra,
        )

        return response


class TestDataManager(_TestDataManager):
    __test__ = False
    client: TestClient

    def __init__(self) -> None:
        super().__init__()
        self.data = create_seed_data(silent=True)
        self.DEFAULT_PASSWORD = DEFAULT_PASSWORD
        self.client = TestClient()

    def login_as_user_type(self, user_type: SeedUserType, client_ip="127.0.0.1"):
        seed_user = self.data["users"][user_type]["user"]
        return self.client.login(
            client_ip=client_ip, email=seed_user.email, password=self.DEFAULT_PASSWORD
        )


@pytest.fixture
def test_data(db) -> TestDataManager:
    """
    Fixture wrapper around test data manager
    """
    return TestDataManager()
