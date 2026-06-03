from http import HTTPStatus
from typing import Union, cast

import pytest
from django.core import mail
from django.core.mail import EmailMessage, EmailMultiAlternatives
from rootproject.api import ninja_reverse
from tests.conftest import TestDataManager

from common.models import Clinic, User
from common.notifications import mask_last_name
from common.seed_data import MOCK_CLINICS


@pytest.mark.requirements("REQ-006-003")
def test_new_patient_notification(test_data: TestDataManager):
    """
    When a patient enrolls in a new clinic via PATCH /mobile/user,
    all active staff users (clinic admins) of that clinic should receive
    an enrollment notification email.
    """
    client = test_data.client
    patient_user: User = test_data.data["users"]["er_patient_with_config"]["user"]

    test_data.login_as_user_type("er_patient_with_config")
    mail.outbox.clear()

    # The patient is already enrolled in the ER clinic from seed data.
    # Adding the primary clinic code should trigger a notification for ONLY
    # the primary clinic (ER is already enrolled, so no duplicate).
    er_clinic_code = MOCK_CLINICS["er"]["clinic_code"]
    primary_clinic_code = MOCK_CLINICS["primary"]["clinic_code"]

    response = client.patch_json(
        ninja_reverse("mobile_user_edit"),
        {"clinic_codes": [er_clinic_code, primary_clinic_code]},
    )
    assert response.status_code == HTTPStatus.OK

    primary_clinic = Clinic.objects.get(clinic_code=primary_clinic_code)
    primary_clinic_admin_emails = list(
        User.objects.filter(
            is_staff=True,
            is_active=True,
            userclinicmappings__clinic=primary_clinic,
        ).values_list("email", flat=True)
    )

    # One email per admin of the newly enrolled clinic
    assert len(mail.outbox) == len(primary_clinic_admin_emails)
    assert len(mail.outbox) >= 1

    masked_display_name = f"{patient_user.first_name} {mask_last_name(patient_user.last_name)}"

    notification_email = cast(Union[EmailMessage, EmailMultiAlternatives], mail.outbox[0])
    assert masked_display_name in notification_email.subject
    assert primary_clinic.name in notification_email.subject
    assert notification_email.to[0] in primary_clinic_admin_emails

    # Full last name must NOT appear anywhere in the email
    assert patient_user.last_name not in notification_email.subject

    # Verify the HTML alternative contains masked patient name and clinic info
    assert isinstance(notification_email, EmailMultiAlternatives)
    assert len(notification_email.alternatives) >= 1
    html_content = notification_email.alternatives[0][0]
    assert isinstance(html_content, str)
    assert masked_display_name in html_content
    assert patient_user.last_name not in html_content
    assert primary_clinic.name in html_content
    assert primary_clinic.clinic_code in html_content


@pytest.mark.requirements("REQ-006-003")
def test_re_enrollment_does_not_send_notification(test_data: TestDataManager):
    """
    If a patient is already enrolled in a clinic and submits the same clinic code
    again, no notification email should be sent.
    """
    client = test_data.client

    test_data.login_as_user_type("er_patient_with_config")
    mail.outbox.clear()

    # Re-submit the same clinic code the patient is already enrolled in
    er_clinic_code = MOCK_CLINICS["er"]["clinic_code"]

    response = client.patch_json(
        ninja_reverse("mobile_user_edit"),
        {"clinic_codes": [er_clinic_code]},
    )
    assert response.status_code == HTTPStatus.OK

    # No new enrollment — no emails should be sent
    assert len(mail.outbox) == 0


@pytest.mark.requirements("REQ-014-002")
@pytest.mark.skip(reason="TODO")
def test_action_logging():
    pass
