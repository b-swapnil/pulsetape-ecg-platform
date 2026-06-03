import marimo

__generated_with = "0.19.8"
app = marimo.App()


@app.cell
def _():
    import os

    import marimo as mo
    import matplotlib.pyplot as plt
    import pandas as pd
    from pandas import DataFrame

    return DataFrame, mo, os, pd, plt


@app.cell
def _(os, pd, plt):
    file_dir = "/pulsetape/scratch"
    print(file_dir)
    PROJECT_ROOT_PATH = os.path.realpath(os.path.dirname(file_dir))
    PAN_TOMPKINS_NITRO_PATH = os.path.realpath(
        os.path.join(PROJECT_ROOT_PATH, "pan-tompkins-nitro")
    )
    MOBILE_APP_PATH = os.path.realpath(os.path.join(PROJECT_ROOT_PATH, "pulsetape-ecg"))
    print(
        {
            "PROJECT_ROOT_PATH": PROJECT_ROOT_PATH,
            "PAN_TOMPKINS_NITRO_PATH": PAN_TOMPKINS_NITRO_PATH,
            "MOBILE_APP_PATH": MOBILE_APP_PATH,
        }
    )

    CSV_PATH = os.path.join(file_dir, "PulseTape ECG - ECG reference waveform.csv")

    # Load the ECG data
    ecg_data = pd.read_csv(CSV_PATH)

    # Extract timestamp and ECG signal columns
    timestamps = ecg_data.iloc[:, 0]
    ecg_signal = ecg_data.iloc[:, 2]

    # Signal ranges
    ecg_signal_min = ecg_signal.min()
    ecg_signal_max = ecg_signal.max()

    # Convert timestamps to time offset in seconds from the start
    time_offset_s = timestamps - timestamps.iloc[0]
    sampling_rate_hz = 1.0 / time_offset_s.diff().mean()

    # Create figure with two subplots
    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(12, 8))

    # Plot 1: Full ECG signal
    ax1.plot(time_offset_s, ecg_signal)
    ax1.set_xlabel("Time (seconds from start)")
    ax1.set_ylabel("ECG")
    ax1.set_title("ECG Signal - Full Range")
    ax1.grid(True, alpha=0.3)

    # Plot 2: Zoomed section (first 1/10th of the data)
    zoom_end_index = len(ecg_data) // 10
    ax2.plot(time_offset_s.iloc[:zoom_end_index], ecg_signal.iloc[:zoom_end_index])
    ax2.set_xlabel("Time (seconds from start)")
    ax2.set_ylabel("ECG")
    ax2.set_title(f"ECG Signal - Zoomed View (First {zoom_end_index} samples)")
    ax2.grid(True, alpha=0.3)

    plt.tight_layout()
    plt.show()

    # Print some useful metadata about the timestamps
    print(f"Start timestamp: {timestamps.iloc[0]:.5f}")
    print(f"End timestamp: {timestamps.iloc[-1]:.5f}")
    print(f"Total duration: {time_offset_s.iloc[-1]:.3f} seconds")
    print(f"Number of samples: {len(ecg_data)}")
    print(f"Average sampling interval: {time_offset_s.diff().mean() * 1000:.3f} ms")
    return (
        CSV_PATH,
        MOBILE_APP_PATH,
        PAN_TOMPKINS_NITRO_PATH,
        ecg_signal,
        sampling_rate_hz,
        time_offset_s,
    )


@app.cell
def _(CSV_PATH, MOBILE_APP_PATH):
    # Run it through the pan-tompkins CLI to get the processed results
    import subprocess

    results = subprocess.run(
        ["npx", "tsx", "./dev_tools/cli.ts", "runECGDataAgainstPanTompkins", "--csv", CSV_PATH],
        cwd=MOBILE_APP_PATH,
    )

    print("Pan-Tompkins CLI output:")
    print(results.stdout)
    return (subprocess,)


@app.cell
def _(
    CSV_PATH,
    DataFrame,
    MOBILE_APP_PATH,
    PAN_TOMPKINS_NITRO_PATH,
    os,
    pd,
    plt,
    subprocess,
):
    import tempfile
    from typing import Callable, List, Tuple

    def create_modded_csv_batch(
        batch_mutator: Callable[[DataFrame], DataFrame],
    ) -> Tuple[str, DataFrame]:
        """
        Create a temporary CSV file with modified ECG data using the provided mutator function.

        Returns:
            Path to the temporary CSV file
        """
        # Load original CSV
        original_ecg_data = pd.read_csv(CSV_PATH)

        # Apply batch_mutator to ECG signal column (assumed to be the third column)
        modified_ecg_data = original_ecg_data.copy()
        modified_ecg_data.iloc[:, 2] = batch_mutator(modified_ecg_data.iloc[:, 2])

        # Write to a temporary CSV file
        temp_file = tempfile.NamedTemporaryFile(delete=False, suffix=".csv")
        print(f"Creating temporary CSV at: {temp_file.name}")
        modified_ecg_data.to_csv(temp_file.name, index=False)

        return (temp_file.name, modified_ecg_data)

    def create_modded_csv(mutator: Callable[[int], int]) -> Tuple[str, DataFrame]:
        def batch_mutator(ecg_data: DataFrame):
            # Apply the mutator to each value in the ECG data (already extracted column)
            return ecg_data.apply(mutator)

        return create_modded_csv_batch(batch_mutator)

    def run_pan_tompkins_cli_directly(csv_path: str, sample_rate_hz: int | None = 360) -> List[int]:
        pan_tompkins_cli_bin_path = os.path.join(
            PAN_TOMPKINS_NITRO_PATH, "cpp", "PanTompkinsQRS", "pan-tompkins-cli"
        )
        assert os.path.exists(pan_tompkins_cli_bin_path)

        # Make sure to get CSV contents as `\n` delimited lines
        std_in_str = pd.read_csv(csv_path).to_csv(index=False, lineterminator="\n")

        # Run the Pan-Tompkins CLI binary directly
        process = subprocess.Popen(
            [pan_tompkins_cli_bin_path, "--sampleRateInHz", str(sample_rate_hz)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )

        stdout, stderr = process.communicate(input=std_in_str)

        if process.returncode != 0:
            print(f"Pan-Tompkins CLI stderr: {stderr}")
            raise RuntimeError(f"Pan-Tompkins CLI exited with code {process.returncode}")

        # Parse TSV output: original_value\tbeat_detected\tsample_index
        beat_indices: List[int] = []
        for line in stdout.strip().split("\n"):
            if not line:
                continue
            parts = line.split("\t")
            if len(parts) >= 3:
                original_value, beat_detected, sample_index = parts[0], parts[1], parts[2]
                if beat_detected == "1":
                    beat_indices.append(int(sample_index))

        return beat_indices

    def run_pan_tompkins(csv_path: str, sample_rate_hz: int | None = None) -> list[int]:
        """
        Run the Pan-Tompkins CLI and return detected beat indices.

        Args:
            csv_path: Path to the ECG CSV file
            sample_rate_hz: Optional sample rate override (uses CSV metadata if None)

        Returns:
            List of sample indices where beats were detected
        """
        cmd = [
            "npx",
            "tsx",
            "./dev_tools/cli.ts",
            "runECGDataAgainstPanTompkins",
            "--csv",
            csv_path,
        ]

        result = subprocess.run(cmd, cwd=MOBILE_APP_PATH, capture_output=True, text=True)

        # Parse beat indices from stdout
        beat_indices = []
        for line in result.stdout.splitlines():
            if line.startswith("Beat indices:"):
                indices_str = line.replace("Beat indices:", "").strip()
                beat_indices = [int(idx.strip()) for idx in indices_str.split(",") if idx.strip()]
                break

        return beat_indices

    def plot_ecg_with_beats(
        beat_indices: list[int],
        time_offset_s: pd.Series,
        ecg_signal: pd.Series,
        zoom_fraction: float = 0.1,
        start_fraction: float = 0.0,
        title: str | None = None,
        beat_color: str = "orange",
        beat_alpha: float = 0.4,
        beat_width_samples: int = 20,
        figsize: tuple[int, int] = (14, 6),
    ):
        """
        Plot ECG signal with detected beats overlaid as semi-transparent rectangles.

        Args:
            beat_indices: List of sample indices where beats were detected
            time_offset_s: Time series (seconds from start)
            ecg_signal: ECG signal values
            zoom_fraction: Fraction of total data to show (default 0.1 = 10%)
            start_fraction: Where to start the zoom window (default 0.0 = beginning)
            title: Custom plot title (auto-generated if None)
            beat_color: Color for beat markers
            beat_alpha: Transparency for beat markers (0-1)
            beat_width_samples: Width of beat rectangles in samples
            figsize: Figure size as (width, height)

        Returns:
            tuple of (fig, ax) for further customization
        """
        total_samples = len(ecg_signal)
        start_index = int(total_samples * start_fraction)
        end_index = start_index + int(total_samples * zoom_fraction)
        end_index = min(end_index, total_samples)  # Clamp to valid range

        fig, ax = plt.subplots(figsize=figsize)

        # Slice data to the zoom window
        time_slice = time_offset_s.iloc[start_index:end_index]
        ecg_slice = ecg_signal.iloc[start_index:end_index]

        # Plot the ECG signal
        ax.plot(time_slice, ecg_slice, color="blue", linewidth=0.8)

        # Calculate y-axis limits with padding
        y_min, y_max = ecg_slice.min(), ecg_slice.max()
        y_range = y_max - y_min
        y_min_padded = y_min - 0.05 * y_range
        y_max_padded = y_max + 0.05 * y_range

        # Calculate time delta per sample for rectangle width
        dt = time_offset_s.iloc[1] - time_offset_s.iloc[0]
        rect_width = dt * beat_width_samples

        # Overlay beat markers
        first_beat_in_range = True
        beats_in_range = 0
        for beat_idx in beat_indices:
            if start_index <= beat_idx < end_index:
                beat_time = time_offset_s.iloc[beat_idx]
                ax.axvspan(
                    beat_time - rect_width / 2,
                    beat_time + rect_width / 2,
                    alpha=beat_alpha,
                    color=beat_color,
                    label="Detected beat" if first_beat_in_range else None,
                )
                first_beat_in_range = False
                beats_in_range += 1

        # Labels and formatting
        ax.set_xlabel("Time (seconds from start)")
        ax.set_ylabel("ECG")
        if title is None:
            title = f"ECG with QRS Detection (samples {start_index}-{end_index})"
        ax.set_title(title)
        ax.set_ylim(y_min_padded, y_max_padded)
        ax.grid(True, alpha=0.3)
        if beats_in_range > 0:
            ax.legend(loc="upper right")

        plt.tight_layout()

        print(f"Showing samples {start_index}-{end_index} ({end_index - start_index} samples)")
        print(f"Beats in range: {beats_in_range} of {len(beat_indices)} total")

        return fig, ax

    return (
        create_modded_csv,
        create_modded_csv_batch,
        plot_ecg_with_beats,
        run_pan_tompkins,
        run_pan_tompkins_cli_directly,
    )


@app.cell
def _(
    PAN_TOMPKINS_NITRO_PATH,
    mo,
    os,
    pd,
    plot_ecg_with_beats,
    run_pan_tompkins_cli_directly,
):
    # Process the original reference test case
    def _run_reference_case():
        REFERENCE_CSV_SAMPLE_RATE_HZ = 360
        REFERENCE_CSV_PATH = os.path.join(
            PAN_TOMPKINS_NITRO_PATH, "cpp", "PanTompkinsQRS", "examples", "test_input.txt"
        )

        # We should reformat the

        reference_beat_indices = run_pan_tompkins_cli_directly(
            REFERENCE_CSV_PATH, sample_rate_hz=REFERENCE_CSV_SAMPLE_RATE_HZ
        )
        print(f"Reference beat indices: {reference_beat_indices}")

        # Use sample rate to build time index
        dt_ref = 1.0 / REFERENCE_CSV_SAMPLE_RATE_HZ
        time_offset_ref = pd.Series(
            [i * dt_ref for i in range(len(pd.read_csv(REFERENCE_CSV_PATH)))]
        )

        # Plot reference ECG with detected beats
        fig1, _ = plot_ecg_with_beats(
            reference_beat_indices,
            time_offset_ref,
            # csv is single column - ecg data in first column, but has leading zero (e.g. 0957)
            pd.read_csv(REFERENCE_CSV_PATH).iloc[:, 0],
            title="Reference ECG with Pan-Tompkins Detected Beats",
        )

        fig2, _ = plot_ecg_with_beats(
            reference_beat_indices,
            time_offset_ref,
            # csv is single column - ecg data in first column, but has leading zero (e.g. 0957)
            pd.read_csv(REFERENCE_CSV_PATH).iloc[:, 0],
            title="Reference ECG with Pan-Tompkins Detected Beats",
            zoom_fraction=0.005,
        )

        return mo.vstack([fig1, fig2])

    _run_reference_case()
    return


@app.cell
def _(
    CSV_PATH,
    ecg_signal,
    mo,
    plot_ecg_with_beats,
    run_pan_tompkins,
    time_offset_s,
):
    def _run():
        # Run detection and plot with the refactored functions
        beat_indices = run_pan_tompkins(CSV_PATH)
        print(f"Detected {len(beat_indices)} beats total")

        # Plot the first 10% of the signal
        fig1, _ = plot_ecg_with_beats(beat_indices, time_offset_s, ecg_signal)

        # Example: View a different section (middle of the recording)
        fig2, _ = plot_ecg_with_beats(
            beat_indices,
            time_offset_s,
            ecg_signal,
            start_fraction=0.4,
            zoom_fraction=0.1,
            title="Middle Section",
        )

        return mo.vstack([fig1, fig2])

    _run()
    return


@app.cell
def _(
    create_modded_csv,
    ecg_signal,
    plot_ecg_with_beats,
    run_pan_tompkins,
    time_offset_s,
):
    # Use moving average
    def _run():
        # Use moving average
        window_size = 20

        def modder(val: int, window_size: int = window_size, ecg_signal=ecg_signal):
            # Get the index of the value
            idx = ecg_signal[ecg_signal == val].index[0]
            # Calculate the moving average
            start_idx = max(0, idx - window_size // 2)
            end_idx = min(len(ecg_signal), idx + window_size // 2 + 1)
            return int(ecg_signal.iloc[start_idx:end_idx].mean())

        [modded_csv_path, modded_ecg_signal] = create_modded_csv(modder)
        beat_indices = run_pan_tompkins(modded_csv_path)
        print(f"Detected {len(beat_indices)} beats total")

        # Plot the first 10% of the signal
        return plot_ecg_with_beats(beat_indices, time_offset_s, modded_ecg_signal.iloc[:, 2])

    _run()
    return


@app.cell
def _(mo):
    notch_quality_factor = mo.ui.number(start=1, stop=100, step=10)
    notch_quality_factor
    return (notch_quality_factor,)


@app.cell
def _(
    create_modded_csv,
    ecg_signal,
    mo,
    notch_quality_factor,
    pd,
    plot_ecg_with_beats,
    plt,
    run_pan_tompkins,
    time_offset_s,
):
    from scipy import signal

    def _run():
        # Design 60 Hz notch filter for removing electrical noise
        # Using a notch filter at 60 Hz
        notch_frequency_hz = 60.0
        quality_factor = notch_quality_factor.value

        # Calculate sampling rate from the data
        _sampling_rate_hz = 1.0 / time_offset_s.diff().mean()
        print(f"Calculated sampling rate: {_sampling_rate_hz:.2f} Hz")

        # Design the notch filter
        b_notch, a_notch = signal.iirnotch(
            w0=notch_frequency_hz,
            Q=quality_factor,
            fs=_sampling_rate_hz,
        )

        # Apply the filter to the original ECG signal
        ecg_signal_filtered = signal.filtfilt(b_notch, a_notch, ecg_signal)

        # Create a modder function that applies the notch filter
        def notch_filter_modder(
            val: int, ecg_signal_filtered=ecg_signal_filtered, ecg_signal=ecg_signal
        ) -> int:
            """Apply 60 Hz notch filter by looking up the filtered value at this sample's index."""
            idx = ecg_signal[ecg_signal == val].index[0]
            return int(ecg_signal_filtered[idx])

        # Create modified CSV with filtered data
        [filtered_csv_path, filtered_ecg_data] = create_modded_csv(notch_filter_modder)

        # Run beat detection on filtered data
        filtered_beat_indices = run_pan_tompkins(filtered_csv_path)
        print(f"Detected {len(filtered_beat_indices)} beats total (filtered)")
        print(f"Original detection: {len(filtered_beat_indices)} beats")

        # Plot comparison: original vs filtered
        fig, (ax_orig, ax_filt) = plt.subplots(2, 1, figsize=(14, 10))

        # Original signal with beats
        zoom_fraction = 0.05
        start_fraction = 0.0
        total_samples = len(ecg_signal)
        start_index = int(total_samples * start_fraction)
        end_index = start_index + int(total_samples * zoom_fraction)

        time_slice = time_offset_s.iloc[start_index:end_index]
        ecg_slice_orig = ecg_signal.iloc[start_index:end_index]
        ecg_slice_filt = pd.Series(
            ecg_signal_filtered[start_index:end_index], index=ecg_slice_orig.index
        )

        # Plot original
        ax_orig.plot(time_slice, ecg_slice_orig, color="blue", linewidth=0.8)
        ax_orig.set_xlabel("Time (seconds from start)")
        ax_orig.set_ylabel("ECG")
        ax_orig.set_title("Original ECG Signal")
        ax_orig.grid(True, alpha=0.3)

        # Plot filtered
        ax_filt.plot(time_slice, ecg_slice_filt, color="green", linewidth=0.8)
        ax_filt.set_xlabel("Time (seconds from start)")
        ax_filt.set_ylabel("ECG")
        ax_filt.set_title("60 Hz Notch Filtered ECG Signal")
        ax_filt.grid(True, alpha=0.3)

        # Plot filtered signal with detected beats
        final, _ = plot_ecg_with_beats(
            filtered_beat_indices,
            time_offset_s,
            pd.Series(ecg_signal_filtered, index=ecg_signal.index),
            title="60 Hz Notch Filtered ECG with Beat Detection",
        )

        return mo.vstack([fig, final])

    _run()
    return


@app.cell
def _():
    return


@app.cell
def _(
    create_modded_csv_batch,
    plot_ecg_with_beats,
    run_pan_tompkins,
    sampling_rate_hz,
    time_offset_s,
):
    from scipy.signal import butter, filtfilt

    def _bandpass(ecg, fs, low=5, high=15, order=2):
        b, a = butter(order, [low/(fs/2), high/(fs/2)], btype='band')
        return filtfilt(b, a, ecg)

    def _highpass(ecg, fs, cutoff=0.5, order=2):
        b, a = butter(order, cutoff / (fs / 2), btype="high")
        return filtfilt(b, a, ecg)

    def _run():
        [modded_csv_path, modded_ecg_signal] = create_modded_csv_batch(lambda data_frame: _bandpass(data_frame, sampling_rate_hz))
        beat_indices = run_pan_tompkins(modded_csv_path)
        print(f"Detected {len(beat_indices)} beats total")

        # Plot the first 10% of the signal
        return plot_ecg_with_beats(beat_indices, time_offset_s, modded_ecg_signal.iloc[:, 2])

    _run()
    return butter, filtfilt


@app.cell
def _(
    create_modded_csv_batch,
    plot_ecg_with_beats,
    run_pan_tompkins,
    sampling_rate_hz,
    time_offset_s,
):
    from scipy.signal import medfilt

    def _median_baseline_remove(ecg, fs, win_sec=1):
        win = int(win_sec * fs)
        if win % 2 == 0:
            win += 1
        baseline = medfilt(ecg, win)
        return ecg - baseline

    def _run():
        [modded_csv_path, modded_ecg_signal] = create_modded_csv_batch(lambda data_frame: _median_baseline_remove(data_frame, sampling_rate_hz))
        beat_indices = run_pan_tompkins(modded_csv_path)
        print(f"Detected {len(beat_indices)} beats total")

        # Plot the first 10% of the signal
        return plot_ecg_with_beats(beat_indices, time_offset_s, modded_ecg_signal.iloc[:, 2])

    _run()
    return


@app.cell
def _(mo):
    bandpass_form = mo.md("""
    {low}
    {high}
    {order}
    {moving_window_ms}

    """).batch(
        low=mo.ui.number(start=0.1, stop=50, step=0.01, value=5, label="Low cutoff (Hz)"),
        high=mo.ui.number(start=1, stop=100, step=0.5, value=15, label="High cutoff (Hz)"),
        order=mo.ui.number(start=1, stop=10, step=1, value=2, label="Filter order"),
        moving_window_ms=mo.ui.number(value=150, label="Moving Window (ms)")
    ).form()
    bandpass_form
    return (bandpass_form,)


@app.cell
def _(
    bandpass_form,
    butter,
    create_modded_csv_batch,
    filtfilt,
    mo,
    plot_ecg_with_beats,
    run_pan_tompkins,
    sampling_rate_hz,
    time_offset_s,
):
    import numpy as np

    mo.stop(bandpass_form.value is None, mo.md("Submit the bandpass filter form above to run."))

    low = bandpass_form.value["low"]
    high = bandpass_form.value["high"]
    order = bandpass_form.value["order"]
    moving_window_ms = bandpass_form.value["moving_window_ms"]

    def _bandpass(ecg, fs):
        b, a = butter(order, [low/(fs/2), high/(fs/2)], btype='band')
        return filtfilt(b, a, ecg)

    def _pan_tompkins_preprocess(ecg, fs):
        # Band-pass
        ecg_bp = _bandpass(ecg, fs)

        # Derivative
        diff = np.diff(ecg_bp, prepend=ecg_bp[0])

        # Square
        squared = diff ** 2

        # Moving window integration (e.g. 150ms)
        win = int((moving_window_ms / 1000) * fs)
        mwa = np.convolve(squared, np.ones(win)/win, mode='same')

        return mwa

    def _run():
        [modded_csv_path, modded_ecg_signal] = create_modded_csv_batch(lambda data_frame: _pan_tompkins_preprocess(data_frame, sampling_rate_hz))
        beat_indices = run_pan_tompkins(modded_csv_path)
        print(f"Detected {len(beat_indices)} beats total (low={low}, high={high}, order={order})")

        # Plot the first 10% of the signal
        return plot_ecg_with_beats(beat_indices, time_offset_s, modded_ecg_signal.iloc[:, 2])

    _run()
    return high, low, order


@app.cell
def _(
    butter,
    create_modded_csv_batch,
    filtfilt,
    high,
    low,
    order,
    plot_ecg_with_beats,
    run_pan_tompkins,
    sampling_rate_hz,
    time_offset_s,
):
    def _qrs_band(ecg, fs, low=8, high=20, order=2):
        b, a = butter(order, [low/(fs/2), high/(fs/2)], btype='band')
        return filtfilt(b, a, ecg)

    def _run():
        [modded_csv_path, modded_ecg_signal] = create_modded_csv_batch(lambda data_frame: _qrs_band(data_frame, sampling_rate_hz))
        beat_indices = run_pan_tompkins(modded_csv_path)
        print(f"Detected {len(beat_indices)} beats total (low={low}, high={high}, order={order})")

        # Plot the first 10% of the signal
        return plot_ecg_with_beats(beat_indices, time_offset_s, modded_ecg_signal.iloc[:, 2])

    _run()
    return


if __name__ == "__main__":
    app.run()
