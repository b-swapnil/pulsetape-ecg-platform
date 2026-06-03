import datetime
from typing import Dict, List, Literal, Optional, TypeVar

from ninja import ModelSchema, Schema
from pydantic import UUID4, ConfigDict

from common.models import Clinic, Device, PatientSymptom, SampleData, User

CommonFieldsExcludedOnCreate = ["id", "created_date", "modified_date"]


class SchemaWithTrimmedWhitespace(Schema):
    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)


class ClinicSchema(ModelSchema):
    class Meta:
        model = Clinic
        fields = "__all__"


class UserSchema(ModelSchema):
    id: UUID4

    class Meta:
        model = User
        exclude = ["password"]


class UserSchemaGET(ModelSchema):
    id: UUID4
    email: str
    clinics: List[ClinicSchema]

    @staticmethod
    def resolve_clinics(obj: UserSchema | Dict):
        if isinstance(obj, Dict):
            return obj["clinics"]
        return Clinic.objects.filter(userclinicmappings__user_id=obj.id)

    class Meta:
        model = User
        exclude = ["password"]


class SessionDetails(Schema):
    """
    A subset of details associated with a Django session, for use with the frontend / mobile app
    """

    session_key: str
    expires_at: datetime.datetime


class AllAuthUserSchema(Schema):
    """
    User data that `django-allauth` usually injects into authenticated middleware
    """

    id: UUID4
    display: str
    email: str
    has_usable_password: bool


class AllAuthMethodSchema(Schema):
    """
    Authentication methods, as defined in `django-allauth`
    """

    method: Literal["password", "socialaccount", "mfa", "code"]
    at: float
    email: str


class AuthenticationResponseBodySchema(Schema):
    """
    Based on AuthenticationResponse + BaseAuthenticationResponse

    See allauth.headless.base.response.py::BaseAuthenticationResponse
    """

    user: AllAuthUserSchema
    methods: List[AllAuthMethodSchema]


BodySchema = TypeVar("BodySchema", bound=Schema, covariant=True)


class AuthenticationResponseMeta(Schema):
    is_authenticated: bool
    session_token: str


class AuthenticationResponseSchema(Schema):
    status: int
    data: AuthenticationResponseBodySchema
    meta: AuthenticationResponseMeta


class DeviceSchema(ModelSchema):
    mobile_app_profile_id: UUID4

    class Meta:
        model = Device
        fields = "__all__"


class DeviceCreateSchema(ModelSchema):
    device_id_hex: str

    class Meta:
        model = Device
        exclude = [*CommonFieldsExcludedOnCreate, "mobile_app_profile"]


class MobileAppProfileSchema(Schema):
    id: UUID4
    user_id: UUID4
    phone_name_or_id: str


class RecordingStudySchema(Schema):
    id: UUID4
    started_at: datetime.datetime
    ended_at: Optional[datetime.datetime] = None


class PatientSymptomSchema(ModelSchema):
    class Meta:
        model = PatientSymptom
        fields = "__all__"


class PatientSymptomUploadSchema(ModelSchema):
    study_id: UUID4

    class Meta:
        model = PatientSymptom
        exclude = [*CommonFieldsExcludedOnCreate, "study"]


class SampleDataSchema(ModelSchema):
    class Meta:
        model = SampleData
        fields = "__all__"


class SampleDataUploadSchema(ModelSchema):
    sample_id_start: int
    study_id: UUID4

    class Meta:
        model = SampleData
        exclude = [*CommonFieldsExcludedOnCreate, "study"]


class CountsByBlockType(Schema):
    empty_block: int
    other: int


class ComputedSampleTrackingInfo(Schema):
    sample_id_start: int
    sample_id_end: int
    dropped_sample_count: CountsByBlockType
    observed_sample_count: int
    dropped_total_microseconds: CountsByBlockType
    observed_total_microseconds: int
    total_microseconds: int


class XYZVal(Schema):
    x: int
    y: int
    z: int


class StereoAudioVal(Schema):
    channel0: int
    channel1: int


class ContiguousSampleChunkECG(ComputedSampleTrackingInfo):
    samples: List[int]


class LogEntryCreateSchema(Schema):
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]
    message: str
    extra_details: Optional[str] = None
    user_email: Optional[str] = None
    mobile_app_profile_id: Optional[UUID4] = None
