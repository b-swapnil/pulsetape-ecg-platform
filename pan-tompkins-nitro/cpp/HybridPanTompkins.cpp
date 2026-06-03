#include "HybridPanTompkins.hpp"
#include <stdexcept>
#include <NitroModules/NitroLogger.hpp>

// Link to the C library
extern "C" {
#include "panTompkins.h"
}

// Logging macro wrapping Nitro's Logger
#define PT_LOG(format, ...) \
    margelo::nitro::Logger::log(margelo::nitro::LogLevel::Debug, "PanTompkins", format, ##__VA_ARGS__)

namespace margelo::nitro::pantompkinsnitro {

HybridPanTompkins::HybridPanTompkins(int samplingFrequency)
    : HybridObject(HybridPanTompkinsSpec::TAG)
    , HybridPanTompkinsSpec()
    , state_(nullptr)
    , samplingFrequency_(samplingFrequency)
{
    PT_LOG("Creating detector with fs=%d", samplingFrequency);
    state_ = panTompkins_create(samplingFrequency);
    PT_LOG("panTompkins_create returned %p", (void*)state_);
    if (state_ == nullptr) {
        PT_LOG("state_ is NULL, throwing exception");
        throw std::runtime_error("Failed to create Pan-Tompkins detector state - malloc may have failed");
    }
    PT_LOG("Detector created successfully");
}

HybridPanTompkins::~HybridPanTompkins() {
    if (state_ != nullptr) {
        panTompkins_destroy(state_);
        state_ = nullptr;
    }
}

double HybridPanTompkins::getSamplingFrequency() {
    return static_cast<double>(samplingFrequency_);
}

double HybridPanTompkins::getSampleCount() {
    return static_cast<double>(panTompkins_get_sample_count(state_));
}

double HybridPanTompkins::getQrsCount() {
    return static_cast<double>(panTompkins_get_qrs_count(state_));
}

double HybridPanTompkins::getLastQrsIndex() {
    return static_cast<double>(panTompkins_get_last_qrs_index(state_));
}

double HybridPanTompkins::getLastRRInterval() {
    return static_cast<double>(panTompkins_get_last_rr_interval(state_));
}

QrsDetectionResult HybridPanTompkins::processSample(double sample) {
    PanTompkinsResult cResult = panTompkins_process_sample(state_, static_cast<dataType>(sample));

    return QrsDetectionResult(
        cResult.qrs_detected != 0,
        static_cast<double>(cResult.sample_index)
    );
}

std::vector<QrsDetectionResult> HybridPanTompkins::processSamples(const std::vector<double>& samples) {
    std::vector<QrsDetectionResult> results;
    results.reserve(samples.size());

    for (const auto& sample : samples) {
        results.push_back(processSample(sample));
    }

    return results;
}

void HybridPanTompkins::reset() {
    panTompkins_reset(state_);
}

void HybridPanTompkins::configure(double samplingFrequency) {
    int newFs = static_cast<int>(samplingFrequency);

    // Destroy existing state and create new one with the new sampling frequency
    if (state_ != nullptr) {
        panTompkins_destroy(state_);
    }

    samplingFrequency_ = newFs;
    state_ = panTompkins_create(newFs);

    if (state_ == nullptr) {
        throw std::runtime_error("Failed to create Pan-Tompkins detector state");
    }
}

} // namespace margelo::nitro::pantompkinsnitro
