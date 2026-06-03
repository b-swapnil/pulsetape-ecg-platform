import type { PanTompkins } from 'pan-tompkins-nitro';

export const createPanTompkinsDetector: typeof import('pan-tompkins-nitro').createPanTompkinsDetector = (
    sampleRateInHz,
) => {
    let sampleIndex = 0;
    const mockPanTompkins: Partial<PanTompkins> = {
        processSample: (sample) => ({
            sampleIndex: ++sampleIndex,
            qrsDetected: false,
        }),
    };

    return mockPanTompkins as PanTompkins;
};
