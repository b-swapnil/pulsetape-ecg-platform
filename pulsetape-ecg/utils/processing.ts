/**
 * Streaming Pan-Tompkins preprocessor — all 5 stages, sample-by-sample.
 *
 * 1) High-pass filter (removes baseline wander)
 * 2) Low-pass filter (attenuates high-frequency noise)
 * 3) Derivative (first difference)
 * 4) Squaring
 * 5) Moving window integration (causal trailing window)
 *
 * Default parameters (lowCut=8, highCut=20, movingWindowMs=90) were tuned
 * experimentally — see pan-tompkins-nitro/pan-tompkins-cli.marimo.py
 */
export class StreamingPanTompkinsPreprocessor {
    // Stage 1-2: bandpass filter state
    private hpPrevInput = 0;
    private hpPrevOutput = 0;
    private lpPrevOutput = 0;
    private readonly alphaHP: number;
    private readonly alphaLP: number;

    // Stage 3: derivative state
    private prevBandpassOutput = 0;

    // Stage 5: MWI state (causal trailing window)
    private readonly mwiBuffer: Float64Array;
    private readonly mwiWindowSize: number;
    private mwiWriteIdx = 0;
    private mwiSum = 0;
    private mwiSampleCount = 0;

    /**
     * @param sampleRateHz Sampling frequency (Hz)
     * @param lowCut High-pass cutoff (Hz) — removes baseline wander
     * @param highCut Low-pass cutoff (Hz) — attenuates high-frequency noise
     * @param movingWindowMs Integration window width (ms)
     */
    constructor(sampleRateHz: number, lowCut = 8, highCut = 20, movingWindowMs = 90) {
        const dt = 1 / sampleRateHz;

        // High-pass coefficient
        const RC = 1 / (2 * Math.PI * lowCut);
        this.alphaHP = RC / (RC + dt);

        // Low-pass coefficient
        const RC2 = 1 / (2 * Math.PI * highCut);
        this.alphaLP = dt / (RC2 + dt);

        // MWI ring buffer
        this.mwiWindowSize = Math.max(1, Math.floor((movingWindowMs / 1000) * sampleRateHz));
        this.mwiBuffer = new Float64Array(this.mwiWindowSize);
    }

    /** Process a single raw ECG sample through the full 5-stage pipeline. */
    processSample(rawValue: number): number {
        // Stage 1: High-pass — y[n] = alpha * (y[n-1] + x[n] - x[n-1])
        const hpOutput = this.alphaHP * (this.hpPrevOutput + rawValue - this.hpPrevInput);
        this.hpPrevInput = rawValue;
        this.hpPrevOutput = hpOutput;

        // Stage 2: Low-pass — y[n] = alpha * x[n] + (1 - alpha) * y[n-1]
        const lpOutput = this.alphaLP * hpOutput + (1 - this.alphaLP) * this.lpPrevOutput;
        this.lpPrevOutput = lpOutput;

        // Stage 3: Derivative (first difference of bandpass output)
        const deriv = lpOutput - this.prevBandpassOutput;
        this.prevBandpassOutput = lpOutput;

        // Stage 4: Squaring
        const squared = deriv * deriv;

        // Stage 5: Moving window integration (causal trailing window)
        // Subtract the value being overwritten, add the new one
        this.mwiSum -= this.mwiBuffer[this.mwiWriteIdx];
        this.mwiBuffer[this.mwiWriteIdx] = squared;
        this.mwiSum += squared;
        this.mwiWriteIdx = (this.mwiWriteIdx + 1) % this.mwiWindowSize;
        this.mwiSampleCount = Math.min(this.mwiSampleCount + 1, this.mwiWindowSize);

        return this.mwiSum / this.mwiSampleCount;
    }

    /** Reset all filter state (e.g. when starting a new session). */
    reset(): void {
        this.hpPrevInput = 0;
        this.hpPrevOutput = 0;
        this.lpPrevOutput = 0;
        this.prevBandpassOutput = 0;
        this.mwiBuffer.fill(0);
        this.mwiWriteIdx = 0;
        this.mwiSum = 0;
        this.mwiSampleCount = 0;
    }
}
