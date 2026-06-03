import uuid
from typing import Any, Optional

from django import forms
from django.apps.registry import apps
from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from django.db.models.query import QuerySet
from django.http import HttpRequest
from django.http.response import HttpResponse
from django.utils.translation import gettext_lazy as _

from common.filters_and_permissions import AccessGuard
from common.forms import CustomUserCreationForm
from common.models import (
    Clinic,
    Device,
    LogEntry,
    MobileAppProfile,
    PatientSymptom,
    PatientSymptomType,
    RecordingStudy,
    User,
    UserClinicMappings,
)
from common.schema import SampleDataSchema


class DefaultModelAdmin(admin.ModelAdmin):
    # This should always be filtered in the subclass,
    # so default to None just in case we forget
    def get_queryset(self, request: HttpRequest) -> QuerySet:
        return AccessGuard(request).get_filtered_queryset(self.model)

    def has_module_permission(self, request: HttpRequest) -> bool:
        # Users that only use the mobile app (e.g. patients) should not have
        # any access to the Django admin
        ag = AccessGuard(request)
        if ag.authed_user is None or ag.authed_user.only_has_patient_permissions:
            return False
        return True

    def has_view_permission(self, request: HttpRequest, obj: Any = None) -> bool:
        if not self.has_module_permission(request):
            return False

        # List
        if obj is None:
            return True

        return AccessGuard(request).get_permissions(obj).read

    def has_change_permission(self, request: HttpRequest, obj: Any = None) -> bool:
        return AccessGuard(request).get_permissions(obj).write

    def has_add_permission(self, request: HttpRequest) -> bool:
        # Restrict to superusers
        return AccessGuard(request).user.is_superuser


class UserClinicMappingsInline(admin.TabularInline):
    """
    Inline admin for managing user-clinic associations within the Clinic admin
    """

    model = UserClinicMappings
    extra = 1
    autocomplete_fields = ["user"]
    verbose_name = "User Association"
    verbose_name_plural = "User Associations"


class ClinicAssignmentInline(admin.TabularInline):
    """
    Inline admin for managing clinic assignments within the User admin
    """

    model = UserClinicMappings
    extra = 1
    autocomplete_fields = ["clinic"]
    verbose_name = "Clinic Assignment"
    verbose_name_plural = "Clinic Assignments"
    fk_name = "user"


@admin.register(Clinic)
class ClinicAdmin(DefaultModelAdmin):
    list_display = [
        "name",
        "clinic_code",
        "zipcode",
        "configured_session_duration_in_minutes",
        "get_user_count",
    ]
    search_fields = ["name", "clinic_code"]
    list_filter = ["zipcode"]
    inlines = [UserClinicMappingsInline]

    def get_queryset(self, request: HttpRequest) -> QuerySet:
        return AccessGuard(request).get_clinics()

    @admin.display(description="Users")
    def get_user_count(self, obj):
        return obj.userclinicmappings_set.count()

    def get_changeform_initial_data(self, request):
        return {"clinic_code": str(uuid.uuid4())[:8]}

    def formfield_for_dbfield(self, db_field, request, **kwargs):
        form_field = super().formfield_for_dbfield(db_field, request, **kwargs)
        if db_field.name == "configured_session_duration_in_hours" and form_field is not None:
            form_field.label = "Configured session duration in minutes"
            form_field.help_text = "Enter whole minutes (no decimals)."
        return form_field

    @admin.display(description="Configured Session Duration (Minutes)")
    def configured_session_duration_in_minutes(self, obj: Clinic):
        return obj.configured_session_duration_in_hours


@admin.register(LogEntry)
class LogEntryAdmin(DefaultModelAdmin):
    list_display = [
        "created_date",
        "mobile_device_name",
        "user_email",
        "logger_name",
        "log_level",
        "message",
    ]
    list_filter = ["log_level"]
    ordering = ["-created_date"]

    def has_module_permission(self, request: HttpRequest) -> bool:
        # Only top-level superusers / support staff users should be able to see logs
        ag = AccessGuard(request)
        return ag.user.is_superuser

    @admin.display(description="Mobile Device Name")
    def mobile_device_name(self, obj: LogEntry) -> Optional[str]:
        if not obj.mobile_app_profile:
            return None
        return obj.mobile_app_profile.phone_name_or_id

    @admin.display(description="Logger Name")
    def logger_name(self, obj: LogEntry):
        return obj.logger.name if obj.logger else "[Unknown]"


class UserClinicMappingsAdmin(DefaultModelAdmin):
    list_display = ["user", "clinic"]
    list_filter = ["clinic"]
    search_fields = ["user__email", "user__first_name", "user__last_name", "clinic__name"]
    autocomplete_fields = ["user", "clinic"]

    # This should be restricted to superusers
    def has_module_permission(self, request: HttpRequest) -> bool:
        ag = AccessGuard(request)
        return ag.user.is_superuser


class PatientSymptomForm(forms.ModelForm):
    """
    A customized patient symptom form, to map the `ArrayField` properly
    """

    symptom_types = forms.MultipleChoiceField(
        choices=PatientSymptomType.choices, widget=forms.CheckboxSelectMultiple, required=True
    )

    class Meta:
        model = PatientSymptom
        fields = "__all__"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if self.instance and self.instance.symptom_types:
            self.initial["symptom_types"] = self.instance.symptom_types


class CustomUserAdmin(UserAdmin):
    add_form = CustomUserCreationForm
    fieldsets = (
        (None, {"fields": ("email", "password")}),
        (
            _("Personal info"),
            {
                "fields": (
                    "first_name",
                    "last_name",
                    "date_of_birth",
                    "sex_at_birth",
                    "phone_number",
                )
            },
        ),
        (
            _("Permissions"),
            {
                "fields": (
                    "is_active",
                    "is_staff",
                    "is_superuser",
                    "groups",
                    "user_permissions",
                ),
            },
        ),
        (_("Important dates"), {"fields": ("last_login", "date_joined")}),
    )
    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": ("email", "password1", "password2", "first_name", "last_name"),
            },
        ),
    )
    list_display = ("email", "first_name", "last_name", "is_staff", "get_clinics")
    search_fields = ("email", "first_name", "last_name")
    ordering = ("email",)
    inlines = [ClinicAssignmentInline]

    @admin.display(description="Clinics")
    def get_clinics(self, obj):
        clinics = [mapping.clinic.name for mapping in obj.userclinicmappings_set.all()]
        return ", ".join(clinics) if clinics else "None"

    def get_queryset(self, request: HttpRequest) -> QuerySet:
        return AccessGuard(request).get_users()


@admin.register(Device)
class DeviceAdmin(DefaultModelAdmin):
    list_display = ["__str__", "fw_version"]

    def get_queryset(self, request: HttpRequest) -> QuerySet:
        return AccessGuard(request).get_devices()


@admin.register(MobileAppProfile)
class MobileAppProfileAdmin(DefaultModelAdmin):
    list_display = ["user_name", "phone"]


@admin.register(RecordingStudy)
class RecordingStudyAdmin(DefaultModelAdmin):
    list_display = ["display_name", "started_at", "ended_at"]

    def change_view(
        self,
        request: HttpRequest,
        object_id: str,
        form_url: str = "",
        extra_context: dict[str, Any] | None = None,
    ) -> HttpResponse:
        extra_context = extra_context or {}
        study = RecordingStudy.objects.get(id=object_id)
        sample_data_instances = [SampleDataSchema.from_orm(sd) for sd in study.sampledata_set.all()]
        extra_context["custom_context"] = {
            "sampledata_set": [sd.model_dump(mode="json") for sd in sample_data_instances]
        }
        return super().change_view(request, object_id, form_url, extra_context)


@admin.register(PatientSymptom)
class PatientSymptomAdmin(DefaultModelAdmin):
    form = PatientSymptomForm
    list_display = [
        "study",
        "origin",
        "estimated_time",
        "get_symptom_types",
        "patient_confirmed_validity",
    ]
    list_filter = [
        "origin",
        "patient_confirmed_validity",
        "patient_indicated_physical_activity",
        "symptom_types",
    ]
    search_fields = ["study__device__mobile_app_profile__user__email", "symptom_types"]
    ordering = ["-estimated_time"]

    def get_queryset(self, request: HttpRequest) -> QuerySet:
        return super().get_queryset(request)

    @admin.display(description="Symptom Types")
    def get_symptom_types(self, obj):
        return ", ".join([PatientSymptomType(st).label for st in obj.symptom_types])  # type: ignore


admin.site.register(User, CustomUserAdmin)
admin.site.register(UserClinicMappings, UserClinicMappingsAdmin)

PRE_REGISTERED_MODELS = (
    User,
    LogEntry,
    RecordingStudy,
    MobileAppProfile,
    Device,
    PatientSymptom,
    Clinic,
    UserClinicMappings,
)

# This is rather hacky, but is a quick way to expose all our models to the admin
# interface - results in clunky UX, but useful for quick demos
admin.site.register(
    [
        m
        for m in apps.all_models["common"].values()
        if not issubclass(m, PRE_REGISTERED_MODELS) and not m.__name__.startswith("Historical")
    ],
    DefaultModelAdmin,
)
