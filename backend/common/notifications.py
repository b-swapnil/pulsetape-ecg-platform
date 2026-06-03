import logging
from typing import List

from django.conf import settings
from django.core.mail import EmailMultiAlternatives, get_connection
from django.template.loader import render_to_string

from common.models import Clinic, RecordingStudy, User

logger = logging.getLogger("notifications")

LAST_NAME_MASK_CHAR = "*"
LAST_NAME_MASK_LENGTH = 4


def mask_last_name(last_name: str) -> str:
    """Mask a last name, showing only the first character followed by fixed-length asterisks."""
    if not last_name:
        return LAST_NAME_MASK_CHAR * LAST_NAME_MASK_LENGTH
    return last_name[0] + LAST_NAME_MASK_CHAR * LAST_NAME_MASK_LENGTH


def notify_clinic_admins_of_new_patient(
    *,
    patient: User,
    newly_enrolled_clinics: List[Clinic],
) -> None:
    """
    Send an email to all staff/admin users of each clinic in `newly_enrolled_clinics`,
    informing them that `patient` has enrolled.

    Uses a single SMTP connection for all messages. Silently logs and swallows
    exceptions so the calling endpoint is never blocked.
    """
    if not newly_enrolled_clinics:
        return

    email_messages: list[EmailMultiAlternatives] = []

    for clinic in newly_enrolled_clinics:
        admin_emails = list(
            User.objects.filter(
                is_staff=True,
                is_active=True,
                userclinicmappings__clinic=clinic,
            ).values_list("email", flat=True)
        )

        if not admin_emails:
            logger.info(
                "No active admins found for clinic '%s' (%s) — skipping notification.",
                clinic.name,
                clinic.clinic_code,
            )
            continue

        masked_last_name = mask_last_name(patient.last_name)
        masked_display_name = f"{patient.first_name} {masked_last_name}"

        html_body = render_to_string(
            "clinics/notification__clinic_code_registered.html",
            {
                "patient_display_name": masked_display_name,
                "patient_first_name": patient.first_name,
                "patient_last_name": masked_last_name,
                "clinic_name": clinic.name,
                "clinic_code": clinic.clinic_code,
            },
        )

        plain_text_body = (
            f"A new patient has enrolled in {clinic.name}.\n\n"
            f"Patient: {masked_display_name}\n"
            f"Clinic: {clinic.name} ({clinic.clinic_code})\n"
        )

        subject = f"New patient enrolled: {masked_display_name} — {clinic.name}"

        for admin_email in admin_emails:
            message = EmailMultiAlternatives(
                subject=subject,
                body=plain_text_body,
                from_email=settings.DEFAULT_FROM_EMAIL,
                to=[admin_email],
            )
            message.attach_alternative(html_body, "text/html")
            email_messages.append(message)

    if not email_messages:
        return

    try:
        connection = get_connection()
        connection.send_messages(email_messages)
        logger.info(
            "Sent %d enrollment notification(s) for patient '%s'.",
            len(email_messages),
            patient.display_name,
        )
    except Exception:
        logger.exception(
            "Failed to send enrollment notification(s) for patient '%s'.",
            patient.display_name,
        )


def notify_clinic_admins_of_report_generation(
    *,
    patient: User,
    study: RecordingStudy,
) -> None:
    """
    Send an email to all staff/admin users of each of the patient's active clinics,
    informing them that final report generation has been triggered for the given study.

    Uses a single SMTP connection for all messages. Silently logs and swallows
    exceptions so the calling endpoint is never blocked.
    """
    patient_clinics = list(
        Clinic.objects.filter(
            userclinicmappings__user=patient,
            disabled=False,
        )
    )

    if not patient_clinics:
        return

    email_messages: list[EmailMultiAlternatives] = []

    for clinic in patient_clinics:
        admin_emails = list(
            User.objects.filter(
                is_staff=True,
                is_active=True,
                userclinicmappings__clinic=clinic,
            ).values_list("email", flat=True)
        )

        if not admin_emails:
            logger.info(
                "No active admins found for clinic '%s' (%s) — skipping notification.",
                clinic.name,
                clinic.clinic_code,
            )
            continue

        masked_last_name = mask_last_name(patient.last_name)
        masked_display_name = f"{patient.first_name} {masked_last_name}"

        html_body = render_to_string(
            "clinics/notification__final_report_generation_started.html",
            {
                "patient_display_name": masked_display_name,
                "clinic_name": clinic.name,
                "clinic_code": clinic.clinic_code,
            },
        )

        plain_text_body = (
            f"Final report generation has been initiated for patient {masked_display_name} "
            f"in {clinic.name} ({clinic.clinic_code}).\n\n"
            f"You will be notified when the report is available.\n"
        )

        subject = f"Final report initiated: {masked_display_name} — {clinic.name}"

        for admin_email in admin_emails:
            message = EmailMultiAlternatives(
                subject=subject,
                body=plain_text_body,
                from_email=settings.DEFAULT_FROM_EMAIL,
                to=[admin_email],
            )
            message.attach_alternative(html_body, "text/html")
            email_messages.append(message)

    if not email_messages:
        return

    try:
        connection = get_connection()
        connection.send_messages(email_messages)
        logger.info(
            "Sent %d report generation notification(s) for patient '%s' (study %s).",
            len(email_messages),
            patient.display_name,
            study.id,
        )
    except Exception:
        logger.exception(
            "Failed to send report generation notification(s) for patient '%s' (study %s).",
            patient.display_name,
            study.id,
        )
