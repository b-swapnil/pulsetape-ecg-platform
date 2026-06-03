import hashlib
import logging
from datetime import datetime
from http import HTTPStatus
from typing import Annotated, Dict, List, Literal, Optional, Tuple, Type, cast

import requests
from allauth.account.internal.flows.login_by_code import LoginCodeVerificationProcess
from allauth.headless import app_settings as allauth_headless_app_settings
from allauth.headless.account.views import ConfirmLoginCodeView as HeadlessConfirmLoginCodeView
from allauth.headless.account.views import SessionView as HeadlessSessionView
from allauth.headless.base.views import APIView as HeadlessAPIView
from allauth.headless.constants import Client
from allauth.headless.contrib.ninja.security import x_session_token_auth
from allauth.headless.internal.restkit.response import ErrorResponse as HeadlessErrorResponse
from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.contrib.sessions.models import Session
from django.db import transaction
from django.http import HttpRequest, HttpResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django_utils_lib.auth import EmailBasedUserManager
from ninja import Field, ModelSchema, NinjaAPI, Schema
from ninja.errors import HttpError
from ninja.orm import create_schema
from ninja.pagination import paginate
from ninja.security import django_auth
from ninja.throttling import AnonRateThrottle, AuthRateThrottle
from pydantic import UUID4, PastDate, StringConstraints

from common.auth import get_session_details, parse_auth_response
from common.filters_and_permissions import AccessGuard, GenericForbiddenError, get_user_from_request
from common.models import (
    Clinic,
    Device,
    FullReport,
    LogEntry,
    MobileAppProfile,
    PatientSymptom,
    RecordingStudy,
    SampleData,
    SampleDataType,
    SexAtBirthType,
    User,
    UserClinicMappings,
)
from common.notifications import (
    notify_clinic_admins_of_new_patient,
    notify_clinic_admins_of_report_generation,
)
from common.processing.heartkey import B_SECUR_HEARTKEY_API_BASE, get_heartkey_api_instance
from common.schema import (
    AuthenticationResponseSchema,
    DeviceCreateSchema,
    DeviceSchema,
    LogEntryCreateSchema,
    MobileAppProfileSchema,
    PatientSymptomUploadSchema,
    RecordingStudySchema,
    SampleDataUploadSchema,
    SchemaWithTrimmedWhitespace,
    SessionDetails,
    UserSchemaGET,
)
from common.utils import pulsetape_ecg_data_to_heartkey
from vendored import heartkey_schema as HeartKey

logger = logging.getLogger("api")
DEFAULT_RECORDING_DURATION_HOURS = 14 * 24 * 60

api = NinjaAPI(
    throttle=[
        # Note: Almost all routes are authed / where this doesn't apply
        AnonRateThrottle("20/m"),
        # We need this to be sufficiently high to handle bulk sync requests
        AuthRateThrottle("100/s"),
    ]
)


def ninja_reverse(name: str):
    """

    See: https://django-ninja.dev/guides/urls/
    """
    return reverse(f"api-1.0.0:{name}")


def call_allauth_view_as_app(view: type[HeadlessAPIView], request: HttpRequest):
    response = view.as_api_view(client=Client.APP)(request)
    return cast(HttpResponse, response)


class MobileRegistrationRequest(SchemaWithTrimmedWhitespace):
    email: str
    phone_number: Optional[str] = None
    first_name: Annotated[str, StringConstraints(min_length=1)]
    last_name: Annotated[str, StringConstraints(min_length=1)]
    date_of_birth: PastDate
    sex_at_birth: SexAtBirthType
    phone_name_or_id: str


class MobileRegistrationResponse(Schema):
    user_id: UUID4
    user: UserSchemaGET
    mobile_app_profile: MobileAppProfileSchema
    session: SessionDetails


@api.post(
    "/mobile/registration",
    auth=None,
    response={HTTPStatus.CREATED: MobileRegistrationResponse},
    url_name="mobile_registration",
)
def mobile_registration(request: HttpRequest, data: MobileRegistrationRequest):
    """
    For new mobile app users to register / sign up
    """
    user_manager = cast(EmailBasedUserManager, User.objects)
    email = user_manager.normalize_email(data.email)

    # Check for an existing user and use generic validation error if it is found
    existing_user = get_user_model().objects.filter(email__iexact=email).first()
    if existing_user:
        # TODO: We should trigger a nicely formatted email at this point, and remind
        # the user that they already have an account, optimally with a deep-link
        # to the login page
        raise HttpError(
            message="Invalid registration details",
            status_code=HTTPStatus.BAD_REQUEST,
        )

    user = get_user_model().objects.create(
        email=email,
        phone_number=data.phone_number,
        first_name=data.first_name,
        last_name=data.last_name,
        date_of_birth=data.date_of_birth,
        sex_at_birth=data.sex_at_birth,
        password=make_password(None),
        is_active=True,
    )
    # This essentially disables non-mobile logins, until the user creates a full account
    user.set_unusable_password()
    user.save()
    # Since this is the registration workflow, and user was just created above,
    # we can assume that we are creating the very first profile
    mobile_app_profile = MobileAppProfile.objects.create(
        user=user, phone_name_or_id=data.phone_name_or_id
    )

    LoginCodeVerificationProcess.initiate(request=request, user=user, email=email)
    session_key = allauth_headless_app_settings.TOKEN_STRATEGY.create_session_token(request)

    session = request.session
    assert session.session_key is not None
    assert session.session_key == session_key
    session_details = SessionDetails(
        session_key=session.session_key, expires_at=session.get_expiry_date()
    )

    return HTTPStatus.CREATED, MobileRegistrationResponse(
        user_id=cast(User, user).id,
        user=UserSchemaGET.from_orm(user),
        mobile_app_profile=MobileAppProfileSchema.from_orm(mobile_app_profile),
        session=session_details,
    )


class DeviceRegistrationSchema(Schema):
    mobile_app_profile_id: UUID4
    device: DeviceCreateSchema


class DeviceRegistrationResponseSchema(Schema):
    mobile_app_profile: MobileAppProfileSchema
    device: DeviceSchema
    recording_study: RecordingStudySchema


def get_configured_duration_in_hours_for_user(user: User) -> float:
    clinic_duration = (
        Clinic.objects.filter(userclinicmappings__user=user, disabled=False)
        .order_by("-modified_date")
        .values_list("configured_session_duration_in_hours", flat=True)
        .first()
    )
    if clinic_duration is None:
        return DEFAULT_RECORDING_DURATION_HOURS
    return clinic_duration


@api.post(
    "/mobile/device_registration",
    auth=[x_session_token_auth],
    response={HTTPStatus.CREATED: DeviceRegistrationResponseSchema},
    url_name="device_registration",
)
def register_device_to_profile(
    request: HttpRequest, data: DeviceRegistrationSchema
) -> DeviceRegistrationResponseSchema:
    mobile_app_profile = MobileAppProfile.objects.get(id=data.mobile_app_profile_id)
    if AccessGuard(request).get_permissions(mobile_app_profile).write is False:
        raise GenericForbiddenError()
    device_registration_details = data.device
    configured_session_duration_in_hours = get_configured_duration_in_hours_for_user(
        mobile_app_profile.user
    )
    device, _is_new_device_registration = Device.objects.update_or_create(
        mobile_app_profile=mobile_app_profile,
        device_id_hex=device_registration_details.device_id_hex,
        defaults={
            **device_registration_details.model_dump(),
            "configured_session_duration_in_hours": configured_session_duration_in_hours,
        },
    )

    # Reuse currently active study (if any), otherwise create a new one.
    # We cannot use get_or_create(device=device) because multiple ended studies
    # are expected over time.
    recording_study = (
        RecordingStudy.objects.filter(device=device, ended_at__isnull=True)
        .order_by("-started_at")
        .first()
    )
    if recording_study is None:
        recording_study = RecordingStudy.objects.create(device=device, started_at=datetime.now())

    return DeviceRegistrationResponseSchema(
        mobile_app_profile=MobileAppProfileSchema.from_orm(mobile_app_profile),
        device=DeviceSchema.from_orm(device),
        recording_study=RecordingStudySchema.from_orm(recording_study),
    )


class MobileLoginWithOTPRequest(Schema):
    code: str


class MobileLoginWithOTPResponse(Schema):
    auth: AuthenticationResponseSchema
    user: UserSchemaGET
    session: SessionDetails


@api.post(
    "/mobile/login",
    auth=None,
    response=MobileLoginWithOTPResponse,
    url_name="mobile_login",
)
def mobile_login(
    request: HttpRequest, data: MobileLoginWithOTPRequest
) -> MobileLoginWithOTPResponse | HeadlessErrorResponse:
    """
    Performs a login for the given user, via an OTP code

    Note that this returns a new session token / key
    """
    try:
        session = get_session_details(request)
    except (AssertionError, Session.DoesNotExist):
        raise HttpError(
            status_code=HTTPStatus.UNAUTHORIZED,
            message="Session expired. Please request a new login code and try again.",
        )
    response = call_allauth_view_as_app(HeadlessConfirmLoginCodeView, request)
    auth_response = parse_auth_response(response)
    if not isinstance(auth_response, AuthenticationResponseSchema):
        return auth_response
    new_session_token = auth_response.meta.session_token
    assert new_session_token != session.session_key
    session = get_session_details(new_session_token)
    user = UserSchemaGET.from_orm(User.objects.get(id=auth_response.data.user.id))
    return MobileLoginWithOTPResponse(auth=auth_response, user=user, session=session)


@api.delete("/mobile/auth/session", auth=[x_session_token_auth])
def mobile_logout(request: HttpRequest):
    """
    This is a modified version of the built-in SessionView.delete method,
    since allauth returns an UNAUTHORIZED response regardless of success, which
    isn't very helpful
    """
    response = call_allauth_view_as_app(HeadlessSessionView, request)
    response.status_code = HTTPStatus.GONE
    return response


@api.get("/mobile/auth/session", auth=[x_session_token_auth])
def mobile_session(request: HttpRequest):
    return call_allauth_view_as_app(HeadlessSessionView, request)


class MobileMeInfoSchema(Schema):
    user: UserSchemaGET
    # Right now, we only allow one-to-one user<->mobile_profile
    mobile_app_profile: MobileAppProfileSchema
    # There should only ever be a single (active) study at a time
    recording_study: Optional[RecordingStudySchema]


@api.get(
    "/mobile/me",
    auth=[x_session_token_auth],
    url_name="mobile_me_info",
    response=MobileMeInfoSchema,
)
def mobile_me_info(request: HttpRequest) -> MobileMeInfoSchema:
    user = get_user_from_request(request)
    mobile_app_profile_obj, _created = MobileAppProfile.objects.get_or_create(
        user=user,
        defaults={"phone_name_or_id": request.headers.get("User-Agent", "Unknown Device")},
    )
    recording_study = (
        RecordingStudy.objects.filter(device__mobile_app_profile__user=user)
        .order_by("-started_at")
        .first()
    )
    return MobileMeInfoSchema(
        user=UserSchemaGET.from_orm(user),
        mobile_app_profile=MobileAppProfileSchema.from_orm(mobile_app_profile_obj),
        recording_study=RecordingStudySchema.from_orm(recording_study) if recording_study else None,
    )


# only a small subset of user data is configurable from the mobile app / patient side
class MobileUserUpdateSchema(Schema):
    # These are technically not optional, but are optional in request since this is a PATCH
    phone_number: Optional[str] = Field(default=None, min_length=10)
    first_name: Optional[str] = Field(default=None, min_length=2)
    last_name: Optional[str] = Field(default=None, min_length=2)
    clinic_codes: List[str]


@api.patch("/mobile/user", auth=[x_session_token_auth], url_name="mobile_user_edit")
def mobile_user_edit(request: HttpRequest, data: MobileUserUpdateSchema):
    user = get_user_from_request(request)
    mobile_user_record = User.objects.get(id=user.id)

    for key, val in data:
        if val is None:
            continue
        if key == "clinic_codes":
            continue
        setattr(mobile_user_record, key, val)
    mobile_user_record.save()

    newly_enrolled_clinics: list[Clinic] = []
    for clinic_code in data.clinic_codes:
        clinic = Clinic.objects.filter(clinic_code=clinic_code).first()
        if not clinic:
            raise HttpError(
                message=f"Clinic with code {clinic_code} does not exist!",
                status_code=HTTPStatus.BAD_REQUEST,
            )
        _mapping, created = UserClinicMappings.objects.get_or_create(
            user=mobile_user_record, clinic=clinic
        )
        if created:
            newly_enrolled_clinics.append(clinic)

    # Remove any mappings that should no longer exist
    UserClinicMappings.objects.filter(user=mobile_user_record).exclude(
        clinic__clinic_code__in=data.clinic_codes
    ).delete()

    notify_clinic_admins_of_new_patient(
        patient=mobile_user_record,
        newly_enrolled_clinics=newly_enrolled_clinics,
    )

    return HTTPStatus.OK, "User updated"


@api.get(
    "/clinic-search",
    response=List[Annotated[Type[ModelSchema], create_schema(Clinic)]],
    auth=[x_session_token_auth, django_auth],
    url_name="clinic_search",
)
@paginate
def clinic_search(
    request: HttpRequest,
    zipcode: Optional[str] = None,
    name: Optional[str] = None,
    clinic_code: Optional[str] = None,
):
    if not zipcode and not name and not clinic_code:
        raise HttpError(
            message="zipcode or name must be supplied", status_code=HTTPStatus.BAD_REQUEST
        )
    query = Clinic.objects.all()
    if zipcode:
        query = query.filter(zipcode__startswith=zipcode)
    if name:
        query = query.filter(name__icontains=name)
    if clinic_code:
        query = query.filter(clinic_code__iexact=clinic_code)
    return list(query)


class MobileProfileCreationRequest(Schema):
    phone_name_or_id: str


@api.post(
    "/mobile/profile",
    auth=[x_session_token_auth],
    url_name="mobile_profile_get_or_create",
    response=MobileAppProfileSchema,
)
def mobile_profile_get_or_create(
    request: HttpRequest, data: MobileProfileCreationRequest
) -> MobileAppProfileSchema:
    user = get_user_from_request(request)
    profile, created = MobileAppProfile.objects.get_or_create(
        user=user, phone_name_or_id=data.phone_name_or_id
    )
    return MobileAppProfileSchema.from_orm(profile)


@api.get(
    "/mobile/profile",
    auth=[x_session_token_auth],
    url_name="mobile_profile_list",
    response=List[MobileAppProfileSchema],
)
def mobile_profile_list(request: HttpRequest) -> List[MobileAppProfileSchema]:
    user = get_user_from_request(request)
    return [
        MobileAppProfileSchema.from_orm(profile)
        for profile in MobileAppProfile.objects.filter(user=user)
    ]


@api.get(
    "/mobile/latest_study",
    auth=[x_session_token_auth],
    url_name="mobile_latest_study_get",
    response=RecordingStudySchema,
)
def mobile_latest_study(request: HttpRequest, device_id: UUID4) -> RecordingStudySchema:
    device = get_object_or_404(Device, id=device_id)
    if AccessGuard(request).get_permissions(device).read is False:
        raise GenericForbiddenError()
    latest_study = RecordingStudy.objects.filter(device=device).order_by("-started_at").first()
    if not latest_study:
        raise HttpError(
            message="No active or previous study found for this device",
            status_code=HTTPStatus.NOT_FOUND,
        )
    return RecordingStudySchema.from_orm(latest_study)


class FilterByDeviceRequest(Schema):
    device_id: UUID4


@api.post(
    "/mobile/active_study",
    auth=[x_session_token_auth],
    url_name="mobile_active_study_get_or_create",
    response=RecordingStudySchema,
)
def mobile_active_study_get_or_create(
    request: HttpRequest, data: FilterByDeviceRequest
) -> RecordingStudySchema:
    device = get_object_or_404(Device, id=data.device_id)
    if AccessGuard(request).get_permissions(device).write is False:
        raise GenericForbiddenError()
    active_study = RecordingStudy.objects.filter(device=device, ended_at__isnull=True).first()

    if active_study:
        return RecordingStudySchema.from_orm(active_study)

    active_study = RecordingStudy.objects.create(device=device, started_at=datetime.now())
    return RecordingStudySchema.from_orm(active_study)


@api.post(
    "/mobile/end_study",
    auth=[x_session_token_auth],
    url_name="mobile_end_study",
    response=RecordingStudySchema,
)
def mobile_end_study(request: HttpRequest, data: FilterByDeviceRequest) -> RecordingStudySchema:
    device = get_object_or_404(Device, id=data.device_id)
    if AccessGuard(request).get_permissions(device).write is False:
        raise GenericForbiddenError()
    active_or_ended_study = (
        RecordingStudy.objects.filter(device=device).order_by("-started_at").first()
    )
    if not active_or_ended_study:
        raise HttpError(
            status_code=HTTPStatus.BAD_REQUEST, message="There is no existing study to end"
        )
    if active_or_ended_study.ended_at is not None:
        return RecordingStudySchema.from_orm(active_or_ended_study)

    active_or_ended_study.ended_at = datetime.now()
    active_or_ended_study.save()
    return RecordingStudySchema.from_orm(active_or_ended_study)


class MobileBulkSyncRequest(Schema):
    mobile_profile_id: UUID4
    sample_data: Optional[List[SampleDataUploadSchema]] = None
    symptoms: Optional[List[PatientSymptomUploadSchema]] = None


type ServerSyncMap = Dict[str, str]
"""
A mapping of server-side IDs for the created sample records, to the sync IDs
provided by the mobile app client
"""


class SyncMapsSchema(Schema):
    samples: ServerSyncMap
    symptoms: ServerSyncMap


class MobileBulkSyncResponse(Schema):
    sync_maps: SyncMapsSchema


@api.post(
    "/mobile/bulk-sync",
    auth=[x_session_token_auth],
    url_name="mobile_bulk_sync",
    response=MobileBulkSyncResponse,
)
@transaction.atomic()
def mobile_sync(request: HttpRequest, data: MobileBulkSyncRequest) -> MobileBulkSyncResponse:
    """
    This endpoint is for the mobile app to bulk sync data with the backend,
    primarily in the form of the raw sample data acquired from sensors
    """
    # Verify the mobile profile belongs to the authenticated user
    mobile_profile = get_object_or_404(MobileAppProfile, id=data.mobile_profile_id)
    ag = AccessGuard(request)
    if ag.get_permissions(mobile_profile).write is False:
        raise GenericForbiddenError()

    # Collect all referenced study IDs and verify the user has access to each
    referenced_study_ids = set()
    for sample_record in data.sample_data or []:
        referenced_study_ids.add(sample_record.study_id)
    for study_record in data.symptoms or []:
        referenced_study_ids.add(study_record.study_id)

    accessible_studies = ag.get_recording_studies()
    for study_id in referenced_study_ids:
        if not accessible_studies.filter(id=study_id).exists():
            raise GenericForbiddenError()

    samples_sync_map: ServerSyncMap = {}
    symptoms_sync_map: ServerSyncMap = {}

    sorted_sample_records = sorted((data.sample_data or []), key=lambda x: x.sample_id_start)

    for _sample_record in sorted_sample_records:
        created_sample_record = SampleData.objects.create(**_sample_record.model_dump())
        created_sample_record.append_to_study()
        samples_sync_map[str(created_sample_record.id)] = str(created_sample_record.sync_id)

    for _symptom_record in data.symptoms or []:
        symptom_record = _symptom_record.model_dump()
        sync_id = symptom_record.pop("sync_id")

        # Explicit get-or-create to safely handle sync_id collisions across users.
        # select_for_update() prevents races between concurrent syncs of the same
        # sync_id (e.g., mobile app retry after timeout).
        existing = PatientSymptom.objects.filter(sync_id=sync_id).select_for_update().first()

        if existing is not None:
            # sync_id exists — verify the caller owns the associated study
            if not accessible_studies.filter(id=existing.study_id).exists():  # pyright: ignore[reportAttributeAccessIssue]
                raise GenericForbiddenError()
            for key, value in symptom_record.items():
                setattr(existing, key, value)
            existing.save()
            symptom_obj = existing
        else:
            symptom_obj = PatientSymptom.objects.create(sync_id=sync_id, **symptom_record)

        symptoms_sync_map[str(symptom_obj.id)] = str(symptom_obj.sync_id)

    return MobileBulkSyncResponse(
        sync_maps=SyncMapsSchema(samples=samples_sync_map, symptoms=symptoms_sync_map)
    )


class ECGSignalQualityCheckRequest(Schema):
    raw_samples_in_mv: List[float]


class ECGSignalQualityCheckResponse(Schema):
    verdict: Literal["PASS", "FAIL"]
    burdens: HeartKey.Burdens


@api.post(
    "/processing/ecg-signal-quality-check",
    auth=[x_session_token_auth, django_auth],
    response=ECGSignalQualityCheckResponse,
)
def mobile_ecg_signal_quality_check(
    request: HttpRequest, data: ECGSignalQualityCheckRequest
) -> ECGSignalQualityCheckResponse:
    heartkey_encoded_samples = HeartKey.RawDataSamples(
        data=data.raw_samples_in_mv, dataFormat="MILLIVOLTS"
    )
    heartkey_api = get_heartkey_api_instance()
    results = heartkey_api.get_signal_processing_results(
        HeartKey.RawSignal(
            rawEcgSamples=heartkey_encoded_samples,
            hardwareConfig=HeartKey.HardwareConfig(ecgLeadConfig="LEAD_I", samplingFrequency=400),
        )
    )
    assert (
        "sigQualityInfo" in results
        and results["sigQualityInfo"] is not None
        and "burdens" in results["sigQualityInfo"]
    )
    burdens = results["sigQualityInfo"]["burdens"]
    assert burdens is not None
    return ECGSignalQualityCheckResponse(
        verdict="PASS" if "HIGH" in burdens and burdens["HIGH"] > 0.8 else "FAIL",
        burdens=burdens,
    )


HEARTKEY_PROXY_ALLOWED_PATH_PREFIX = "api/"
HEARTKEY_PROXY_PASSPHRASE_HASH = "f1d48c3696a155bedbdc76e559c6dade7123d3b01d22a6edcec8aad9c641f091"


@api.api_operation(
    ["GET", "POST"],
    "/heartkey/{path:subpath}",
    # WARNING / TODO: This endpoint is only available in DEV mode, but
    # even so, we should ideally rip it out before v1.0
    auth=None,
    url_name="heartkey_proxy",
    include_in_schema=False,
)
def heartkey_proxy(request: HttpRequest, subpath: str) -> HttpResponse:
    """
    Proxies requests to HeartKey, injecting the server-side
    OAuth token so callers never need HeartKey credentials.
    """
    if settings.RUNTIME_ENV != "dev":
        raise HttpError(
            status_code=HTTPStatus.FORBIDDEN,
            message="Use of this endpoint is forbidden outside of dev mode",
        )
    passphrase = request.headers.get("X-Heartkey-Passphrase", "")
    passphrase_hash = hashlib.sha256(passphrase.encode()).hexdigest()
    if passphrase_hash != HEARTKEY_PROXY_PASSPHRASE_HASH:
        raise HttpError(
            status_code=HTTPStatus.FORBIDDEN,
            message="Invalid or missing passphrase",
        )
    if not subpath.startswith(HEARTKEY_PROXY_ALLOWED_PATH_PREFIX):
        raise HttpError(
            status_code=HTTPStatus.BAD_REQUEST,
            message=f"Path must start with '{HEARTKEY_PROXY_ALLOWED_PATH_PREFIX}'",
        )

    heartkey = get_heartkey_api_instance()
    target_url = f"{B_SECUR_HEARTKEY_API_BASE}/{subpath}"

    upstream_headers = {**heartkey.get_auth_headers()}
    if request.content_type:
        upstream_headers["Content-Type"] = request.content_type

    # request.method is guaranteed non-None by Django Ninja's routing,
    # but the type stubs say Optional[str]
    assert request.method is not None
    upstream_response = requests.request(
        method=request.method,
        url=target_url,
        headers=upstream_headers,
        params=request.GET.dict(),
        data=request.body if request.method == "POST" else None,
    )

    return HttpResponse(
        content=upstream_response.content,
        status=upstream_response.status_code,
        content_type=upstream_response.headers.get("Content-Type", "application/json"),
    )


class RequestWithStudyID(Schema):
    recording_study_id: UUID4


class GetArrhythmiaResultsResponse(Schema):
    raw_results: HeartKey.ArrhythmiaAnalysisInfo


@api.post(
    "/processing/get_arrhythmia_results",
    auth=[x_session_token_auth, django_auth],
    response=GetArrhythmiaResultsResponse,
)
def generate_report_data(
    request: HttpRequest, data: RequestWithStudyID
) -> GetArrhythmiaResultsResponse:
    heartkey_api = get_heartkey_api_instance()
    study = get_object_or_404(RecordingStudy, id=data.recording_study_id)
    if AccessGuard(request).get_permissions(study).read is False:
        raise GenericForbiddenError()

    # Retrieve all ECG sample data associated with the study
    ecg_samples = list(
        SampleData.objects.filter(study=study, sample_type=SampleDataType.ECG).order_by(
            "sample_id_start"
        )
    )

    if not ecg_samples:
        raise HttpError(
            message="No ECG data found for this study",
            status_code=HTTPStatus.NOT_FOUND,
        )

    sample_rate = ecg_samples[0].sample_rate_in_hertz

    # Construct the HeartKey API payload
    heartkey_encoded_samples = pulsetape_ecg_data_to_heartkey(ecg_samples)

    raw_signal_payload = HeartKey.RawSignal(
        rawEcgSamples=heartkey_encoded_samples,
        hardwareConfig=HeartKey.HardwareConfig(
            ecgLeadConfig="LEAD_I", samplingFrequency=sample_rate or 400
        ),
    )

    # Get arrhythmia analysis results from HeartKey API
    raw_results = heartkey_api.get_arrhythmia_results(raw_signal_payload)

    # Validate and return the response through Pydantic
    return GetArrhythmiaResultsResponse(raw_results=raw_results)


class ReportGenerationAcceptedResponse(Schema):
    report_id: UUID4


@api.post(
    "/processing/generate_adhoc_report",
    auth=[x_session_token_auth, django_auth],
    response=ReportGenerationAcceptedResponse,
    url_name="generate_adhoc_report",
)
def generate_adhoc_report(
    request: HttpRequest, data: RequestWithStudyID
) -> ReportGenerationAcceptedResponse:
    """
    Generates an ad-hoc report, which can be run while a recording is still on-going,
    and before all data has been collected.

    Should only be possible if the clinic has enabled this feature (er_usage_enabled).
    """
    # Future pipeline will be to:
    # - Render report view, and capture PDF with playwright (or other chrome derivative)
    # - Save PDF and report metadata to system
    # - Trigger notifications as necessary

    ag = AccessGuard(request)
    if not ag.user.is_active:
        raise GenericForbiddenError()

    study = get_object_or_404(RecordingStudy, id=data.recording_study_id)
    if ag.get_permissions(study).read is False:
        raise GenericForbiddenError()

    if study.device.er_mode_disabled:
        raise HttpError(
            status_code=HTTPStatus.BAD_REQUEST,
            message="ER mode is disabled on this device",
        )

    # At least one of the user's non-disabled clinics must have er_usage_enabled
    eligible_clinics = UserClinicMappings.objects.filter(
        user=ag.user,
        clinic__disabled=False,
        clinic__er_usage_enabled=True,
    )
    if not eligible_clinics.exists():
        raise HttpError(
            status_code=HTTPStatus.FORBIDDEN,
            message="No associated clinic has ad-hoc reporting enabled",
        )

    raise NotImplementedError()


@api.post(
    "/processing/generate_final_report",
    auth=[x_session_token_auth, django_auth],
    response=ReportGenerationAcceptedResponse,
    url_name="generate_final_report",
)
def generate_final_report(
    request: HttpRequest, data: RequestWithStudyID
) -> ReportGenerationAcceptedResponse:
    """
    Generates a "final" report, which can only be done once the recording has
    been stopped and the study finalized.

    Should pass data to a 3rd party platform for processing and report generation (MDDS)
    """
    # Future pipeline will be:
    # - Combine all study data into payload for 3rd party service
    # - Send data off
    # - IF service supports it (TBD), provide 3rd party with webhook so we can
    #   be informed when the report is ready. However, final report will not
    #   flow directly back through our platform

    ag = AccessGuard(request)
    if not ag.user.is_active:
        raise GenericForbiddenError()

    study = get_object_or_404(RecordingStudy, id=data.recording_study_id)
    if ag.get_permissions(study).read is False:
        raise GenericForbiddenError()

    if FullReport.objects.filter(study=study).exists():
        raise HttpError(
            status_code=HTTPStatus.BAD_REQUEST,
            message="A final report has already been generated for this study",
        )

    patient = study.device.mobile_app_profile.user
    has_active_clinic = UserClinicMappings.objects.filter(
        user=patient,
        clinic__disabled=False,
    ).exists()
    if not has_active_clinic:
        raise HttpError(
            status_code=HTTPStatus.BAD_REQUEST,
            message="Patient has no active clinic assignment",
        )

    report = FullReport.objects.create(study=study)
    notify_clinic_admins_of_report_generation(patient=patient, study=study)

    return ReportGenerationAcceptedResponse(report_id=report.id)


class HealthCheckResponse(Schema):
    status: str


@api.get(
    "/health-check",
    auth=None,
    response=HealthCheckResponse,
    url_name="health_check",
)
def health_check(request: HttpRequest) -> HealthCheckResponse:
    """
    Health check endpoint that returns the current server time
    """
    return HealthCheckResponse(status="ok")


class CreatedLogEntryResponse(Schema):
    id: UUID4


@api.post(
    "/public-log",
    auth=None,
    url_name="log_public",
    response={HTTPStatus.CREATED: CreatedLogEntryResponse},
)
def create_central_log_entry_public(
    request: HttpRequest, data: LogEntryCreateSchema
) -> Tuple[HTTPStatus, CreatedLogEntryResponse]:
    if data.mobile_app_profile_id is not None:
        raise HttpError(
            message="Public logging endpoint does not permit specifying mobile profile",
            status_code=HTTPStatus.BAD_REQUEST,
        )
    log_entry = LogEntry.objects.create(**data.model_dump())
    return HTTPStatus.CREATED, CreatedLogEntryResponse(id=log_entry.id)


@api.post(
    "/log",
    auth=[x_session_token_auth, django_auth],
    url_name="log_authed",
    response={HTTPStatus.CREATED: CreatedLogEntryResponse},
)
def create_central_log_entry(
    request: HttpRequest, data: LogEntryCreateSchema
) -> Tuple[HTTPStatus, CreatedLogEntryResponse]:
    user = get_user_from_request(request)

    mobile_app_profile: Optional[MobileAppProfile] = None
    if data.mobile_app_profile_id:
        mobile_app_profile = get_object_or_404(
            MobileAppProfile, id=data.mobile_app_profile_id, user=user
        )

    props_from_request = data.model_dump(exclude={"user_email", "mobile_app_profile_id"})
    log_entry = LogEntry.objects.create(
        **{"user_email": user.email, "mobile_app_profile": mobile_app_profile, **props_from_request}
    )
    return HTTPStatus.CREATED, CreatedLogEntryResponse(id=log_entry.id)
