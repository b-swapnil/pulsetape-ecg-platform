import re
import uuid
from http import HTTPStatus
from typing import Dict, List, Literal, Set, Tuple, cast

import pytest
from django.utils import timezone
from django.core import mail
from django.core.mail import EmailMultiAlternatives
from django.http import HttpResponseRedirect
from django_utils_lib.testing.utils import TestClient
from ninja.constants import NOT_SET
from ninja.params.models import BodyModel, FileModel, FormModel
from rootproject.api import (
    MobileLoginWithOTPResponse,
    MobileRegistrationResponse,
    api,
    ninja_reverse,
)
from tests.conftest import TestDataManager

from common.models import Device, FullReport, LogEntry, MobileAppProfile, PatientSymptom, RecordingStudy, User
from common.notifications import mask_last_name
from common.seed_data import MockUser

HttpMethod = Literal["GET", "POST", "PUT", "PATCH", "DELETE"]
EndpointKey = Tuple[HttpMethod, str]


class MockMobileUserIncomplete(MockUser):
    sex_at_birth: Literal["M", "F"]
    phone_name_or_id: str


class MockMobileUser(MockMobileUserIncomplete):
    date_of_birth: str


def get_can_use_authed_mobile_routes(client: TestClient) -> bool:
    response = client.get(ninja_reverse("clinic_search"), query_params={"name": "Test"})
    return response.status_code == HTTPStatus.OK


def get_last_sent_otp_code() -> str:
    otp_email = mail.outbox[-1]
    otp_pattern = r"code is listed below.+$\n\n^(?P<OTP_CODE>\w{6})$"
    otp_match = re.search(otp_pattern, str(otp_email.body), re.MULTILINE | re.DOTALL)
    assert otp_match is not None
    otp_code = otp_match["OTP_CODE"]
    return otp_code


@pytest.mark.requirements("REQ-002-001", "REQ-002-002", "REQ-009-001", "REQ-009-002")
def test_registration_and_otp_login_flow(test_data: TestDataManager):
    """
    This test exercises the mobile app registration workflow, logging in via OTP,
    and the use of the X-Session-Token header-based session authentication middleware
    """
    existing_user_count = User.objects.count()
    registration_path = ninja_reverse("mobile_registration")
    login_path = ninja_reverse("mobile_login")

    # Disable cookies to emulate the mobile client
    client = test_data.client
    client.cookies_disabled = True

    mock_new_user_data_incomplete: MockMobileUserIncomplete = {
        "first_name": "New",
        "last_name": "User",
        "email": "brand_new_user@example.com",
        "sex_at_birth": "F",
        "phone_name_or_id": "My iPhone",
        "clinics": None,
    }

    # Registration should fail if missing critical components
    response = client.post_json(registration_path, cast(Dict, mock_new_user_data_incomplete))
    assert response.status_code == HTTPStatus.UNPROCESSABLE_ENTITY
    assert User.objects.count() == existing_user_count

    mock_new_user_data = {**mock_new_user_data_incomplete, "date_of_birth": "1990-01-01"}
    response = client.post_json(registration_path, mock_new_user_data)
    assert response.status_code == HTTPStatus.CREATED

    # Check response data format, and that a new user was created
    response_data = MobileRegistrationResponse.model_validate_json(response.text)
    assert response_data.user.email == mock_new_user_data_incomplete["email"]
    assert User.objects.count() == existing_user_count + 1
    client.session_token_header_value = response_data.session.session_key

    # We shouldn't be auto-logged in, even though the registration was successful
    assert get_can_use_authed_mobile_routes(client) is False

    # Registering should have auto-triggered an OTP request
    assert len(mail.outbox) == 1
    otp_code = get_last_sent_otp_code()

    # Login with incorrect code
    wrong_otp_code = "AAA111"
    response = client.post_json(login_path, {"code": wrong_otp_code})
    assert response.status_code != HTTPStatus.OK

    # With correct code
    response = client.post_json(login_path, {"code": otp_code})
    assert response.status_code == HTTPStatus.OK
    login_response_data = MobileLoginWithOTPResponse.model_validate_json(response.text)
    client.session_token_header_value = login_response_data.session.session_key

    # Re-check access
    assert get_can_use_authed_mobile_routes(client) is True

    # Logout and verify that session can no longer be reused
    response = client.delete("/api/mobile/auth/session")
    assert response.status_code == HTTPStatus.GONE
    assert get_can_use_authed_mobile_routes(client) is False
    client.session_token_header_value = None

    # Check that we can request a new OTP through the separate API endpoint
    assert len(mail.outbox) == 1
    response = client.post_json(
        "/_allauth/app/v1/auth/code/request", {"email": mock_new_user_data_incomplete["email"]}
    )
    assert response.status_code == 401
    client.session_token_header_value = response.json()["meta"]["session_token"]
    assert client.session_token_header_value is not None

    # Extract new OTP from email
    assert len(mail.outbox) == 2
    new_otp = get_last_sent_otp_code()
    assert new_otp != otp_code

    # Login with incorrect code
    wrong_otp_code = "AAA111"
    response = client.post_json(login_path, {"code": wrong_otp_code})
    assert response.status_code != HTTPStatus.OK

    # With correct code
    response = client.post_json(login_path, {"code": new_otp})
    assert response.status_code == HTTPStatus.OK
    login_response_data = MobileLoginWithOTPResponse.model_validate_json(response.text)
    client.session_token_header_value = login_response_data.session.session_key

    # Re-check access
    assert get_can_use_authed_mobile_routes(client) is True


@pytest.mark.requirements("REQ-002-002")
def test_mobile_login_with_invalid_session_token_returns_unauthorized(test_data: TestDataManager):
    client = test_data.client
    client.cookies_disabled = True
    client.session_token_header_value = "stale_or_missing_session_token"

    response = client.post_json(ninja_reverse("mobile_login"), {"code": "ABC123"})
    assert response.status_code == HTTPStatus.UNAUTHORIZED
    assert "Session expired" in response.text


@pytest.mark.requirements("NA")
def test_clinic_list(test_data: TestDataManager):
    # Require auth to already be set in order to query
    assert test_data.client.get("/api/clinic-search").status_code == HTTPStatus.UNAUTHORIZED

    test_data.login_as_user_type("er_clinic_admin")

    # Search by name
    response = test_data.client.get("/api/clinic-search", query_params={"name": "Emergency"})
    assert response.status_code == HTTPStatus.OK
    clinic_list = response.json()["items"]
    assert len(clinic_list) == 1
    assert clinic_list[0]["name"] == "Emergency Room"


@pytest.mark.requirements("REQ-014-003")
@pytest.mark.parametrize(
    "is_public, url_path",
    [
        (True, "/api/public-log"),
        (False, "/api/log"),
    ],
)
def test_logging_api(test_data: TestDataManager, is_public: bool, url_path: str):
    log_data = {
        "log_level": "INFO",
        "message": "Test log message",
        "user_email": "test@example.com",
    }
    initial_log_count = LogEntry.objects.count()

    if is_public:
        # Public endpoint should not require login
        response = test_data.client.post_json(url_path, log_data)
        assert response.status_code == HTTPStatus.CREATED
        assert LogEntry.objects.count() == initial_log_count + 1
        log_entry = LogEntry.objects.latest("created_date")
        assert log_entry.user_email == log_data["user_email"]
    else:
        # Authenticated endpoint should fail without login
        response = test_data.client.post_json(url_path, log_data)
        assert response.status_code == HTTPStatus.UNAUTHORIZED
        assert LogEntry.objects.count() == initial_log_count

        # Login and try again
        test_data.login_as_user_type("er_clinic_admin")
        logged_in_user = test_data.data["users"]["er_clinic_admin"]["user"]

        response = test_data.client.post_json(url_path, log_data)
        assert response.status_code == HTTPStatus.CREATED
        assert LogEntry.objects.count() == initial_log_count + 1

        # Verify that the user email from the request is used, not the one from the payload
        log_entry = LogEntry.objects.latest("created_date")
        assert log_entry.user_email == logged_in_user.email
        assert log_entry.user_email != log_data["user_email"]


@pytest.mark.requirements("REQ-009-003", "REQ-010-003")
def test_api_authorization_handling_portal(test_data: TestDataManager):
    """
    This test verifies the _authorization_ component of the API layer for the _clinical_ portal,
    which should gate access based on user type, user status, and intended operation / endpoint
    """
    client = test_data.client
    clinic_admin_user: User = test_data.data["users"]["er_clinic_admin"]["user"]

    # ---- Happy path: clinic admin can access Django Admin ----
    test_data.login_as_user_type("er_clinic_admin")

    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK

    # ---- Happy path: superuser can access Django Admin (including superuser-only pages) ----
    test_data.login_as_user_type("support")

    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK

    response = client.get("/admin/common/logentry/")
    assert response.status_code == HTTPStatus.OK, (
        "Superuser should be able to access the log entry admin"
    )

    # ---- Clinic admin cannot access superuser-only admin pages ----
    test_data.login_as_user_type("er_clinic_admin")

    response = client.get("/admin/common/logentry/")
    assert response.status_code == HTTPStatus.FORBIDDEN, (
        "Non-superuser clinic admin should not be able to access log entries"
    )

    # ---- Patient cannot access Django Admin at all ----
    test_data.login_as_user_type("er_patient_with_config")

    response = client.get("/admin/common/clinic/")
    assert response.status_code != HTTPStatus.OK, (
        "Patient should not be able to access the Django Admin"
    )

    # ---- Disabled clinic admin cannot access portal ----
    test_data.login_as_user_type("er_clinic_admin")
    clinic_admin_user.is_active = False
    clinic_admin_user.save()

    response = client.get("/admin/common/clinic/")
    assert response.status_code != HTTPStatus.OK, (
        "Disabled clinic admin should not be able to access Django Admin"
    )

    # ---- Disabled clinic admin cannot re-enable themselves via the user edit page ----
    response = client.get(f"/admin/common/user/{clinic_admin_user.id}/change/")
    assert response.status_code != HTTPStatus.OK, (
        "Disabled clinic admin should not be able to reach the user edit page"
    )


@pytest.mark.requirements("REQ-004-006")
def test_device_registration_uses_clinic_configured_session_duration(test_data: TestDataManager):
    test_data.login_as_user_type("er_patient_without_config")
    user = test_data.data["users"]["er_patient_without_config"]["user"]
    er_clinic = test_data.data["clinics"]["er"]
    er_clinic.configured_session_duration_in_hours = 72
    er_clinic.save()

    mobile_profile = MobileAppProfile.objects.create(user=user, phone_name_or_id="Patient iPhone")

    response = test_data.client.post_json(
        "/api/mobile/device_registration",
        {
            "mobile_app_profile_id": str(mobile_profile.id),
            "device": {
                "ios_ble_uuid": "TEST-BLE-UUID",
                "device_id_hex": "ABCDEF1234567890",
                "display_name": "PulseTape HMD",
                "serial_number_base64": "dGVzdA==",
                "manufacturer_data_base64": "dGVzdA==",
                "fw_version": "v1.0.0",
                "ecg_sample_rate_hz": 400.0,
                "er_mode_disabled": False,
            },
        },
    )
    assert response.status_code == HTTPStatus.CREATED
    configured_duration = response.json()["device"]["configured_session_duration_in_hours"]
    assert configured_duration == 72

    created_device = Device.objects.get(device_id_hex="ABCDEF1234567890")
    assert created_device.configured_session_duration_in_hours == 72


@pytest.mark.requirements("REQ-004-006")
def test_device_registration_supports_minute_granularity_session_duration(test_data: TestDataManager):
    test_data.login_as_user_type("er_patient_without_config")
    user = test_data.data["users"]["er_patient_without_config"]["user"]
    er_clinic = test_data.data["clinics"]["er"]
    er_clinic.configured_session_duration_in_hours = 6
    er_clinic.save()

    mobile_profile = MobileAppProfile.objects.create(user=user, phone_name_or_id="Patient iPhone")

    response = test_data.client.post_json(
        "/api/mobile/device_registration",
        {
            "mobile_app_profile_id": str(mobile_profile.id),
            "device": {
                "ios_ble_uuid": "TEST-BLE-UUID-DECIMAL",
                "device_id_hex": "ABCDEF1234567891",
                "display_name": "PulseTape HMD",
                "serial_number_base64": "dGVzdA==",
                "manufacturer_data_base64": "dGVzdA==",
                "fw_version": "v1.0.0",
                "ecg_sample_rate_hz": 400.0,
                "er_mode_disabled": False,
            },
        },
    )
    assert response.status_code == HTTPStatus.CREATED
    configured_duration = response.json()["device"]["configured_session_duration_in_hours"]
    assert configured_duration == 6

    created_device = Device.objects.get(device_id_hex="ABCDEF1234567891")
    assert created_device.configured_session_duration_in_hours == 6


@pytest.mark.requirements("REQ-004-006")
def test_device_registration_with_multiple_previous_studies(test_data: TestDataManager):
    test_data.login_as_user_type("er_patient_without_config")
    user = test_data.data["users"]["er_patient_without_config"]["user"]
    mobile_profile = MobileAppProfile.objects.create(user=user, phone_name_or_id="Patient iPhone")
    device = Device.objects.create(
        mobile_app_profile=mobile_profile,
        ios_ble_uuid="TEST-BLE-UUID-OLD",
        device_id_hex="ABCDEF1234567892",
        display_name="PulseTape HMD",
        serial_number_base64="dGVzdA==",
        manufacturer_data_base64="dGVzdA==",
        fw_version="v1.0.0",
        ecg_sample_rate_hz=400.0,
        er_mode_disabled=False,
    )
    RecordingStudy.objects.create(
        device=device,
        started_at=timezone.now(),
        ended_at=timezone.now(),
    )
    RecordingStudy.objects.create(
        device=device,
        started_at=timezone.now(),
        ended_at=timezone.now(),
    )

    response = test_data.client.post_json(
        "/api/mobile/device_registration",
        {
            "mobile_app_profile_id": str(mobile_profile.id),
            "device": {
                "ios_ble_uuid": "TEST-BLE-UUID-OLD",
                "device_id_hex": "ABCDEF1234567892",
                "display_name": "PulseTape HMD",
                "serial_number_base64": "dGVzdA==",
                "manufacturer_data_base64": "dGVzdA==",
                "fw_version": "v1.0.0",
                "ecg_sample_rate_hz": 400.0,
                "er_mode_disabled": False,
            },
        },
    )
    assert response.status_code == HTTPStatus.CREATED
    assert response.json()["recording_study"]["ended_at"] is None


@pytest.mark.requirements("REQ-009-001")
def test_login_redirect(test_data: TestDataManager):
    """
    Verify that the custom login view only redirects to safe (same-host) URLs,
    and rejects external/malicious 'next' parameters (open redirect prevention).
    """
    client = test_data.client
    clinic_admin_user: User = test_data.data["users"]["er_clinic_admin"]["user"]
    login_data = {"username": clinic_admin_user.email, "password": test_data.DEFAULT_PASSWORD}

    # ---- Safe internal redirect via POST 'next' param ----
    response = client.post("/login/", data={**login_data, "next": "/admin/common/clinic/"})
    assert isinstance(response, HttpResponseRedirect)
    assert response.status_code == HTTPStatus.FOUND
    assert response.url == "/admin/common/clinic/"
    client.logout()

    # ---- Safe internal redirect via GET 'next' param ----
    response = client.post("/login/?next=/admin/", data=login_data)
    assert isinstance(response, HttpResponseRedirect)
    assert response.status_code == HTTPStatus.FOUND
    assert response.url == "/admin/"
    client.logout()

    # ---- External URL in 'next' is rejected — falls back to admin index ----
    response = client.post("/login/", data={**login_data, "next": "https://evil.com/phishing"})
    assert isinstance(response, HttpResponseRedirect)
    assert response.status_code == HTTPStatus.FOUND
    assert "evil.com" not in response.url, "Login must not redirect to an external domain"
    client.logout()

    # ---- Protocol-relative URL is rejected ----
    response = client.post("/login/", data={**login_data, "next": "//evil.com/steal"})
    assert isinstance(response, HttpResponseRedirect)
    assert response.status_code == HTTPStatus.FOUND
    assert "evil.com" not in response.url, "Login must not redirect via protocol-relative URL"
    client.logout()

    # ---- javascript: scheme is rejected ----
    response = client.post(
        "/login/", data={**login_data, "next": "javascript:alert(document.cookie)"}
    )
    assert isinstance(response, HttpResponseRedirect)
    assert response.status_code == HTTPStatus.FOUND
    assert "javascript" not in response.url
    client.logout()

    # ---- No 'next' param at all — falls back to admin index ----
    response = client.post("/login/", data=login_data)
    assert isinstance(response, HttpResponseRedirect)
    assert response.status_code == HTTPStatus.FOUND
    assert response.url == "/admin/"


@pytest.mark.requirements("REQ-010-002", "REQ-010-003")
def test_api_authorization_patients(test_data: TestDataManager):
    """
    This test verifies the _authorization_ component of the API layer for the _patient_ area,
    which should gate access based on user type, user status, and intended operation / endpoint
    """
    patient = test_data.data["users"]["er_patient_with_config"]
    patient_user: User = patient["user"]
    client = test_data.client

    # ---- Happy path: active patient can login and use /mobile/me ----
    test_data.login_as_user_type("er_patient_with_config")

    response = client.get(ninja_reverse("mobile_me_info"))
    assert response.status_code == HTTPStatus.OK
    me_data = response.json()
    assert me_data["user"]["id"] == str(patient_user.id)

    # ---- Disabled (soft-deleted) user cannot perform API actions ----
    # Disable the user while their session is still active
    patient_user.is_active = False
    patient_user.save()

    response = client.get(ninja_reverse("mobile_me_info"))
    assert response.status_code != HTTPStatus.OK, (
        "Disabled user should not be able to access /mobile/me"
    )

    # Confirm the user is still disabled in the DB
    patient_user.refresh_from_db()
    assert patient_user.is_active is False

    # ---- Disabled user cannot edit themselves to remove the disabled flag ----
    response = client.patch_json(
        ninja_reverse("mobile_user_edit"),
        {"is_active": True, "clinic_codes": []},
    )
    assert response.status_code != HTTPStatus.OK, (
        "Disabled user should not be able to use the edit endpoint"
    )

    # Confirm is_active was NOT flipped back to True
    patient_user.refresh_from_db()
    assert patient_user.is_active is False


@pytest.mark.requirements("REQ-009-001")
def test_mobile_me_info_auto_creates_mobile_profile_if_missing(test_data: TestDataManager):
    test_data.login_as_user_type("er_patient_with_config")
    user = test_data.data["users"]["er_patient_with_config"]["user"]
    MobileAppProfile.objects.filter(user=user).delete()

    response = test_data.client.get(ninja_reverse("mobile_me_info"))
    assert response.status_code == HTTPStatus.OK
    assert MobileAppProfile.objects.filter(user=user).exists()


@pytest.mark.requirements("REQ-010-002", "REQ-010-003")
def test_cross_org_access_guarding(test_data: TestDataManager):
    """
    Tests that clinicians can only access their _own_ data, or that of clinics
    they have been granted access to, across Django Admin endpoints.
    """
    client = test_data.client

    er_patient = test_data.data["users"]["er_patient_with_config"]
    pc_patient = test_data.data["users"]["primary_care_patient_with_config"]

    er_device = er_patient["devices"][0]
    pc_device = pc_patient["devices"][0]

    # ---- ER clinic admin: should only see ER clinic data ----
    test_data.login_as_user_type("er_clinic_admin")

    # Clinic list: sees ER clinic code, not Primary Care
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    content = response.content.decode()
    assert "ABC123" in content
    assert "DEF456" not in content

    # Device list: sees ER patient's device, not Primary Care patient's device
    response = client.get("/admin/common/device/")
    assert response.status_code == HTTPStatus.OK
    content = response.content.decode()
    assert er_device.device_id_hex in content
    assert pc_device.device_id_hex not in content

    # ---- Primary Care clinic admin: should only see Primary Care data ----
    test_data.login_as_user_type("primary_care_clinic_admin")

    # Clinic list: sees Primary Care clinic code, not ER
    response = client.get("/admin/common/clinic/")
    assert response.status_code == HTTPStatus.OK
    content = response.content.decode()
    assert "DEF456" in content
    assert "ABC123" not in content

    # Device list: sees Primary Care patient's device, not ER patient's device
    response = client.get("/admin/common/device/")
    assert response.status_code == HTTPStatus.OK
    content = response.content.decode()
    assert pc_device.device_id_hex in content
    assert er_device.device_id_hex not in content

    # ---- Patient: should not be able to access admin at all ----
    test_data.login_as_user_type("er_patient_with_config")
    response = client.get("/admin/common/clinic/")
    assert response.status_code != HTTPStatus.OK


@pytest.mark.requirements("REQ-010-002", "REQ-010-003")
def test_cross_patient_access_guarding(test_data: TestDataManager):
    """
    Tests that patients can only access their _own_ data across API endpoints.
    Uses two patients that each have their own device and study, and verifies
    that one patient cannot read or modify the other's resources.
    """
    patient_a = test_data.data["users"]["er_patient_with_config"]
    patient_b = test_data.data["users"]["primary_care_patient_with_config"]
    assert patient_a["user"].id != patient_b["user"].id

    client = test_data.client

    device_a = patient_a["devices"][0]
    study_a = patient_a["studies"][0]
    device_b = patient_b["devices"][0]

    # ---- Patient A: verify own-access works ----
    test_data.login_as_user_type("er_patient_with_config")

    # /mobile/me returns Patient A's data
    response = client.get(ninja_reverse("mobile_me_info"))
    assert response.status_code == HTTPStatus.OK
    me_data = response.json()
    assert me_data["user"]["id"] == str(patient_a["user"].id)

    # Patient A can query their own device's latest study
    response = client.get(
        ninja_reverse("mobile_latest_study_get"),
        query_params={"device_id": str(device_a.id)},
    )
    assert response.status_code == HTTPStatus.OK

    # Patient A can get/create active study for their own device
    response = client.post_json(
        ninja_reverse("mobile_active_study_get_or_create"),
        {"device_id": str(device_a.id)},
    )
    assert response.status_code == HTTPStatus.OK

    # Patient A can end their own study
    response = client.post_json(
        ninja_reverse("mobile_end_study"),
        {"device_id": str(device_a.id)},
    )
    assert response.status_code == HTTPStatus.OK

    # ---- Patient B: verify cross-patient access is blocked ----
    test_data.login_as_user_type("primary_care_patient_with_config")

    # Patient B CANNOT access Patient A's device's latest study
    response = client.get(
        ninja_reverse("mobile_latest_study_get"),
        query_params={"device_id": str(device_a.id)},
    )
    assert response.status_code == HTTPStatus.FORBIDDEN

    # Patient B CANNOT get/create active study for Patient A's device
    response = client.post_json(
        ninja_reverse("mobile_active_study_get_or_create"),
        {"device_id": str(device_a.id)},
    )
    assert response.status_code == HTTPStatus.FORBIDDEN

    # Patient B CANNOT end Patient A's study
    response = client.post_json(
        ninja_reverse("mobile_end_study"),
        {"device_id": str(device_a.id)},
    )
    assert response.status_code == HTTPStatus.FORBIDDEN

    # Patient B's /mobile/me returns their OWN data, not Patient A's
    response = client.get(ninja_reverse("mobile_me_info"))
    assert response.status_code == HTTPStatus.OK
    me_data = response.json()
    assert me_data["user"]["id"] == str(patient_b["user"].id)
    if me_data["recording_study"] is not None:
        assert me_data["recording_study"]["id"] != str(study_a.id)

    # ---- Patient B: verify own-access works ----
    response = client.get(
        ninja_reverse("mobile_latest_study_get"),
        query_params={"device_id": str(device_b.id)},
    )
    assert response.status_code == HTTPStatus.OK

    response = client.post_json(
        ninja_reverse("mobile_active_study_get_or_create"),
        {"device_id": str(device_b.id)},
    )
    assert response.status_code == HTTPStatus.OK


@pytest.mark.requirements("REQ-010-002", "REQ-010-003")
def test_cross_patient_access_guarding_processing_and_sync(test_data: TestDataManager):
    """
    Tests that patients cannot access other patients' data through the processing
    and bulk-sync endpoints. Covers:
    - /processing/get_arrhythmia_results (study-level read)
    - /processing/generate_final_report (study-level report generation)
    - /mobile/bulk-sync (study-level data write)
    """
    patient_a = test_data.data["users"]["er_patient_with_config"]
    patient_b = test_data.data["users"]["primary_care_patient_with_config"]
    assert patient_a["user"].id != patient_b["user"].id

    client = test_data.client

    study_a = patient_a["studies"][0]
    profile_a = MobileAppProfile.objects.get(user=patient_a["user"])
    profile_b = MobileAppProfile.objects.get(user=patient_b["user"])

    # ---- Patient A: own-access works for arrhythmia results ----
    # (will fail with "No ECG data" since seed data has no samples, but NOT forbidden)
    test_data.login_as_user_type("er_patient_with_config")

    response = client.post_json(
        ninja_reverse("generate_final_report"),
        {"recording_study_id": str(study_a.id)},
    )
    assert response.status_code == HTTPStatus.OK, (
        "Patient A should be able to generate a report for their own study"
    )

    # ---- Patient B: cross-patient access is blocked ----
    test_data.login_as_user_type("primary_care_patient_with_config")

    # Patient B CANNOT get arrhythmia results for Patient A's study
    response = client.post_json(
        "/api/processing/get_arrhythmia_results",
        {"recording_study_id": str(study_a.id)},
    )
    assert response.status_code == HTTPStatus.FORBIDDEN, (
        "Patient B should not be able to read arrhythmia results for Patient A's study"
    )

    # Patient B CANNOT generate a final report for Patient A's study
    response = client.post_json(
        ninja_reverse("generate_final_report"),
        {"recording_study_id": str(study_a.id)},
    )
    assert response.status_code == HTTPStatus.FORBIDDEN, (
        "Patient B should not be able to generate a report for Patient A's study"
    )

    # Patient B CANNOT bulk-sync data into Patient A's study
    response = client.post_json(
        ninja_reverse("mobile_bulk_sync"),
        {
            "mobile_profile_id": str(profile_b.id),
            "sample_data": [
                {
                    "sync_id": str(uuid.uuid4()),
                    "sample_type": "ECG",
                    "sample_rate_in_hertz": 400,
                    "sample_id_start": 0,
                    "start_timestamp_relative_micro_second": 0,
                    "sample_id_end": 10,
                    "end_timestamp_relative_microsecond": 25000,
                    "data": "[]",
                    "mobile_local_db_session_id": str(uuid.uuid4()),
                    # Patient A's study — should be rejected
                    "study_id": str(study_a.id),
                },
            ],
        },
    )
    assert response.status_code == HTTPStatus.FORBIDDEN, (
        "Patient B should not be able to sync data into Patient A's study"
    )

    # Patient B CANNOT bulk-sync symptoms into Patient A's study
    response = client.post_json(
        ninja_reverse("mobile_bulk_sync"),
        {
            "mobile_profile_id": str(profile_b.id),
            "symptoms": [
                {
                    "sync_id": str(uuid.uuid4()),
                    "origin": "PATIENT",
                    "patient_confirmed_validity": True,
                    "patient_indicated_physical_activity": False,
                    "symptom_types": ["CHEST_PAIN"],
                    "estimated_time": "2026-02-24T12:00:00Z",
                    # Patient A's study — should be rejected
                    "study_id": str(study_a.id),
                },
            ],
        },
    )
    assert response.status_code == HTTPStatus.FORBIDDEN, (
        "Patient B should not be able to sync symptoms into Patient A's study"
    )

    # Patient B CANNOT use Patient A's mobile profile for bulk-sync
    response = client.post_json(
        ninja_reverse("mobile_bulk_sync"),
        {
            "mobile_profile_id": str(profile_a.id),
            "sample_data": [],
        },
    )
    assert response.status_code == HTTPStatus.FORBIDDEN, (
        "Patient B should not be able to use Patient A's mobile profile for bulk-sync"
    )

    # ---- Patient B: own-access works for bulk-sync (empty payload) ----
    response = client.post_json(
        ninja_reverse("mobile_bulk_sync"),
        {
            "mobile_profile_id": str(profile_b.id),
            "sample_data": [],
        },
    )
    assert response.status_code == HTTPStatus.OK, (
        "Patient B should be able to bulk-sync with their own profile"
    )


@pytest.mark.requirements("REQ-010-002")
def test_mobile_sync_symptom_create_and_update(test_data: TestDataManager):
    """
    Tests symptom sync happy path: creation, idempotent update, and sync_maps
    correctness. These paths were previously untested — only access denial was covered.
    """
    patient_a = test_data.data["users"]["er_patient_with_config"]
    profile_a = MobileAppProfile.objects.get(user=patient_a["user"])
    study_a = patient_a["studies"][0]
    client = test_data.client
    test_data.login_as_user_type("er_patient_with_config")

    symptom_sync_id = str(uuid.uuid4())
    symptom_payload = {
        "sync_id": symptom_sync_id,
        "origin": "PATIENT",
        "patient_confirmed_validity": True,
        "patient_indicated_physical_activity": False,
        "symptom_types": ["CHEST_PAIN"],
        "estimated_time": "2026-02-24T12:00:00Z",
        "study_id": str(study_a.id),
    }

    # ---- Case 1: Successful symptom creation ----
    response = client.post_json(
        ninja_reverse("mobile_bulk_sync"),
        {
            "mobile_profile_id": str(profile_a.id),
            "symptoms": [symptom_payload],
        },
    )
    assert response.status_code == HTTPStatus.OK
    body = response.json()
    symptoms_map = body["sync_maps"]["symptoms"]
    assert len(symptoms_map) == 1
    server_id = list(symptoms_map.keys())[0]
    assert symptoms_map[server_id] == symptom_sync_id

    # Verify persistence
    symptom = PatientSymptom.objects.get(sync_id=symptom_sync_id)
    assert symptom.study_id == study_a.id  # pyright: ignore[reportAttributeAccessIssue]
    assert symptom.origin == "PATIENT"
    assert symptom.patient_confirmed_validity is True
    assert symptom.symptom_types == ["CHEST_PAIN"]

    # ---- Case 2: Idempotent update (re-sync same sync_id) ----
    updated_payload = {
        **symptom_payload,
        "patient_confirmed_validity": False,
        "symptom_types": ["DIZZINESS", "FATIGUE"],
    }
    response = client.post_json(
        ninja_reverse("mobile_bulk_sync"),
        {
            "mobile_profile_id": str(profile_a.id),
            "symptoms": [updated_payload],
        },
    )
    assert response.status_code == HTTPStatus.OK
    body = response.json()
    symptoms_map = body["sync_maps"]["symptoms"]
    assert len(symptoms_map) == 1
    # Same server ID (updated, not duplicated)
    assert list(symptoms_map.keys())[0] == server_id
    assert symptoms_map[server_id] == symptom_sync_id

    assert PatientSymptom.objects.filter(sync_id=symptom_sync_id).count() == 1
    symptom.refresh_from_db()
    assert symptom.patient_confirmed_validity is False
    assert symptom.symptom_types == ["DIZZINESS", "FATIGUE"]


@pytest.mark.requirements("REQ-010-003")
def test_mobile_sync_symptom_cross_user_sync_id_collision(test_data: TestDataManager):
    """
    Tests that when patient B syncs a symptom whose sync_id already belongs to
    patient A's study, the request is rejected with 403 — not an IntegrityError.
    This exercises the defense-in-depth check on the existing record's study.
    """
    patient_a = test_data.data["users"]["er_patient_with_config"]
    patient_b = test_data.data["users"]["primary_care_patient_with_config"]
    study_a = patient_a["studies"][0]
    study_b = patient_b["studies"][0]
    profile_b = MobileAppProfile.objects.get(user=patient_b["user"])

    # Pre-create a symptom in patient A's study with a known sync_id
    colliding_sync_id = uuid.uuid4()
    PatientSymptom.objects.create(
        sync_id=colliding_sync_id,
        study=study_a,
        origin="PATIENT",
        patient_confirmed_validity=True,
        patient_indicated_physical_activity=False,
        symptom_types=["CHEST_PAIN"],
        estimated_time="2026-02-24T12:00:00Z",
    )

    # Patient B sends a symptom with the SAME sync_id but B's own study_id.
    # This bypasses the early study_id access check (B owns study_b) but should
    # be caught by the defense-in-depth check on the existing record's study.
    client = test_data.client
    test_data.login_as_user_type("primary_care_patient_with_config")
    response = client.post_json(
        ninja_reverse("mobile_bulk_sync"),
        {
            "mobile_profile_id": str(profile_b.id),
            "symptoms": [
                {
                    "sync_id": str(colliding_sync_id),
                    "origin": "PATIENT",
                    "patient_confirmed_validity": True,
                    "patient_indicated_physical_activity": False,
                    "symptom_types": ["RACING_HEART"],
                    "estimated_time": "2026-02-25T08:00:00Z",
                    "study_id": str(study_b.id),
                },
            ],
        },
    )
    assert response.status_code == HTTPStatus.FORBIDDEN, (
        "Syncing a symptom whose sync_id belongs to another user's study should be forbidden"
    )

    # Verify patient A's original symptom was NOT modified
    original = PatientSymptom.objects.get(sync_id=colliding_sync_id)
    assert original.study_id == study_a.id  # pyright: ignore[reportAttributeAccessIssue]
    assert original.symptom_types == ["CHEST_PAIN"]


@pytest.mark.requirements("REQ-012-001")
def test_critical_endpoints_input_validation():
    """
    Introspects all registered Ninja API operations to verify that:
    1. POST/PATCH/PUT/DELETE endpoints have body/form/file schemas (input validation)
    2. All endpoints have explicit response schemas (output validation)

    Any endpoint that intentionally bypasses schema validation (e.g., dev-only
    proxies, allauth wrappers) must be explicitly listed in the exception sets.
    """
    METHODS_REQUIRING_BODY_SCHEMA: Set[HttpMethod] = {"POST", "PATCH", "PUT", "DELETE"}

    # Endpoints exempt from body-schema check
    BODY_SCHEMA_EXCEPTIONS: Set[EndpointKey] = {
        # Dev-only HeartKey proxy — raw passthrough, not in OpenAPI schema
        ("GET", "/heartkey/{path:subpath}"),
        ("POST", "/heartkey/{path:subpath}"),
        # Allauth session wrapper — no request body
        ("DELETE", "/mobile/auth/session"),
    }

    # Endpoints exempt from response-schema check
    RESPONSE_SCHEMA_EXCEPTIONS: Set[EndpointKey] = {
        # Dev-only HeartKey proxy — returns raw HttpResponse
        ("GET", "/heartkey/{path:subpath}"),
        ("POST", "/heartkey/{path:subpath}"),
        # Allauth session wrappers — return raw allauth HttpResponse
        ("GET", "/mobile/auth/session"),
        ("DELETE", "/mobile/auth/session"),
        # Returns plain status code with no response schema
        ("PATCH", "/mobile/user"),
    }

    violations: List[str] = []

    for _prefix, router in api._routers:
        for _path, path_view in router.path_operations.items():
            for operation in path_view.operations:
                for method in operation.methods:
                    label = f"{method} {operation.path}"

                    # Check 1: mutating endpoints must have a body schema
                    if method in METHODS_REQUIRING_BODY_SCHEMA:
                        if (method, operation.path) not in BODY_SCHEMA_EXCEPTIONS:
                            has_body_model = any(
                                issubclass(m, (BodyModel, FormModel, FileModel))
                                for m in operation.models
                            )
                            if not has_body_model:
                                violations.append(f"{label}: no body/form/file schema")

                    # Check 2: all endpoints must have a response schema
                    if (method, operation.path) not in RESPONSE_SCHEMA_EXCEPTIONS:
                        has_response_schema = any(
                            model is not NOT_SET for model in operation.response_models.values()
                        )
                        if not has_response_schema:
                            violations.append(f"{label}: no response schema")

    assert not violations, (
        f"Found {len(violations)} endpoint(s) missing schema validation:\n"
        + "\n".join(f"  - {v}" for v in violations)
    )


@pytest.mark.requirements("REQ-006-004", "REQ-006-005")
def test_recording_completion_workflow(test_data: TestDataManager):
    """
    Exercises the final report generation endpoint and verifies:
    A) A FullReport record is created for the study
    B) Email notifications are sent to all clinic admins associated with the patient
    """
    client = test_data.client
    patient_data = test_data.data["users"]["er_patient_with_config"]
    patient_user: User = patient_data["user"]
    study = patient_data["studies"][0]

    test_data.login_as_user_type("er_patient_with_config")
    mail.outbox.clear()

    # --- A) Successful report generation creates a FullReport record ---
    response = client.post_json(
        ninja_reverse("generate_final_report"),
        {"recording_study_id": str(study.id)},
    )
    assert response.status_code == HTTPStatus.OK
    response_data = response.json()
    assert "report_id" in response_data

    report = FullReport.objects.get(id=response_data["report_id"])
    assert report.study == study

    # --- Duplicate request should be rejected ---
    response = client.post_json(
        ninja_reverse("generate_final_report"),
        {"recording_study_id": str(study.id)},
    )
    assert response.status_code == HTTPStatus.BAD_REQUEST

    # --- B) Email notifications sent to clinic admins ---
    er_clinic = patient_data["clinics"][0]
    admin_emails = list(
        User.objects.filter(
            is_staff=True,
            is_active=True,
            userclinicmappings__clinic=er_clinic,
        ).values_list("email", flat=True)
    )

    assert len(mail.outbox) == len(admin_emails)
    assert len(mail.outbox) >= 1

    masked_display_name = f"{patient_user.first_name} {mask_last_name(patient_user.last_name)}"
    notification_email = cast(EmailMultiAlternatives, mail.outbox[0])

    assert masked_display_name in notification_email.subject
    assert er_clinic.name in notification_email.subject
    assert notification_email.to[0] in admin_emails

    # Full last name must NOT appear in the email
    assert patient_user.last_name not in notification_email.subject

    # Verify HTML alternative contains masked patient name and clinic info
    assert len(notification_email.alternatives) >= 1
    html_content = notification_email.alternatives[0][0]
    assert isinstance(html_content, str)
    assert masked_display_name in html_content
    assert patient_user.last_name not in html_content
    assert er_clinic.name in html_content
    assert er_clinic.clinic_code in html_content
