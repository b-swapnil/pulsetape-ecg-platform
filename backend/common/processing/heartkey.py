import base64
import logging
import os
from datetime import datetime, timezone
from typing import Dict, Literal, Optional, cast

import requests
from django.conf import settings
from pydantic import BaseModel
from vendored.heartkey_schema import ArrhythmiaAnalysisInfo, HardwareConfig, RawSignal, SPEResponse


class ParsedTokenInfo(BaseModel):
    # Directly exposed in JWT (as ints)
    exp: datetime
    iat: datetime
    auth_time: datetime


class Tokens(BaseModel):
    accessTokenRaw: str
    accessTokenParsed: ParsedTokenInfo
    refreshTokenRaw: str


B_SECUR_HEARTKEY_API_BASE = settings.B_SECUR_HEARTKEY_API_BASE
B_SECUR_HEARTKEY_API_COMPANY_ID = settings.B_SECUR_HEARTKEY_API_COMPANY_ID
B_SECUR_HEARTKEY_CLOUD_API_BASE = settings.B_SECUR_HEARTKEY_CLOUD_API_BASE


class RawSignalRequestInput(BaseModel):
    hardwareConfig: HardwareConfig


class AuthConfig(BaseModel):
    username: str
    password: str
    companyId: str


class HeartKeyAPI:
    _auth_config: AuthConfig
    _tokens: Optional[Tokens] = None

    def __init__(self, auth: Optional[AuthConfig] = None) -> None:
        auth = auth or AuthConfig(
            username=os.environ["B_SECUR_USERNAME"],
            password=os.environ["B_SECUR_PASSWORD"],
            companyId=os.environ.get("B_SECUR_COMPANY_ID", B_SECUR_HEARTKEY_API_COMPANY_ID),
        )
        self._auth_config = auth
        self.logger = logging.getLogger("HeartKey")

    def get_tokens(self) -> Tokens:
        # If no tokens, or expired
        if not self._tokens or self._tokens.accessTokenParsed.exp < datetime.now(tz=timezone.utc):
            self.logger.debug("Getting fresh HeartKey token")
            token_response: Dict[Literal["accessToken", "refreshToken"], str] = requests.post(
                f"{B_SECUR_HEARTKEY_CLOUD_API_BASE}/auth/token",
                json={
                    **self._auth_config.model_dump(mode="json"),
                    "authFlow": "USER_PASSWORD_AUTH",
                },
            ).json()
            accessTokenRaw = token_response["accessToken"]
            refreshTokenRaw = token_response["refreshToken"]

            # Extract info out of encoded JWT
            access_token_jwt = base64.b64decode(accessTokenRaw.split(".")[1] + "==")

            self._tokens = Tokens(
                accessTokenRaw=accessTokenRaw,
                refreshTokenRaw=refreshTokenRaw,
                accessTokenParsed=ParsedTokenInfo.model_validate_json(access_token_jwt),
            )
        return self._tokens

    def get_auth_headers(self) -> Dict[str, str]:
        auth_tokens = self.get_tokens()
        return {"Authorization": f"Bearer {auth_tokens.accessTokenRaw}"}

    def get_signal_processing_results(self, raw_signal_payload: RawSignal) -> SPEResponse:
        response = requests.post(
            f"{B_SECUR_HEARTKEY_API_BASE}/api/signal-processing-engine",
            headers={**self.get_auth_headers(), "Content-Type": "application/json"},
            json=raw_signal_payload,
        )
        parsed_response = cast(SPEResponse, response.json())
        return parsed_response

    def get_arrhythmia_results(self, raw_signal_payload: RawSignal) -> ArrhythmiaAnalysisInfo:
        response = requests.post(
            f"{B_SECUR_HEARTKEY_API_BASE}/api/arrhythmia-analysis",
            headers={**self.get_auth_headers(), "Content-Type": "application/json"},
            json=raw_signal_payload,
        )
        parsed_response = cast(ArrhythmiaAnalysisInfo, response.json())
        return parsed_response


_heartkey_api_instance: Optional[HeartKeyAPI] = None


def get_heartkey_api_instance() -> HeartKeyAPI:
    global _heartkey_api_instance
    if _heartkey_api_instance is None:
        _heartkey_api_instance = HeartKeyAPI()
    return _heartkey_api_instance
