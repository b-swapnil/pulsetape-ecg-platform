from django.contrib.admin.sites import site as admin_site
from django.contrib.auth import authenticate, login
from django.http import HttpRequest, HttpResponseRedirect
from django.urls import reverse
from django.utils.http import url_has_allowed_host_and_scheme

from common.filters_and_permissions import AccessGuard


def login_view(request: HttpRequest):
    """
    A custom login view, which replaces the default Django admin login logic

    This lets us customize the logic, including setting different session expiration rules based
    on the user type.
    """
    # For GET requests (or failed POST), delegate to the default admin login view
    if request.method != "POST":
        return admin_site.login(request)

    username = request.POST.get("username", "")
    password = request.POST.get("password", "")
    user = authenticate(request, username=username, password=password)

    if user is None:
        # Failed authentication - delegate to default login view to show error
        return admin_site.login(request)

    login(request, user)

    access_guard = AccessGuard(request)
    if access_guard.unrestricted_access:
        # Require support users to sign in every day
        request.session.set_expiry(60 * 60 * 24)  # 1 day
    else:
        # Regular users get a week
        request.session.set_expiry(60 * 60 * 24 * 7)  # 7 days

    # Redirect to 'next' parameter if provided and safe, otherwise to admin index
    next_url = request.POST.get("next") or request.GET.get("next")
    if next_url and url_has_allowed_host_and_scheme(
        url=next_url,
        allowed_hosts={request.get_host()},
        require_https=request.is_secure(),
    ):
        return HttpResponseRedirect(next_url)
    return HttpResponseRedirect(reverse("admin:index"))
