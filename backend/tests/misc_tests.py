from http import HTTPStatus

import pytest
from django.contrib import admin
from django.core.exceptions import ValidationError
from django.test import RequestFactory
from tests.conftest import TestDataManager

from common.admin import ClinicAdmin
from common.models import Clinic


@pytest.mark.requirements("REQ-006-006")
def test_clinic_code_generation(db):
    """
    Verify that:
    1. The admin form for new clinic creation uses a randomized string
    2. Two clinics cannot have the same clinic code
    """
    # Test 1: Admin form uses randomized clinic code
    clinic_admin = ClinicAdmin(Clinic, admin.site)
    request = RequestFactory().get("/admin/common/clinic/add/")

    initial1 = clinic_admin.get_changeform_initial_data(request)
    initial2 = clinic_admin.get_changeform_initial_data(request)

    assert "clinic_code" in initial1
    assert len(initial1["clinic_code"]) == 8
    assert initial1["clinic_code"] != initial2["clinic_code"]

    # Test 2: Duplicate clinic codes are rejected
    Clinic.objects.create(
        name="Test Clinic 1",
        clinic_code="TESTCODE",
        er_usage_enabled=True,
    )
    assert Clinic.objects.get(clinic_code="TESTCODE").configured_session_duration_in_hours == 14 * 24 * 60

    with pytest.raises(ValidationError):
        Clinic.objects.create(
            name="Test Clinic 2",
            clinic_code="TESTCODE",
            er_usage_enabled=False,
        )


@pytest.mark.requirements("REQ-008-002")
def test_organization_disabling(test_data: TestDataManager):
    # Extract test data
    support_user = test_data.data["users"]["support"]["user"]
    er_clinic_admin = test_data.data["users"]["er_clinic_admin"]["user"]
    er_clinic = test_data.data["clinics"]["er"]
    urgent_care_clinic = test_data.data["clinics"]["urgent_care"]
    urgent_care_admin = test_data.data["users"]["urgent_care_clinic_admin"]["user"]

    # NOTE: Seed data only sets is_staff=True for er_clinic_admin, not urgent_care_clinic_admin.
    # Fix this for the test so urgent_care_admin can access the admin panel.
    urgent_care_admin.is_staff = True
    urgent_care_admin.save()

    client = test_data.client

    # === ENABLED STATE: Verify baseline access ===
    assert er_clinic.disabled is False
    assert urgent_care_clinic.disabled is False

    # Superuser sees all clinics in admin
    client.force_login(support_user)
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    # Check both clinics appear in the response
    assert er_clinic.name.encode() in response.content
    assert urgent_care_clinic.name.encode() in response.content

    # ER clinic admin sees only ER clinic
    client.force_login(er_clinic_admin)
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    assert er_clinic.name.encode() in response.content
    assert urgent_care_clinic.name.encode() not in response.content

    # Urgent care admin sees only urgent care clinic
    client.force_login(urgent_care_admin)
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    assert urgent_care_clinic.name.encode() in response.content
    assert er_clinic.name.encode() not in response.content

    # === DISABLE ER CLINIC ===
    er_clinic.disabled = True
    er_clinic.save()

    # Superuser STILL sees all clinics (including disabled)
    client.force_login(support_user)
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    assert er_clinic.name.encode() in response.content
    assert urgent_care_clinic.name.encode() in response.content

    # ER clinic admin can NO LONGER see ER clinic
    client.force_login(er_clinic_admin)
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    assert er_clinic.name.encode() not in response.content

    # Urgent care admin is unaffected
    client.force_login(urgent_care_admin)
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    assert urgent_care_clinic.name.encode() in response.content
    assert er_clinic.name.encode() not in response.content


@pytest.mark.requirements("REQ-009-005")
def test_user_reauth_settings(test_data: TestDataManager):
    """
    Verify that the custom login view enforces different session expiry durations:
    - Support users (superusers) must re-authenticate every day
    - Regular users get a 7-day session
    """
    ONE_DAY_SECONDS = 60 * 60 * 24
    SEVEN_DAYS_SECONDS = ONE_DAY_SECONDS * 7

    client = test_data.client
    support_user = test_data.data["users"]["support"]["user"]
    clinic_admin_user = test_data.data["users"]["er_clinic_admin"]["user"]

    # ---- Support user: session expires after 1 day ----
    response = client.post(
        "/login/",
        data={"username": support_user.email, "password": test_data.DEFAULT_PASSWORD},
    )
    assert response.status_code == HTTPStatus.FOUND, "Login should redirect on success"
    assert client.session.get_expiry_age() == ONE_DAY_SECONDS

    client.logout()

    # ---- Regular user: session expires after 7 days ----
    response = client.post(
        "/login/",
        data={"username": clinic_admin_user.email, "password": test_data.DEFAULT_PASSWORD},
    )
    assert response.status_code == HTTPStatus.FOUND, "Login should redirect on success"
    assert client.session.get_expiry_age() == SEVEN_DAYS_SECONDS
