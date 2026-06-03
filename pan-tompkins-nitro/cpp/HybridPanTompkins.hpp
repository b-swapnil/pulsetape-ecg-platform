#pragma once

#include "HybridPanTompkinsSpec.hpp"
#include <vector>

// Forward declaration of the C library state
extern "C" {
    struct PanTompkinsState;
}

namespace margelo::nitro::pantompkinsnitro {

/**
 * C++ implementation of the PanTompkins HybridObject.
 *
 * This class wraps the vendored Pan-Tompkins C library to expose it
 * via Nitro modules. Each instance maintains its own detector state,
 * allowing multiple independent detectors with different sampling frequencies.
 */
class HybridPanTompkins : public HybridPanTompkinsSpec {
public:
    /**
     * Create a new detector with the specified sampling frequency.
     * @param samplingFrequency Sampling frequency in Hz (default: 360)
     */
    explicit HybridPanTompkins(int samplingFrequency = 360);
    ~HybridPanTompkins();

    // Prevent copying (the C state is owned by this instance)
    HybridPanTompkins(const HybridPanTompkins&) = delete;
    HybridPanTompkins& operator=(const HybridPanTompkins&) = delete;

    // Properties
    double getSamplingFrequency() override;
    double getSampleCount() override;
    double getQrsCount() override;
    double getLastQrsIndex() override;
    double getLastRRInterval() override;

    // Methods
    QrsDetectionResult processSample(double sample) override;
    std::vector<QrsDetectionResult> processSamples(const std::vector<double>& samples) override;
    void reset() override;
    void configure(double samplingFrequency) override;

private:
    PanTompkinsState* state_;
    int samplingFrequency_;
};

} // namespace margelo::nitro::pantompkinsnitro
