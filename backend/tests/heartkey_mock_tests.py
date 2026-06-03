from __future__ import annotations

from http.server import HTTPServer
from threading import Thread
from typing import Iterator

import pytest
from heartkey_mock.server import MockHeartKeyHandler

from common.processing import heartkey
from common.processing.heartkey import AuthConfig, HeartKeyAPI
from vendored import heartkey_schema as HeartKey


@pytest.fixture
def heartkey_mock_base_url() -> Iterator[str]:
    server = HTTPServer(("127.0.0.1", 0), MockHeartKeyHandler)
    host, port = server.server_address[:2]
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://{host!s}:{port}"
    finally:
        server.shutdown()
        thread.join(timeout=5)
        server.server_close()


def _make_raw_signal() -> HeartKey.RawSignal:
    return HeartKey.RawSignal(
        rawEcgSamples=HeartKey.RawDataSamples(data=[0.1, -0.2, 0.3], dataFormat="MILLIVOLTS"),
        hardwareConfig=HeartKey.HardwareConfig(ecgLeadConfig="LEAD_I", samplingFrequency=400),
    )


@pytest.fixture
def heartkey_api(
    heartkey_mock_base_url: str, monkeypatch: pytest.MonkeyPatch
) -> Iterator[HeartKeyAPI]:
    monkeypatch.setattr(
        heartkey,
        "B_SECUR_HEARTKEY_CLOUD_API_BASE",
        f"{heartkey_mock_base_url}/api/v1",
    )
    monkeypatch.setattr(heartkey, "B_SECUR_HEARTKEY_API_BASE", heartkey_mock_base_url)

    yield HeartKeyAPI(
        auth=AuthConfig(
            username="mock-user",
            password="mock-password",
            companyId="mock-company",
        )
    )


@pytest.mark.requirements("NA")
def test_heartkey_api_gets_tokens_from_mock(heartkey_api: HeartKeyAPI):
    tokens = heartkey_api.get_tokens()
    assert tokens.accessTokenRaw
    assert tokens.refreshTokenRaw

    auth_headers = heartkey_api.get_auth_headers()
    assert "Authorization" in auth_headers
    assert auth_headers["Authorization"].startswith("Bearer ")


@pytest.mark.requirements("NA")
def test_heartkey_api_client_works_against_mock_server(heartkey_api: HeartKeyAPI):
    spe_results = heartkey_api.get_signal_processing_results(_make_raw_signal())
    assert "sigQualityInfo" in spe_results
    assert spe_results["sigQualityInfo"] is not None
    assert "burdens" in spe_results["sigQualityInfo"]
    assert isinstance(spe_results["sigQualityInfo"]["burdens"], dict)

    arrhythmia_results = heartkey_api.get_arrhythmia_results(_make_raw_signal())
    assert "arrhythmiaClassifications" in arrhythmia_results
    assert isinstance(arrhythmia_results["arrhythmiaClassifications"], list)
