import json

from django.http import HttpRequest

from common.models import User


def custom_context(request: HttpRequest):
    """
    Custom context middleware (e.g. for adding template vars for allauth)
    """
    if (
        request.path in ["/api/mobile/registration", "/_allauth/app/v1/auth/code/request"]
        and request.content_type == "application/json"
    ):
        try:
            parsed_body = json.loads(request.body)
            user = User.objects.filter(email=parsed_body["email"]).first()
            assert user is not None
            return {"first_name": user.first_name, "last_name": user.last_name}
        except Exception:
            pass
    return {}
