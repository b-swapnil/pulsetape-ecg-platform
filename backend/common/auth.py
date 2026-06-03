from typing import Union

from allauth.headless.base.response import AuthenticationResponse
from allauth.headless.internal.restkit.response import ErrorResponse as HeadlessErrorResponse
from allauth.headless.tokens.strategies.base import AbstractTokenStrategy
from django.contrib.sessions.models import Session
from django.http import HttpRequest, HttpResponse

from common.schema import AuthenticationResponseSchema, SessionDetails


class AllAuthHeadlessTokenStrategy(AbstractTokenStrategy):
    """
    Customization to the default token strategy for django-allauth
    """

    pass


def get_session_details(request_or_key: Union[HttpRequest, str]) -> SessionDetails:
    """
    Looks up and returns session details based on the included header token
    """
    if isinstance(request_or_key, str):
        session_key = request_or_key
    else:
        header_session_key = request_or_key.headers.get("X-Session-Token")
        assert header_session_key is not None
        session_key = header_session_key
    session = Session.objects.get(session_key=session_key)
    return SessionDetails(session_key=session_key, expires_at=session.expire_date)


def parse_auth_response(
    response: Union[AuthenticationResponse, HttpResponse],
) -> AuthenticationResponseSchema | HeadlessErrorResponse:
    """
    Type-safe wrapper around `AuthenticationResponse`, since `allauth` doesn't
    have very clean types (or docs) for this
    """
    if isinstance(response, HeadlessErrorResponse):
        return response
    if not isinstance(response, (AuthenticationResponse)):
        raise ValueError(
            f"response is not of correct type (expected AuthenticationResponse, "
            f"got {type(response)})"
        )
    return AuthenticationResponseSchema.model_validate_json(response.content)
