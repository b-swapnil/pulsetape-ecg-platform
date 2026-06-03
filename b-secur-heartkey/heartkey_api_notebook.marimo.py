import marimo

__generated_with = "0.19.8"
app = marimo.App()

with app.setup:
    import json
    from pathlib import Path

    import marimo as mo
    import matplotlib.pyplot as plt
    import pandas as pd
    import requests


@app.cell
def _():
    form = (
        mo.md("""
    ## HeartKey API Playground

    Endpoint URL: {endpoint_url}

    Passphrase: {passphrase}

    Test Data JSON Path: {test_data_path}

    Ignore SSL Cert Errors?: {ignore_cert_errors}
    """)
        .batch(
            endpoint_url=mo.ui.text(value="https://dev.dandelionmd.com/api", full_width=True),
            passphrase=mo.ui.text(value="REPLACE_ME", full_width=True),
            test_data_path=mo.ui.text(
                value="scratch/heartkey_rhythm_integration_guide_4.3.0/build/files/nsr.json",
                full_width=True,
            ),
            ignore_cert_errors=mo.ui.checkbox(value=False),
        )
        .form()
    )
    form
    return (form,)


@app.cell
def _(form):
    mo.stop(form.value is None, mo.md("*Submit the configuration form above to begin.*"))
    config = {
        # Django wrapper
        "endpoint_url": "http://localhost:8000/api",
        **form.value,
    }

    def make_heartkey_request(method: str, subpath: str, json_body=None):
        """Make a request through the dev backend's HeartKey auth-injecting proxy."""
        url = f"{config['endpoint_url']}/heartkey/{subpath}"
        verify_ssl = not config.get("ignore_cert_errors", False)
        return requests.request(
            method=method,
            url=url,
            json=json_body,
            headers={"X-Heartkey-Passphrase": config.get("passphrase", "")},
            verify=verify_ssl,
        )

    version_button = mo.ui.run_button(label="Check Version")
    mo.vstack(
        [
            mo.md("## Version Check\n\nQuick connectivity and auth verification."),
            version_button,
        ]
    )
    return config, make_heartkey_request, version_button


@app.cell
def _(make_heartkey_request, version_button):
    _output = mo.md("*Click the button above to check API connectivity.*")
    mo.stop(not version_button.value, _output)
    try:
        _resp = make_heartkey_request("GET", "api/version")
        _resp.raise_for_status()
        _output = mo.callout(f"API Version: {_resp.text}", kind="success")
    except requests.exceptions.ConnectionError:
        _output = mo.callout("Could not connect to the server. Is it running?", kind="danger")
    except requests.exceptions.HTTPError as e:
        _output = mo.callout(f"HTTP {e.response.status_code}: {e.response.text}", kind="danger")

    _output
    return


@app.cell
def _(config):
    _path = Path(config.get("test_data_path", ""))
    mo.stop(
        not _path.exists(),
        mo.callout(f"Test data file not found: `{_path}`", kind="warn"),
    )

    test_data = json.loads(_path.read_text())

    _num_samples = len(test_data.get("rawEcgSamples", {}).get("data", []))
    _hw = test_data.get("hardwareConfig", {})
    _freq = _hw.get("samplingFrequency", 1)

    mo.md(f"""
    ## Test Data Loaded

    | Property | Value |
    |----------|-------|
    | File | `{_path.name}` |
    | Samples | {_num_samples:,} ({_num_samples / _freq:.1f}s at {_freq} Hz) |
    | ADC Range | {_hw.get("adcRange", "N/A")} |
    | ECG Range | {_hw.get("ecgRangeMinUv", "?")} to {_hw.get("ecgRangeMaxUv", "?")} uV |
    """)
    return (test_data,)


@app.cell
def _():
    sp_button = mo.ui.run_button(label="Run Signal Processing")
    mo.vstack(
        [
            mo.md(
                "## Signal Processing Engine\n\n"
                "Sends the loaded test data for ECG display filtering, QRS detection, "
                "and signal quality analysis."
            ),
            sp_button,
        ]
    )
    return (sp_button,)


@app.cell
def _(make_heartkey_request, sp_button, test_data):
    mo.stop(not sp_button.value, mo.md("*Click the button above to run signal processing.*"))

    try:
        _resp = make_heartkey_request("POST", "api/signal-processing-engine", json_body=test_data)
        _resp.raise_for_status()
        _sp = _resp.json()
    except requests.exceptions.ConnectionError:
        mo.stop(True, mo.callout("Could not connect to the server.", kind="danger"))
    except requests.exceptions.HTTPError as e:
        mo.stop(
            True,
            mo.callout(f"HTTP {e.response.status_code}: {e.response.text}", kind="danger"),
        )

    _burdens = _sp.get("sigQualityInfo", {}).get("burdens", {})
    _ratings = _sp.get("sigQualityInfo", {}).get("sigQualityRatings", [])
    _rpeak_count = len(_sp.get("processedSignal", {}).get("validRPeakLocs", []))
    _samp_freq = _sp.get("processedSignal", {}).get("samplingFrequency", "N/A")

    _ratings_df = pd.DataFrame(
        [
            {
                "Rating": r.get("sigQualityRating", "?"),
                "Duration (s)": round(r.get("durationTime", 0) / 1000, 1),
                "Start (ms)": r.get("startTimestampMs"),
                "End (ms)": r.get("endTimestampMs"),
            }
            for r in _ratings
        ]
    )

    mo.vstack(
        [
            mo.md(f"""
    ### Signal Processing Results

    | Metric | Value |
    |--------|-------|
    | Signal Quality — HIGH | **{_burdens.get("HIGH", 0):.1f}%** |
    | Signal Quality — LOW | **{_burdens.get("LOW", 0):.1f}%** |
    | R-Peaks Detected | **{_rpeak_count}** |
    | Output Sampling Freq | **{_samp_freq} Hz** |
        """),
            mo.md("### Signal Quality Ratings"),
            mo.ui.table(_ratings_df) if not _ratings_df.empty else mo.md("_No ratings available._"),
            mo.accordion({"Raw Response JSON": mo.tree(_sp)}),
        ]
    )
    return


@app.cell
def _():
    arr_form = (
        mo.md("""
    ## Arrhythmia Analysis

    Configure detection thresholds, then submit to analyze the loaded test data.

    | Parameter | Value |
    |-----------|-------|
    | Bradycardia Threshold (BPM) | {brady} |
    | Tachycardia Threshold (BPM) | {tachy} |
    | Absolute Pause Threshold (s) | {abs_pause} |
    | Relative Pause Threshold (%) | {rel_pause} |
    """)
        .batch(
            brady=mo.ui.dropdown(options=["30", "35", "40", "45", "50", "55", "60"], value="50"),
            tachy=mo.ui.dropdown(options=["100", "110", "120", "130", "140", "150"], value="100"),
            abs_pause=mo.ui.dropdown(
                options=["1.5", "2.0", "2.5", "3.0", "3.5", "4.0", "4.5"], value="2.5"
            ),
            rel_pause=mo.ui.dropdown(options=["150", "175", "200"], value="200"),
        )
        .form()
    )
    arr_form
    return (arr_form,)


@app.cell
def _(arr_form, make_heartkey_request, test_data):
    mo.stop(
        arr_form.value is None,
        mo.md("*Configure thresholds above and submit to run arrhythmia analysis.*"),
    )

    _payload = {
        **test_data,
        "bradycardiaThreshold": int(arr_form.value["brady"]),
        "tachycardiaThreshold": int(arr_form.value["tachy"]),
        "absolutePauseThreshold": float(arr_form.value["abs_pause"]),
        "relativePauseThreshold": int(arr_form.value["rel_pause"]),
        "responseIndexFormat": "TIME",
        "responseTimeIndexUnit": "MILLISECONDS",
    }

    try:
        _resp = make_heartkey_request("POST", "api/arrhythmia-analysis", json_body=_payload)
        _resp.raise_for_status()
        _arr = _resp.json()
    except requests.exceptions.ConnectionError:
        mo.stop(True, mo.callout("Could not connect to the server.", kind="danger"))
    except requests.exceptions.HTTPError as e:
        mo.stop(
            True,
            mo.callout(f"HTTP {e.response.status_code}: {e.response.text}", kind="danger"),
        )

    # Heart rate trend
    _trend = _arr.get("heartRateTrend", {})
    _hr_min = _trend.get("min", "\u2014")
    _hr_max = _trend.get("max", "\u2014")
    _hr_avg = _trend.get("average", 0)

    # Rhythm burdens
    _rhythm_df = pd.DataFrame(
        [{"Rhythm": k, "Burden (%)": round(v, 2)} for k, v in _arr.get("rhythmBurdens", {}).items()]
    )

    # Beat burdens
    _beat_df = pd.DataFrame(
        [
            {"Beat Type": k, "Burden (%)": round(v, 2)}
            for k, v in _arr.get("beatBurdens", {}).items()
            if v is not None
        ]
    )

    # Arrhythmia classifications
    _class_df = pd.DataFrame(
        [
            {
                "Classification": c.get("arrClassification", "?"),
                "Duration (s)": round(c.get("durationTime", 0) / 1000, 1),
                "Start (ms)": c.get("startTimestampMs"),
                "End (ms)": c.get("endTimestampMs"),
                "HR Min": c.get("heartRateMetrics", {}).get("min"),
                "HR Max": c.get("heartRateMetrics", {}).get("max"),
                "HR Avg": c.get("heartRateMetrics", {}).get("avg"),
                "Beats": c.get("beatCount"),
            }
            for c in _arr.get("arrhythmiaClassifications", [])
        ]
    )

    # Heart rate over time chart
    _hr_data = _arr.get("heartRates", [])
    _hr_df = pd.DataFrame(
        [
            {"Time (s)": hr["timestampMs"] / 1000, "BPM": hr["heartRate"]}
            for hr in _hr_data
            if hr.get("timestampMs") is not None and hr.get("heartRate") is not None
        ]
    )

    _fig, _ax = plt.subplots(figsize=(10, 3))
    if not _hr_df.empty:
        _ax.plot(_hr_df["Time (s)"], _hr_df["BPM"], linewidth=1.5, color="#2563eb")
        _ax.set_xlabel("Time (s)")
        _ax.set_ylabel("BPM")
        _ax.set_title("Heart Rate Over Time")
        _ax.grid(True, alpha=0.3)
    plt.tight_layout()

    mo.vstack(
        [
            mo.md(f"""
    ### Heart Rate Trend

    | Min | Max | Average |
    |-----|-----|---------|
    | **{_hr_min} BPM** | **{_hr_max} BPM** | **{_hr_avg:.1f} BPM** |
        """),
            mo.md("### Heart Rate Over Time"),
            _fig if not _hr_df.empty else mo.md("_No heart rate data available._"),
            mo.md("### Arrhythmia Classifications"),
            mo.ui.table(_class_df) if not _class_df.empty else mo.md("_No classifications._"),
            mo.md("### Rhythm Burdens"),
            mo.ui.table(_rhythm_df) if not _rhythm_df.empty else mo.md("_No data._"),
            mo.md("### Beat Burdens"),
            mo.ui.table(_beat_df) if not _beat_df.empty else mo.md("_No data._"),
            mo.accordion({"Raw Response JSON": mo.tree(_arr)}),
        ]
    )
    return


if __name__ == "__main__":
    app.run()
