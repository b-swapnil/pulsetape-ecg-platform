import { NitroModules } from 'react-native-nitro-modules';
import type { PanTompkins, QrsDetectionResult } from './specs/PanTompkins.nitro';

// Re-export types for consumers
export type { PanTompkins, QrsDetectionResult };

/** Default sampling frequency in Hz (matches the original Pan-Tompkins paper) */
export const DEFAULT_SAMPLING_FREQUENCY = 360;

/**
 * Create a new Pan-Tompkins QRS detector instance.
 *
 * The Pan-Tompkins algorithm is used for real-time QRS detection in ECG signals.
 * It uses a series of filters followed by adaptive thresholding to identify R-peaks.
 *
 * Each instance maintains its own state, allowing multiple independent detectors
 * to run concurrently (e.g., one for each ECG lead or different devices).
 *
 * @example
 * ```typescript
 * import { createPanTompkinsDetector } from 'pan-tompkins-nitro';
 *
 * // Create a detector at 250 Hz sampling rate
 * const detector = createPanTompkinsDetector(250);
 *
 * // Process samples one at a time (streaming mode)
 * for (const sample of ecgSamples) {
 *   const result = detector.processSample(sample);
 *   if (result.qrsDetected) {
 *     console.log(`R-peak at sample ${result.sampleIndex}`);
 *   }
 * }
 *
 * // Or process in batches (state is maintained across calls)
 * const results = detector.processSamples(ecgSamples);
 *
 * // Get current heart rate
 * if (detector.lastRRInterval > 0) {
 *   const bpm = 60 * detector.samplingFrequency / detector.lastRRInterval;
 *   console.log(`Heart rate: ${bpm.toFixed(0)} BPM`);
 * }
 *
 * // Reset for a new signal (keeps same sampling frequency)
 * detector.reset();
 * ```
 *
 * @param samplingFrequency - Sampling frequency in Hz (default: 360)
 * @returns A PanTompkins detector instance
 */
export function createPanTompkinsDetector(samplingFrequency: number = DEFAULT_SAMPLING_FREQUENCY): PanTompkins {
    const detector = NitroModules.createHybridObject<PanTompkins>('PanTompkins');

    // Configure with the specified sampling frequency if different from default
    if (samplingFrequency !== DEFAULT_SAMPLING_FREQUENCY) {
        detector.configure(samplingFrequency);
    }

    return detector;
}
