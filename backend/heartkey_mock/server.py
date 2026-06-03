"""
Mock HeartKey Rhythm API server for local development.

Returns realistic stub responses for the endpoints the backend uses,
including auth. Uses only the Python standard library (no dependencies).
"""

import base64
import json
import time
from http.server import BaseHTTPRequestHandler, HTTPServer


def _make_fake_jwt() -> str:
    """Build a fake JWT with a valid exp claim so the backend token cache works."""
    header = base64.urlsafe_b64encode(b'{"alg":"none"}').rstrip(b"=").decode()
    now = int(time.time())
    payload_data = {"exp": now + 3600, "iat": now, "auth_time": now}
    payload = base64.urlsafe_b64encode(json.dumps(payload_data).encode()).rstrip(b"=").decode()
    return f"{header}.{payload}.fakesig"



SPE_RESPONSE = {
    "sigQualityInfo": {
        "burdens": {"HIGH": 0.95, "LOW": 0.05},
        "sigQualityRatings": [
            {
                "startSample": 0,
                "endSample": 4000,
                "durationSamples": 4000,
                "sigQualityRating": "HIGH",
            }
        ],
    },
    "processedSignal": {
        "processedDataSamples": {"processedValues": [], "leadsOn": []},
        "validRPeakLocs": [],
        "samplingFrequency": 400,
    },
}

ARRHYTHMIA_RESPONSE = {
    "arrhythmiaClassifications": [
        {
            "arrClassification": "NORMAL",
            "durationSamples": 4000,
            "startSample": 0,
            "endSample": 4000,
            "beatCount": 10,
            "heartRateMetrics": {"min": 68.0, "max": 76.0, "avg": 72.0},
        }
    ],
    "heartRates": [
        {"heartRate": 72, "sampleIndex": 0, "displayStatus": "ACCURATE"},
        {"heartRate": 71, "sampleIndex": 400, "displayStatus": "ACCURATE"},
        {"heartRate": 73, "sampleIndex": 800, "displayStatus": "ACCURATE"},
    ],
    "rhythmBurdens": {
        "NORMAL": 1.0,
        "ATRIAL_FIBRILLATION": 0.0,
        "BRADYCARDIA": 0.0,
        "TACHYCARDIA": 0.0,
        "PAUSE": 0.0,
        "INCONCLUSIVE": 0.0,
        "UNREADABLE": 0.0,
    },
    "beatBurdens": {"N": 1.0, "Q": 0.0, "V": 0.0, "S": 0.0, "F": 0.0},
    "ectopicBeatBurdens": {},
    "heartRateTrend": {"min": 68, "max": 76, "average": 72.0},
    "arrhythmiaAnalysisConfig": {
        "bradycardiaThreshold": 60,
        "tachycardiaThreshold": 100,
        "absolutePauseThreshold": 3.0,
        "relativePauseThreshold": 180,
    },
}


class MockHeartKeyHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path == "/api/v1/auth/token":
            self._json_response({
                "accessToken": _make_fake_jwt(),
                "refreshToken": "mock-refresh-token",
            })
        elif self.path == "/api/signal-processing-engine":
            self._json_response(SPE_RESPONSE)
        elif self.path == "/api/arrhythmia-analysis":
            self._json_response(ARRHYTHMIA_RESPONSE)
        else:
            self.send_error(404)

    def _json_response(self, data: dict):
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    server = HTTPServer(("0.0.0.0", 8080), MockHeartKeyHandler)
    print("Mock HeartKey server running on :8080")
    server.serve_forever()
