import logging
from datetime import datetime
from typing import Dict, Generic, List, Literal, NotRequired, Optional, TypedDict, TypeVar, cast

from common.models import Clinic, Device, MobileAppProfile, RecordingStudy, User, UserClinicMappings

SeedClinicType = Literal["er", "primary", "urgent_care"]


class MockClinic(TypedDict):
    clinic_type: SeedClinicType
    name: str
    clinic_code: str
    zipcode: str
    er_usage_enabled: bool


class MockDevice(TypedDict):
    device_id_hex: str
    ble_variant: Literal["ios_ble_uuid", "android_ble_mac"]
    ble_id: str
    display_name: str
    fw_version: str
    configured_session_duration_in_hours: NotRequired[Optional[int]]
    er_mode_disabled: bool


class MockUser(TypedDict):
    email: str
    first_name: str
    last_name: str
    clinics: Optional[List[MockClinic]]
    devices: NotRequired[List[MockDevice]]


DeviceClass = TypeVar("DeviceClass", MockDevice, Device)


class MockMobileSetup(TypedDict, Generic[DeviceClass]):
    phone_name: str
    device: Optional[DeviceClass]


type SeedUserType = Literal[
    "support",
    "er_clinic_admin",
    "er_clinic_user",
    "primary_care_clinic_admin",
    "primary_care_clinic_user",
    "urgent_care_clinic_admin",
    "urgent_care_clinic_user",
    "er_patient_with_config",
    "er_patient_without_config",
    "primary_care_patient_with_config",
    "primary_care_patient_without_config",
    "urgent_care_patient_without_config",
    "multi_clinic_patient_with_config",
]


class SeedUser(TypedDict):
    user_type: SeedUserType
    user: User
    clinics: List[Clinic]
    devices: List[Device]
    studies: List[RecordingStudy]


MOCK_CLINICS: Dict[SeedClinicType, MockClinic] = {
    "er": {
        "clinic_type": "er",
        "clinic_code": "ABC123",
        "name": "Emergency Room",
        "zipcode": "10007",
        "er_usage_enabled": True,
    },
    "primary": {
        "clinic_type": "primary",
        "clinic_code": "DEF456",
        "name": "Primary Care Provider",
        "zipcode": "10024",
        "er_usage_enabled": False,
    },
    "urgent_care": {
        "clinic_type": "urgent_care",
        "clinic_code": "GHI789",
        "name": "Urgent Care Clinic",
        "zipcode": "98004",
        "er_usage_enabled": True,
    },
}

DEFAULT_PASSWORD = "testing1234"
SEED_CREATE_DATA: Dict[SeedUserType, MockUser] = {
    "support": {
        "email": "support@example.com",
        "first_name": "Support",
        "last_name": "User",
        "clinics": None,
    },
    "er_clinic_admin": {
        "email": "er_clinic_admin@example.com",
        "first_name": "ER Clinic",
        "last_name": "Admin",
        "clinics": [MOCK_CLINICS["er"]],
    },
    "primary_care_clinic_admin": {
        "email": "primary_care_clinic_admin@example.com",
        "first_name": "Primary Care Clinic",
        "last_name": "Admin",
        "clinics": [MOCK_CLINICS["primary"]],
    },
    "urgent_care_clinic_admin": {
        "email": "urgent_care_clinic_admin@example.com",
        "first_name": "Urgent Care Clinic",
        "last_name": "Admin",
        "clinics": [MOCK_CLINICS["urgent_care"]],
    },
    "er_clinic_user": {
        "email": "er_clinic_user@example.com",
        "first_name": "ER Clinic",
        "last_name": "User",
        "clinics": [MOCK_CLINICS["er"]],
    },
    "primary_care_clinic_user": {
        "email": "non_er_clinic_user@example.com",
        "first_name": "NON-ER Clinic",
        "last_name": "User",
        "clinics": [MOCK_CLINICS["primary"]],
    },
    "urgent_care_clinic_user": {
        "email": "urgent_care_clinic_user@example.com",
        "first_name": "Urgent Care Clinic",
        "last_name": "User",
        "clinics": [MOCK_CLINICS["urgent_care"]],
    },
    "er_patient_without_config": {
        "email": "er_patient_without_config@example.com",
        "first_name": "ER Patient",
        "last_name": "WithoutConfig",
        "clinics": [MOCK_CLINICS["er"]],
    },
    "primary_care_patient_without_config": {
        "email": "non_er_patient_without_config@example.com",
        "first_name": "NON-ER Patient",
        "last_name": "WithoutConfig",
        "clinics": [MOCK_CLINICS["er"]],
    },
    "urgent_care_patient_without_config": {
        "email": "urgent_care_patient_without_config@example.com",
        "first_name": "Urgent Care Patient",
        "last_name": "WithoutConfig",
        "clinics": [MOCK_CLINICS["urgent_care"]],
    },
    "er_patient_with_config": {
        "email": "patient_with_config@example.com",
        "first_name": "ER Patient",
        "last_name": "WithConfig",
        "clinics": [MOCK_CLINICS["er"]],
        "devices": [
            {
                "device_id_hex": "7f60f2621efc980e",
                "ble_id": "BLE123",
                "ble_variant": "ios_ble_uuid",
                "configured_session_duration_in_hours": 14 * 24,
                "display_name": "PulseTape HMD",
                "fw_version": "v1.0.0+lmn001",
                "er_mode_disabled": False,
            }
        ],
    },
    "primary_care_patient_with_config": {
        "email": "non_er_patient_with_config@example.com",
        "first_name": "NON-ER Patient",
        "last_name": "WithConfig",
        "clinics": [MOCK_CLINICS["primary"]],
        "devices": [
            {
                "device_id_hex": "7f60f2621efc980f",
                "ble_id": "BLE124",
                "ble_variant": "ios_ble_uuid",
                "configured_session_duration_in_hours": 14 * 24,
                "display_name": "PulseTape HMD",
                "fw_version": "v1.0.0+lmn001",
                "er_mode_disabled": True,
            }
        ],
    },
    "multi_clinic_patient_with_config": {
        "email": "non_er_patient_with_config@example.com",
        "first_name": "NON-ER Patient",
        "last_name": "WithConfig",
        "clinics": [MOCK_CLINICS["primary"]],
        "devices": [
            {
                "device_id_hex": "7f60f2621efc980f",
                "ble_id": "BLE124",
                "ble_variant": "ios_ble_uuid",
                "configured_session_duration_in_hours": 14 * 24,
                "display_name": "PulseTape HMD",
                "fw_version": "v1.0.0+lmn001",
                "er_mode_disabled": True,
            }
        ],
    },
}


class SeedData(TypedDict):
    users: Dict[SeedUserType, SeedUser]
    clinics: Dict[SeedClinicType, Clinic]


def create_seed_data(silent=False) -> SeedData:
    seed_data: SeedData = {"users": {}, "clinics": {}}
    logger = logging.getLogger("seeder")
    logger.setLevel(logging.INFO)
    if silent:
        logger.setLevel(logging.CRITICAL + 1)
    logging.basicConfig
    user_manager = User.objects

    # print(SEED_CREATE_DATA)
    logger.info(f"silent = {silent}")

    for user_type, user in SEED_CREATE_DATA.items():
        print(user_type)
        is_superuser = True if user_type == "support" else False
        is_staff = True if is_superuser or user_type.endswith("_clinic_admin") else False
        full_user_kwargs = {
            "email": user["email"],
            "first_name": user["first_name"],
            "last_name": user["last_name"],
            "password": DEFAULT_PASSWORD,
            "is_staff": is_staff,
        }
        existing_user = User.objects.filter(email=user["email"]).first()
        if existing_user:
            logger.info(f"⏩️ User {user['email']} already exists, skipping creation.")
        else:
            if is_superuser:
                existing_user = user_manager.create_superuser(**full_user_kwargs)
            else:
                existing_user = user_manager.create_user(**full_user_kwargs)
            logger.info(f"✅ User {user['email']} created")

        assert existing_user is not None

        seed_data["users"][user_type] = {
            "user_type": user_type,
            "user": existing_user,
            "clinics": [],
            "devices": [],
            "studies": [],
        }
        seed_user = seed_data["users"][user_type]

        for clinic in user["clinics"] or []:
            clinic_copy = cast(Dict, clinic.copy())
            clinic_type = cast(SeedClinicType, clinic_copy.pop("clinic_type"))
            existing_clinic, is_new = Clinic.objects.get_or_create(**clinic_copy)
            if is_new:
                logger.info(f"✅ Clinic {existing_clinic.name} created")
                seed_data["clinics"][clinic_type] = existing_clinic
            else:
                logger.info(f"⏩️ Clinic {existing_clinic.name} already exists, skipping creation.")

            seed_user["clinics"].append(existing_clinic)

            UserClinicMappings.objects.get_or_create(user=existing_user, clinic=existing_clinic)

        if "devices" in user:
            for device in user["devices"]:
                existing_mobile_profile, is_new = MobileAppProfile.objects.get_or_create(
                    user=existing_user, phone_name_or_id=f"{user['first_name']}'s iPhone"
                )
                if is_new:
                    logger.info(f"✅ MobileAppProfile for {existing_user.email} created")
                else:
                    logger.info(
                        f"⏩️ MobileAppProfile for {existing_user.email} already exists, "
                        "skipping creation."
                    )

                device_kwargs = {
                    "mobile_app_profile": existing_mobile_profile,
                    "display_name": device["display_name"],
                    "fw_version": device["fw_version"],
                    "device_id_hex": device["device_id_hex"],
                    "serial_number_base64": "dGVzdGluZw==",
                    "manufacturer_data_base64": "dGVzdGluZw==",
                    "configured_session_duration_in_hours": device.get(
                        "configured_session_duration_in_hours", None
                    ),
                    "er_mode_disabled": device["er_mode_disabled"],
                    "ecg_sample_rate_hz": 400.0,
                }
                device_kwargs[device["ble_variant"]] = device["ble_id"]

                existing_device, is_new = Device.objects.get_or_create(**device_kwargs)  # type: ignore
                if is_new:
                    logger.info(f"✅ Device {existing_device.display_name} created")
                else:
                    logger.info(
                        f"⏩️ Device {existing_device.display_name} already exists, "
                        "skipping creation."
                    )

                seed_user["devices"].append(existing_device)

                # Create study
                recording_study = RecordingStudy.objects.filter(device=existing_device).first()
                if not recording_study:
                    recording_study = RecordingStudy.objects.create(
                        device=existing_device, started_at=datetime.now()
                    )
                    logger.info(f"✅ New study {recording_study.id} created")
                else:
                    logger.info(
                        f"⏩️ Study {recording_study.id} already exists for device "
                        f"{existing_device.display_name}, skipping creation."
                    )
                seed_user["studies"].append(recording_study)
    return seed_data
