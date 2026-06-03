import logging
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any

from django.contrib.auth.models import AnonymousUser
from django.db.models import QuerySet
from django.db.models.query import EmptyQuerySet
from django.http import HttpRequest
from ninja.errors import HttpError

from common.models import (
    Clinic,
    Device,
    LogEntry,
    MobileAppProfile,
    PatientSymptom,
    RecordingStudy,
    SampleData,
    User,
    UserClinicMappings,
)

logger = logging.getLogger("filters_and_perms")


class GenericForbiddenError(HttpError):
    def __init__(self) -> None:
        super().__init__(
            status_code=HTTPStatus.FORBIDDEN,
            message="You are not authorized to access this resource",
        )


def get_user_from_request(request: HttpRequest) -> User:
    """
    Type-guard + runtime check to make sure `request.user` is a true User (not anon)
    """
    if not isinstance(request.user, User):
        # Try to retrieve from allauth, since the x-session middleware can be glitchy
        # see https://github.com/pennersr/django-allauth/issues/3981
        allauth_user = getattr(request, "auth", None)
        if allauth_user and isinstance(allauth_user, User):
            return allauth_user
        raise GenericForbiddenError()
    return request.user


@dataclass
class Permissions:
    read: bool
    write: bool
    delete: bool


class AccessGuard:
    request: HttpRequest
    user: User | AnonymousUser
    authed_user: None | User
    # DANGEROUS: If true, means that the user should have unfettered / unfiltered access to
    # everything (e.g., because they are a superuser)
    unrestricted_access: bool

    def __init__(self, request: HttpRequest) -> None:
        self.request = request
        try:
            self.user = get_user_from_request(request)
            self.authed_user = self.user
        except GenericForbiddenError:
            self.user = AnonymousUser()
            self.authed_user = None
        # Both of these are really just aliases for easier readability
        self.unrestricted_access = self.user.is_superuser
        self.is_clinic_admin = self.user.is_staff

    @property
    def ModelTypeToQuerySetGetter(self):
        return [
            [User, self.get_users],
            [Clinic, self.get_clinics],
            [MobileAppProfile, self.get_mobile_app_profiles],
            [Device, self.get_devices],
            [RecordingStudy, self.get_recording_studies],
            [PatientSymptom, self.get_patient_symptoms],
            [SampleData, self.get_sample_data],
            [LogEntry, self.get_log_entries],
        ]

    def get_filtered_queryset(self, ModelType) -> QuerySet:
        for model_type, getter in self.ModelTypeToQuerySetGetter:
            if ModelType == model_type:
                return getter()
        logger.warning(
            "AccessGuard.get_filtered_queryset: Unhandled model "
            f"type {ModelType} for queryset filtering"
        )
        return ModelType.objects.none() if hasattr(ModelType, "objects") else QuerySet().none()

    def get_clinics(self) -> QuerySet[Clinic]:
        clinics = Clinic.objects
        if self.unrestricted_access is True:
            # Note: This also returns "disabled" / soft-deleted clinics
            return clinics.all()

        if not self.authed_user:
            return clinics.none()

        return clinics.filter(disabled=False, userclinicmappings__user=self.authed_user)

    def get_users(self) -> QuerySet[User]:
        users = User.objects
        if self.unrestricted_access is True:
            return users.all()

        return users.filter(userclinicmappings__clinic__in=self.get_clinics()).distinct()

    def get_devices(self) -> QuerySet[Device]:
        devices = Device.objects
        if self.unrestricted_access is True:
            return devices.all()

        if not self.authed_user:
            return devices.none()

        # Clinic admins should see all devices corresponding with any of their
        # assigned clinics
        if self.is_clinic_admin:
            return devices.filter(
                mobile_app_profile__user__userclinicmappings__clinic__in=self.get_clinics()
            ).distinct()

        # Regular users should only see their own devices
        return devices.filter(mobile_app_profile__user=self.authed_user).distinct()

    def get_mobile_app_profiles(self) -> QuerySet[MobileAppProfile]:
        mobile_app_profiles = MobileAppProfile.objects
        if self.unrestricted_access is True:
            return mobile_app_profiles.all()

        if not self.authed_user:
            return mobile_app_profiles.none()

        if self.is_clinic_admin:
            return mobile_app_profiles.filter(
                user__userclinicmappings__clinic__in=self.get_clinics()
            ).distinct()

        return mobile_app_profiles.filter(user=self.authed_user).distinct()

    def get_recording_studies(self) -> QuerySet[RecordingStudy]:
        recording_studies = RecordingStudy.objects

        if not self.authed_user:
            return recording_studies.none()

        if self.unrestricted_access is True:
            return recording_studies.all()

        if self.is_clinic_admin:
            # All studies associated with any clinics the admin is a member of
            return recording_studies.filter(
                device__mobile_app_profile__user__userclinicmappings__clinic__in=self.get_clinics()
            ).distinct()

        # Only studies for self
        return recording_studies.filter(
            device__mobile_app_profile__user=self.authed_user
        ).distinct()

    def get_patient_symptoms(self) -> QuerySet[PatientSymptom]:
        patient_symptoms = PatientSymptom.objects

        if not self.authed_user:
            return patient_symptoms.none()

        if self.unrestricted_access is True:
            return patient_symptoms.all()

        if self.is_clinic_admin:
            return patient_symptoms.filter(
                study__device__mobile_app_profile__user__userclinicmappings__clinic__in=self.get_clinics()
            ).distinct()

        return patient_symptoms.filter(
            study__device__mobile_app_profile__user=self.authed_user
        ).distinct()

    def get_sample_data(self) -> QuerySet[SampleData]:
        sample_data_records = SampleData.objects

        if not self.authed_user:
            return sample_data_records.none()

        if self.unrestricted_access is True:
            return sample_data_records.all()

        if self.is_clinic_admin:
            return sample_data_records.filter(
                study__device__mobile_app_profile__user__userclinicmappings__clinic__in=self.get_clinics()
            ).distinct()

        return sample_data_records.filter(
            study__device__mobile_app_profile__user=self.authed_user
        ).distinct()

    def get_log_entries(self) -> QuerySet[LogEntry]:
        if self.unrestricted_access is True:
            return LogEntry.objects.all()
        return LogEntry.objects.none()

    def get_permissions(self, obj: Any) -> Permissions:
        if self.unrestricted_access is True:
            return Permissions(read=True, write=True, delete=True)

        no_access = Permissions(read=False, write=False, delete=False)

        if not self.authed_user:
            return no_access

        if isinstance(obj, Clinic):
            if UserClinicMappings.objects.filter(user=self.authed_user, clinic=obj).exists():
                return Permissions(read=True, write=self.is_clinic_admin, delete=False)
            return no_access

        filtered_queryset: None | QuerySet[Any, Any] = self.get_filtered_queryset(type(obj))
        # Needed since you can't do bool coercion with model-less empty query sets
        filtered_queryset = (
            None if isinstance(filtered_queryset, EmptyQuerySet) else filtered_queryset
        )

        # For these model types, you should be edit to your OWN instance, or if a clinic admin,
        # any instance associated with your clinic(s)
        if isinstance(obj, (User, Device, MobileAppProfile, PatientSymptom)):
            if filtered_queryset and filtered_queryset.filter(id=obj.id).exists():
                return Permissions(read=True, write=True, delete=self.is_clinic_admin)
            return no_access

        # For any other remaining model type, the general rule is that an instance is readable if it
        # is in the filtered querylist, and editable if it is in the list AND the user is a
        # clinic admin
        if filtered_queryset and filtered_queryset.filter(id=obj.id).exists():
            return Permissions(read=True, write=self.is_clinic_admin, delete=self.is_clinic_admin)

        return no_access

    def get_patients(self) -> QuerySet[User]:
        # We are defining patients as those with a mobile app profile
        patients = User.objects.filter(mobileappprofile__isnull=False)
        if self.unrestricted_access is True:
            return patients.all()

        if not self.authed_user:
            return patients.none()

        # If this request is originating from a patient / non-clinic-admin, restrict
        # to just their own user
        if not self.is_clinic_admin:
            return patients.filter(id=self.authed_user.id)

        # Else, grant access to all patients associated with accessible clinics
        return patients.filter(userclinicmappings__clinic__in=self.get_clinics()).distinct()
