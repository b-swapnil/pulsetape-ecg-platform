import json
import os
import re
import uuid
from dataclasses import dataclass
from typing import List, TypedDict, Union, cast

import h5py
import numpy as np
from django.conf import settings
from django.contrib import admin
from django.contrib.auth.models import AbstractUser
from django.contrib.postgres.fields import ArrayField
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models
from django_utils_lib.auth import EmailBasedUserManager
from simple_history.models import HistoricalRecords

from common.utils import RLEPackedArray, RunLengthEncoders


class SampleChunk(TypedDict):
    """
    This is a non-exhaustive typing for the encoded JSON held in `recorded_samples.chunks`
    """

    sample_id_start: int
    sample_id_end: int
    observedSampleRateHz: float
    samples: RLEPackedArray[Union[int, None]]


# This class is copied in from here: https://github.com/innolitics/django-utils-lib/blob/c4c0883db0ec87ec66186c2399d8a23dcf2006f9/django_utils_lib/models.py#L6-L29
# This is to avoid a bug with django-stubs + mypy not being able to follow /
# resolves the types from third-party libraries for base models
# See: https://github.com/typeddjango/django-stubs/issues/2341
class BaseModel(models.Model):
    """
    This is a useful "base model" to have all your other models inherit from

    It provides:

    - A UUID(4) backed "id" property, as the primary key
    - Timestamps (`created_date`, `modified_date`)
    - Enforcement of validation rules on save (which is not Django's default behavior)
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, unique=True, editable=False)

    # Timestamps
    created_date = models.DateTimeField(auto_now_add=True)
    modified_date = models.DateTimeField(auto_now=True)

    # Add history tracking for all models
    history = HistoricalRecords(inherit=True)

    # Run all validation checks on model save (which is not the default behavior of Django)
    def save(self, *args, **kwargs) -> None:
        self.full_clean()
        return super().save(*args, **kwargs)

    class Meta:
        abstract = True
        ordering = ["-modified_date"]


class SexAtBirthType(models.TextChoices):
    MALE = "M", "Male"
    FEMALE = "F", "Female"


class CustomEmailBasedUserManager(EmailBasedUserManager):
    @classmethod
    def normalize_email(cls, email: str | None) -> str:
        normalized = super().normalize_email(email)
        # Django allauth normalizes emails to lowercase before making comparisons,
        # but Django does not normalize to lowercase on save
        return normalized.lower()


class User(AbstractUser, BaseModel):
    """
    This, combined with the `AUTH_USER_MODEL` setting, "ejects" us out of the default Django user,
    so we can customize the behavior.
    """

    # These are overwriting the defaults in `AbstractUser` (which is why
    # the type: ignore is necessary)
    username = None  # type: ignore

    first_name = models.CharField(
        max_length=255, verbose_name="first name", blank=False, null=False
    )
    last_name = models.CharField(max_length=255, verbose_name="last name", blank=False, null=False)
    email = models.EmailField("email address", unique=True, blank=False)
    date_of_birth = models.DateField("date of birth", blank=True, null=True)
    sex_at_birth = models.CharField(
        max_length=255, choices=SexAtBirthType.choices, blank=True, null=True
    )
    phone_number = models.CharField(
        max_length=255, verbose_name="phone number", blank=True, null=True
    )

    USERNAME_FIELD = "email"
    # NOTE: Don't need to include `email` as required, since marking it
    # as the USERNAME_FIELD automatically requires it during validation
    REQUIRED_FIELDS = []

    # Use our custom user manager
    objects = CustomEmailBasedUserManager()  # type: ignore

    @property
    def only_has_patient_permissions(self):
        return not self.is_superuser and not self.is_staff

    @property
    def display_name(self):
        return self.get_full_name() or self.email

    def __str__(self):
        return self.display_name

    class Meta:
        ordering = ["-modified_date"]


class Clinic(BaseModel):
    """
    A clinic is a way to group users, permissions, recording sessions, and other
    pieces of data or authorization controls that should be logically grouped
    together based on whom is providing or receiving care
    """

    name = models.CharField(max_length=255)
    clinic_code = models.CharField(max_length=255, unique=True)
    zipcode = models.CharField(max_length=10, blank=True, null=True)
    er_usage_enabled = models.BooleanField(blank=False, null=False)
    configured_session_duration_in_hours = models.IntegerField(
        blank=False,
        null=False,
        default=14 * 24 * 60,
        validators=[MinValueValidator(1)],
    )
    # Functions as a soft-delete: Keeps all data in DB, but otherwise all data
    # is inaccessible except to support
    disabled = models.BooleanField(blank=False, null=False, default=False)

    def __str__(self):
        return f"{self.name} ({self.clinic_code})"

    class Meta:
        ordering = ["-modified_date"]
        unique_together = ["name", "zipcode"]


class UserClinicMappings(BaseModel):
    """
    Mapping between users and clinics

    SuperUsers do not need these mappings set, since they should have unrestricted access
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE)
    clinic = models.ForeignKey(Clinic, on_delete=models.CASCADE)

    class Meta:
        ordering = ["-modified_date"]
        unique_together = ["user", "clinic"]
        verbose_name = "User Clinic Mapping"
        verbose_name_plural = "User Clinic Mappings"


class MobileAppProfile(BaseModel):
    """
    A MobileAppProfile represents the relationship between a user and specific
    phone / mobile app installation they are using.
    """

    user = models.OneToOneField(User, on_delete=models.CASCADE)
    phone_name_or_id = models.TextField()

    class Meta:
        ordering = ["-modified_date"]
        unique_together = ["user", "phone_name_or_id"]

    @admin.display(description="Phone")
    def phone(self):
        return self.phone_name_or_id

    @admin.display(description="User")
    def user_name(self):
        return self.user.display_name


class Device(BaseModel):
    """
    The actual PulseTape hardware device (HMD), associated with our app
    """

    # Specific mobile app tied to device
    # TODO: We should change this to prevent deletion entirely
    mobile_app_profile = models.ForeignKey(MobileAppProfile, on_delete=models.CASCADE)
    # NOTE: On iOS, this is a randomly generated value for privacy
    ios_ble_uuid = models.CharField(max_length=255, blank=True, null=True)
    android_ble_mac = models.CharField(max_length=255, blank=True, null=True)
    display_name = models.CharField(max_length=255)
    device_id_hex = models.CharField(max_length=255)
    serial_number_base64 = models.TextField()
    manufacturer_data_base64 = models.TextField()
    fw_version = models.CharField(max_length=255)
    configured_session_duration_in_hours = models.IntegerField(
        blank=True,
        null=True,
        default=None,
        validators=[MinValueValidator(1)],
    )
    er_mode_disabled = models.BooleanField(blank=False, null=False)

    ecg_sample_rate_hz = models.FloatField(blank=False, null=False)
    """
    It is assumed that this is a constant value, the same across all studies and users - fixed at
    the time of manufacturing, making this field redundant. However, this is serving as a safeguard
    against any variation, final changes to the firmware, or if we need to support multiple devices
    in the future.
    """

    class Meta:
        ordering = ["-modified_date"]
        unique_together = ["mobile_app_profile", "device_id_hex"]

    def __str__(self) -> str:
        return f"HMD {self.device_id_hex}"


class RecordingStudy(BaseModel):
    """
    A recording study is the entire span of data collected over the lifecycle of
    the device, assuming it is only used with one patient, not reused, etc.
    """

    device = models.ForeignKey(Device, on_delete=models.CASCADE)
    sync_id = models.UUIDField(unique=True, blank=True, null=True)
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(blank=True, null=True)

    @property
    def ecg_hdf5_file_path(self) -> str:
        user_id = self.device.mobile_app_profile.user.id
        return os.path.join(
            settings.MEDIA_ROOT, "userdata", str(user_id), "studies", str(self.id), "ecg_data.h5"
        )

    def append_sample_chunks(self, data: List[SampleChunk]):
        pass

    def clean(self) -> None:
        super().clean()
        # Only allow ONE active (un-ended) study at a time
        if not self.ended_at:
            active_studies = RecordingStudy.objects.filter(
                device=self.device, ended_at__isnull=True
            )
            if self.id:
                active_studies = active_studies.exclude(id=self.id)
            if active_studies.exists():
                raise ValidationError("There is already an active (un-ended) study for this device")

    class Meta:
        ordering = ["-modified_date"]
        verbose_name = "Recording Study"
        verbose_name_plural = "Recording Studies"

    @property
    def display_name(self):
        patient_name = self.device.mobile_app_profile.user.get_full_name()
        study_tense = "ACTIVE" if not self.ended_at else "Ended"
        return f"Study ({study_tense}) ({patient_name})"


class PatientSymptomType(models.TextChoices):
    CHEST_PAIN = "CHEST_PAIN", "Chest Pain"
    FAINTING = "FAINTING", "Fainting"
    RACING_HEART = "RACING_HEART", "Racing Heart"
    SHORTNESS_OF_BREATH = "SHORTNESS_OF_BREATH", "Shortness of Breath"
    PALPITATIONS = "PALPITATIONS", "Palpitations"
    DIZZINESS = "DIZZINESS", "Dizziness"
    FATIGUE = "FATIGUE", "Fatigue"


class PatientSymptomOrigin(models.TextChoices):
    SYSTEM = "SYSTEM", "System"
    PATIENT = "PATIENT", "Patient"


class PatientSymptom(BaseModel):
    study = models.ForeignKey(RecordingStudy, on_delete=models.CASCADE, related_name="symptoms")
    sync_id = models.UUIDField(unique=True)
    origin = models.CharField(
        max_length=255, choices=PatientSymptomOrigin.choices, blank=False, null=False
    )
    patient_confirmed_validity = models.BooleanField(blank=False, null=False)
    patient_indicated_physical_activity = models.BooleanField(blank=False, null=False)
    symptom_types = ArrayField(
        models.CharField(
            max_length=255, choices=PatientSymptomType.choices, blank=False, null=False
        )
    )
    estimated_time = models.DateTimeField(null=False, blank=False)


class SampleDataType(models.TextChoices):
    ECG = "ECG", "ECG"
    TEMP = "TEMP", "Temperature"


class SampleData(BaseModel):
    study = models.ForeignKey(RecordingStudy, on_delete=models.CASCADE)
    sync_id = models.UUIDField(unique=True)
    sample_type = models.CharField(max_length=255, choices=SampleDataType.choices)
    sample_rate_in_hertz = models.IntegerField(null=False, blank=False)
    sample_id_start = models.IntegerField(null=False, blank=False)
    start_timestamp_relative_micro_second = models.IntegerField(null=False, blank=False)
    sample_id_end = models.IntegerField(null=False, blank=False)
    end_timestamp_relative_microsecond = models.IntegerField(null=False, blank=False)
    data = models.TextField(null=False, blank=False)
    mobile_local_db_session_id = models.UUIDField(unique=False)
    """
    This has limited applicability server-side, but rather is the mobile app's internal session ID,
    in which these samples were recorded
    """

    @property
    def sample_chunks(self) -> List[SampleChunk]:
        return cast(List[SampleChunk], json.loads(self.data))

    def append_to_study(self):
        if self.sample_type != SampleDataType.ECG:
            raise ValueError(f"{self.sample_type} sample type not supported for appending to study")
        study = cast(RecordingStudy, self.study)
        hdf5_file_path = study.ecg_hdf5_file_path
        if not os.path.exists(hdf5_file_path):
            dir_path = os.path.dirname(hdf5_file_path)
            os.makedirs(dir_path, exist_ok=True)
        with h5py.File(hdf5_file_path, "a") as hdf5_file:
            ecg_dataset: h5py.Dataset
            if "ecg_samples" not in hdf5_file:
                ecg_dataset = hdf5_file.create_dataset(
                    "ecg_samples",
                    shape=(0, 1),
                    maxshape=(None, 1),
                    dtype=np.dtype("float32"),
                    chunks=True,
                )
            else:
                ecg_dataset = cast(h5py.Dataset, hdf5_file["ecg_samples"])

            # @TODO - instead of creating list and then inserting,
            # we should iterate over the RLE chunks - without expanding them - and
            # then insert with more efficient NP ops, like `my_arr[0:1000] = np.nan`

            # Append new samples
            new_samples = []
            for chunk in self.sample_chunks:
                new_samples.extend(RunLengthEncoders.from_packed_arr(chunk["samples"]))

            current_size = ecg_dataset.shape[0]
            new_size = current_size + len(new_samples)
            ecg_dataset.resize(new_size, axis=0)
            ecg_dataset[current_size:new_size, 0] = new_samples

    @property
    def unpacked_data(self) -> List[Union[int, None]]:
        """
        TODO: Better handling of "trim" of empty values
        """
        unpacked: List[Union[int, None]] = []
        chunks = cast(List[SampleChunk], json.loads(self.data))
        for idx, chunk in enumerate(chunks):
            packed_samples = chunk["samples"]
            if (
                idx == 0
                and isinstance(packed_samples[0], (tuple, list))
                and packed_samples[0][1] is None
            ):
                # Trim leading empty values only on first chunk
                packed_samples = packed_samples[1:]
            unpacked.extend(RunLengthEncoders.from_packed_arr(chunk["samples"]))
        return unpacked

    class Meta:
        ordering = ["-modified_date"]
        verbose_name = "Sample Data Record"
        verbose_name_plural = "Sample Data Records"


class LogLevel(models.TextChoices):
    DEBUG = "DEBUG", "Debug"
    INFO = "INFO", "Info"
    WARNING = "WARNING", "Warning"
    ERROR = "ERROR", "Error"
    CRITICAL = "CRITICAL", "Critical"


LoggerCategoryExtractor = re.compile(r"^.+\+\d+:\d+ \[[^]]+] (?P<full_logger_label>[^ ]+): ")


@dataclass
class LoggerInfo:
    name: str
    categories: List[str]


class LogEntry(BaseModel):
    log_level = models.CharField(max_length=255, choices=LogLevel.choices)
    message = models.TextField()
    extra_details = models.TextField(blank=True, null=True)
    # Metadata about what event / user / etc, this log entry is associated with
    user_email = models.CharField(max_length=255, blank=True, null=True)
    mobile_app_profile = models.ForeignKey(
        MobileAppProfile, on_delete=models.SET_NULL, blank=True, null=True
    )

    @property
    def logger(self) -> None | LoggerInfo:
        message = self.message or ""
        categories_match = LoggerCategoryExtractor.match(message)
        if not categories_match:
            return None
        full_logger_label = categories_match.group("full_logger_label")
        categories = full_logger_label.split(":")
        return LoggerInfo(name=full_logger_label, categories=categories)


class AdHocReport(BaseModel):
    study = models.ForeignKey(
        RecordingStudy, on_delete=models.CASCADE, related_name="ad_hoc_reports"
    )


class FullReport(BaseModel):
    study = models.ForeignKey(RecordingStudy, on_delete=models.CASCADE, related_name="full_reports")
