import { type HybridObject } from 'react-native-nitro-modules';

/**
 * Result from processing a single sample.
 */
export interface QrsDetectionResult {
    /** True if a QRS complex (R-peak) was detected */
    qrsDetected: boolean;
    /** The sample index (cumulative since creation or last reset) */
    sampleIndex: number;
}

/**
 * Pan-Tompkins QRS detection algorithm interface.
 *
 * This module implements the Pan-Tompkins real-time QRS detection algorithm
 * for ECG signal processing. The algorithm uses a series of filters (DC block,
 * low-pass, high-pass, derivative, squaring, and moving-window integration)
 * followed by adaptive thresholding to detect R-peaks in ECG signals.
 *
 * Each instance maintains its own state, allowing multiple independent detectors
 * to run concurrently with different sampling frequencies.
 *
 * The algorithm has a ~2 second learning phase where adaptive thresholds stabilize.
 * For best results, ensure continuous sample streaming during this period.
 */
export interface PanTompkins extends HybridObject<{ ios: 'c++'; android: 'c++' }> {
    /**
     * The sampling frequency this detector was created with (Hz).
     */
    readonly samplingFrequency: number;

    /**
     * Total number of samples processed since creation or last reset.
     */
    readonly sampleCount: number;

    /**
     * Total number of QRS complexes detected since creation or last reset.
     */
    readonly qrsCount: number;

    /**
     * Sample index of the most recently detected QRS.
     * Returns 0 if no QRS has been detected yet.
     */
    readonly lastQrsIndex: number;

    /**
     * Most recent RR interval in samples.
     * Returns 0 if fewer than 2 QRS complexes have been detected.
     *
     * To convert to BPM: `60 * samplingFrequency / lastRRInterval`
     */
    readonly lastRRInterval: number;

    /**
     * Process a single ECG sample (streaming mode).
     *
     * This is the primary API for real-time processing. Call once per sample.
     * The algorithm maintains state between calls, allowing true streaming.
     *
     * @param sample - The ECG sample value (as integer)
     * @returns Result indicating whether a QRS was detected at this sample
     */
    processSample(sample: number): QrsDetectionResult;

    /**
     * Process multiple samples at once.
     *
     * Convenience method that calls processSample for each sample.
     * State is maintained across all samples in the batch.
     *
     * @param samples - Array of ECG sample values
     * @returns Array of results, one per input sample
     */
    processSamples(samples: number[]): QrsDetectionResult[];

    /**
     * Reset the detector to its initial state.
     *
     * Clears all buffers, thresholds, and counters while keeping the same
     * sampling frequency. Use this to start processing a new signal without
     * creating a new detector instance.
     */
    reset(): void;

    /**
     * Configure the detector with a new sampling frequency.
     *
     * This reinitializes the detector with the specified sampling frequency,
     * clearing all state. Can be called at any time, but typically called
     * once after creation before processing begins.
     *
     * @param samplingFrequency - Sampling frequency in Hz
     */
    configure(samplingFrequency: number): void;
}
