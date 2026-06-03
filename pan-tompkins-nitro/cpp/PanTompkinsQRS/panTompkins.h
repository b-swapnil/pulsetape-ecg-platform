/**
* ------------------------------------------------------------------------------*
* File: panTompkins.h                                                           *
*       Header for an ANSI-C implementation of Pan-Tompkins real-time QRS detec-*
*       tion algorithm                                                          *
* Author: Rafael de Moura Moreira <rafaelmmoreira@gmail.com>                    *
* License: MIT License                                                          *
* ------------------------------------------------------------------------------*
* MIT License                                                                   *
*                                                                               *
* Copyright (c) 2018 Rafael de Moura Moreira                                    *
*                                                                               *
* Permission is hereby granted, free of charge, to any person obtaining a copy  *
* of this software and associated documentation files (the "Software"), to deal *
* in the Software without restriction, including without limitation the rights  *
* to use, copy, modify, merge, publish, distribute, sublicense, and/or sell     *
* copies of the Software, and to permit persons to whom the Software is         *
* furnished to do so, subject to the following conditions:                      *
*                                                                               *
* The above copyright notice and this permission notice shall be included in all*
* copies or substantial portions of the Software.                               *
*                                                                               *
* THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR    *
* IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,      *
* FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE   *
* AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER        *
* LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, *
* OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE *
* SOFTWARE.                                                                     *
*-------------------------------------------------------------------------------*
*/

#ifndef PAN_TOMPKINS_H
#define PAN_TOMPKINS_H

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Data type for samples. Change to float/double if needed for your application.
 */
typedef int dataType;

/*
 * Default sampling frequency (Hz)
 */
#define PAN_TOMPKINS_DEFAULT_FS 360

/*
 * Internal buffer size. Must fit more than 1.66 times an RR interval.
 * At 60 BPM, RR = 1 second, so 1.66 seconds at 360 Hz = 600 samples.
 */
#define PAN_TOMPKINS_BUFFSIZE 600

/*
 * Opaque state structure - allows multiple independent detector instances.
 * Allocated by panTompkins_create(), freed by panTompkins_destroy().
 */
typedef struct PanTompkinsState PanTompkinsState;

/*
 * Result from processing a single sample.
 */
typedef struct {
    int qrs_detected;           /* 1 if QRS detected at this sample, 0 otherwise */
    unsigned long sample_index; /* Index of this sample (cumulative since create/reset) */
} PanTompkinsResult;

/*
 * Create a new Pan-Tompkins detector instance.
 *
 * Parameters:
 *   sampling_frequency: Sampling frequency in Hz (e.g., 360, 250, 500)
 *
 * Returns:
 *   Pointer to new state, or NULL on allocation failure.
 *   Caller must free with panTompkins_destroy().
 */
PanTompkinsState* panTompkins_create(int sampling_frequency);

/*
 * Destroy a detector instance and free its memory.
 *
 * Parameters:
 *   state: Pointer to state (may be NULL, which is a no-op)
 */
void panTompkins_destroy(PanTompkinsState* state);

/*
 * Reset a detector instance to its initial state.
 * Clears all buffers, thresholds, and counters while keeping the same
 * sampling frequency. Use this to start processing a new signal without
 * reallocating.
 *
 * Parameters:
 *   state: Pointer to state
 */
void panTompkins_reset(PanTompkinsState* state);

/*
 * Process a single sample (streaming mode).
 *
 * This is the primary API for real-time processing. Call once per sample.
 * The algorithm maintains state between calls, allowing true streaming.
 *
 * Parameters:
 *   state:  Pointer to state
 *   sample: The ECG sample value
 *
 * Returns:
 *   Result indicating whether a QRS was detected and the sample index.
 *
 * Note: Due to the algorithm's internal buffering and delay compensation,
 * QRS detections may be reported with a slight delay (typically 22 samples
 * at 360 Hz, scaling with sampling frequency).
 */
PanTompkinsResult panTompkins_process_sample(PanTompkinsState* state, dataType sample);

/*
 * Get the configured sampling frequency.
 *
 * Parameters:
 *   state: Pointer to state
 *
 * Returns:
 *   Sampling frequency in Hz
 */
int panTompkins_get_sampling_frequency(const PanTompkinsState* state);

/*
 * Get the total number of samples processed since create/reset.
 *
 * Parameters:
 *   state: Pointer to state
 *
 * Returns:
 *   Total sample count
 */
unsigned long panTompkins_get_sample_count(const PanTompkinsState* state);

/*
 * Get the total number of QRS complexes detected since create/reset.
 *
 * Parameters:
 *   state: Pointer to state
 *
 * Returns:
 *   Total QRS count
 */
unsigned long panTompkins_get_qrs_count(const PanTompkinsState* state);

/*
 * Get the sample index of the most recently detected QRS.
 *
 * Parameters:
 *   state: Pointer to state
 *
 * Returns:
 *   Sample index of last QRS, or 0 if none detected yet
 */
unsigned long panTompkins_get_last_qrs_index(const PanTompkinsState* state);

/*
 * Get the most recent RR interval in samples.
 *
 * Parameters:
 *   state: Pointer to state
 *
 * Returns:
 *   RR interval in samples, or 0 if fewer than 2 QRS detected
 */
unsigned long panTompkins_get_last_rr_interval(const PanTompkinsState* state);

#ifdef __cplusplus
}
#endif

#endif /* PAN_TOMPKINS_H */
