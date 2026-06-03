#!/usr/bin/env bash
set -e

#########################################################
# This corresponds to the "integration" test protocol,  #
# as defined by B-Secur, to verify API functionality    #
#########################################################

DOCS_DIR="scratch/heartkey_rhythm_integration_guide_4.3.0/build"
LOCAL_DOCKER_ENDPOINT_BASE="http://localhost:8080"
CLOUD_ENDPOINT="https://heartkey.cloud/api/v1"

CSV_TEST_FILE="$DOCS_DIR/files/AF_2_500Hz.csv"
EDF_TEST_FILE="$DOCS_DIR/files/SPE_3_Wet_Motion_500Hz.EDF"
JSON_TEST_FILE="$DOCS_DIR/files/nsr.json"

JSON_TEST_FILE_CONTENTS="$(cat "$JSON_TEST_FILE")"

COMMON_CURL_ARGS=(
    # print status code, response body
    -w "\n%{http_code}\n"
    -sS
    # fail on error
    --fail
)

get_access_token_header() {
    local ACCESS_TOKEN=""
    if [[ -n "$HEART_KEY_ACCESS_TOKEN" ]]; then
        ACCESS_TOKEN="$HEART_KEY_ACCESS_TOKEN"
    else
        if ! (which op > /dev/null); then
            echo "Could not find OP (one password CLI)"
            exit 1
        fi
        ACCESS_TOKEN="$(op read "op://Employee/pggkb7tdzilr462ju4bhrjprce/AUTH_JSON" | jq --raw-output ".accessToken")"
    fi
    echo "authorization: Bearer $ACCESS_TOKEN"
}

health_check() {
    curl -X GET "$LOCAL_DOCKER_ENDPOINT_BASE/" \
        "${COMMON_CURL_ARGS[@]}" \
        -H 'Accept: */*' \
        -H 'study-id: 123456789' \
        -H 'study-type: holter-24h'
}


version_check() {
    curl -X GET "$LOCAL_DOCKER_ENDPOINT_BASE/api/version" \
        "${COMMON_CURL_ARGS[@]}" \
        -H 'Accept: */*' \
        -H "$(get_access_token_header)"
}

signal_processing__raw_data() {
    curl --location "$LOCAL_DOCKER_ENDPOINT_BASE/api/signal-processing-engine" \
        "${COMMON_CURL_ARGS[@]}" \
        --header 'Content-Type: application/json' \
        --header "$(get_access_token_header)" \
        --data "$JSON_TEST_FILE_CONTENTS"
}

signal_processing__csv_file() {
    curl --location "$LOCAL_DOCKER_ENDPOINT_BASE/api/signal-processing-engine/csv-file" \
        "${COMMON_CURL_ARGS[@]}" \
        --header "$(get_access_token_header)" \
        --form "file=@\"$CSV_TEST_FILE\"" \
        --form 'config="{
        \"hardwareConfig\": {
        \"ecgRangeMinUv\": -32767,
        \"ecgRangeMaxUv\": 32767,
        \"samplingFrequency\": 500,
        \"adcRange\": 65536,
        \"ecgLeadConfig\": \"LEAD_I\"
        },
        \"hasHeaders\": true,
        \"returnFormat\": 0,
        \"dataFormat\": \"MILLIVOLTS\",
        \"ecgColumnIndex\": 0
        }";type=application/json'
}

signal_processing__edf_file() {
    curl --location "$LOCAL_DOCKER_ENDPOINT_BASE/api/signal-processing-engine/edf-file" \
        "${COMMON_CURL_ARGS[@]}" \
        --header "$(get_access_token_header)" \
        --form "file=@\"$EDF_TEST_FILE\"" \
        --form 'config="{
        \"hardwareConfig\": {
            \"ecgLeadConfig\": \"LEAD_I\"
        },
        \"returnFormat\": 0,
        \"ecgChannelName\": \"ECG\"
        }";type=application/json'
}

arrhythmia_analysis__raw_data() {
    curl --location "$LOCAL_DOCKER_ENDPOINT_BASE/api/arrhythmia-analysis" \
        "${COMMON_CURL_ARGS[@]}" \
        --header 'Content-Type: application/json' \
        --header "$(get_access_token_header)" \
        --data "$JSON_TEST_FILE_CONTENTS"
}

arrhythmia_analysis__csv_file() {
    curl --location "$LOCAL_DOCKER_ENDPOINT_BASE/api/arrhythmia-analysis/csv-file" \
        "${COMMON_CURL_ARGS[@]}" \
        --header "$(get_access_token_header)" \
        --form "file=@\"$CSV_TEST_FILE\"" \
        --form 'config="{
        \"hardwareConfig\": {
            \"ecgRangeMinUv\": -32768,
            \"ecgRangeMaxUv\": 32768,
            \"samplingFrequency\": 500,
            \"adcRange\": 65536,
            \"ecgLeadConfig\": \"LEAD_II\"
        },
        \"hasHeaders\": true,
        \"returnFormat\": 0,
        \"dataFormat\": \"MILLIVOLTS\",
        \"ecgColumnIndex\": 0,
        \"responseIndexFormat\": \"BOTH\",
        \"bradycardiaThreshold\": 50,
        \"tachycardiaThreshold\": 100,
        \"absolutePauseThreshold\": 2.5,
        \"relativePauseThreshold\": 200
        }";type=application/json'
}

arrhythmia_analysis__edf_file() {
    curl --location "$LOCAL_DOCKER_ENDPOINT_BASE/api/arrhythmia-analysis/edf-file" \
        "${COMMON_CURL_ARGS[@]}" \
        --header "$(get_access_token_header)" \
        --form "file=@\"$EDF_TEST_FILE\"" \
        --form 'config="{
        \"hardwareConfig\": {
            \"ecgLeadConfig\": \"LEAD_II\"
        },
        \"returnFormat\": 0,
        \"ecgChannelName\": \"ECG\",
        \"bradycardiaThreshold\": 50,
        \"tachycardiaThreshold\": 100,
        \"absolutePauseThreshold\": 2.5,
        \"relativePauseThreshold\": 200
        }";type=application/json'
}
