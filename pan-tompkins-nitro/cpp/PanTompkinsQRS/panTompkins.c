/**
* ------------------------------------------------------------------------------*
* File: panTompkins.c                                                           *
*       ANSI-C implementation of Pan-Tompkins real-time QRS detection algorithm *
* Author: Rafael de Moura Moreira <rafaelmmoreira@gmail.com>                    *
* License: MIT License                                                          *
* ------------------------------------------------------------------------------*
* ---------------------------------- HISTORY ---------------------------------- *
*    date   |    author    |                     description                    *
* ----------| -------------| ---------------------------------------------------*
* 2019/04/11| Rafael M. M. | - Fixed moving-window integral.                    *
*           |              | - Fixed how to find the correct sample with the    *
*           |              | last QRS.                                          *
*           |              | - Replaced constant value in code by its #define.  *
*           |              | - Added some casting on comparisons to get rid of  *
*           |              | compiler warnings.                                 *
* 2019/04/15| Rafael M. M. | - Removed delay added to the output by the filters.*
*           |              | - Fixed multiple detection of the same peak.       *
* 2019/04/16| Rafael M. M. | - Added output buffer to correctly output a peak   *
*           |              | found by back searching using the 2nd thresholds.  *
* 2019/04/23| Rafael M. M. | - Improved comparison of slopes.                   *
*           |              | - Fixed formula to obtain the correct sample from  *
*           |              | the buffer on the back search.                     *
* 2025/01   | Refactored   | - Converted to instance-based API (no globals)     *
*           |              | - Added streaming sample-by-sample processing      *
*           |              | - Configurable sampling frequency per instance     *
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

#include "panTompkins.h"
#include <stdlib.h>
#include <string.h>

#define BUFFSIZE PAN_TOMPKINS_BUFFSIZE

/*
 * Internal state structure definition.
 * This holds all algorithm state, allowing multiple independent instances.
 */
struct PanTompkinsState {
    /* Configuration */
    int fs;           /* Sampling frequency */
    int window_size;  /* Integration window size in samples (~150ms) */
    int delay;        /* Filter delay in samples (~61ms) */

    /* Signal buffers */
    dataType signal[BUFFSIZE];
    dataType dcblock[BUFFSIZE];
    dataType lowpass[BUFFSIZE];
    dataType highpass[BUFFSIZE];
    dataType derivative[BUFFSIZE];
    dataType squared[BUFFSIZE];
    dataType integral[BUFFSIZE];
    dataType outputSignal[BUFFSIZE];

    /* RR interval tracking */
    int rr1[8];       /* Last 8 RR intervals */
    int rr2[8];       /* Last 8 "normal" RR intervals */
    int rravg1;       /* Average of rr1 */
    int rravg2;       /* Average of rr2 */
    int rrlow;        /* Lower bound for normal RR (0.92 * rravg2) */
    int rrhigh;       /* Upper bound for normal RR (1.16 * rravg2) */
    int rrmiss;       /* Threshold for missed beat (1.66 * rravg2) */

    /* Counters and indices */
    unsigned long sample_count;    /* Total samples processed */
    unsigned long last_qrs_sample; /* Sample index of last detected QRS */
    unsigned long last_slope;      /* Squared slope at last QRS */
    unsigned long qrs_count;       /* Total QRS complexes detected */
    int current;                   /* Current position in circular buffer */

    /* Adaptive thresholds */
    dataType peak_i;        /* Peak value (integrator) */
    dataType peak_f;        /* Peak value (filtered) */
    dataType threshold_i1;  /* Primary threshold (integrator) */
    dataType threshold_i2;  /* Secondary threshold (integrator) */
    dataType threshold_f1;  /* Primary threshold (filtered) */
    dataType threshold_f2;  /* Secondary threshold (filtered) */
    dataType spk_i;         /* Signal peak estimate (integrator) */
    dataType spk_f;         /* Signal peak estimate (filtered) */
    dataType npk_i;         /* Noise peak estimate (integrator) */
    dataType npk_f;         /* Noise peak estimate (filtered) */

    /* Flags */
    int regular;          /* Is heart rate regular? */

    /* Output buffering for delayed results */
    int output_buffer_ready;  /* Have we passed the initial delay? */
    unsigned long output_index; /* Which sample index we're outputting */
};

/*
 * Initialize state values (called by create and reset).
 */
static void init_state_values(PanTompkinsState* state)
{
    int i;

    /* Clear all buffers */
    memset(state->signal, 0, sizeof(state->signal));
    memset(state->dcblock, 0, sizeof(state->dcblock));
    memset(state->lowpass, 0, sizeof(state->lowpass));
    memset(state->highpass, 0, sizeof(state->highpass));
    memset(state->derivative, 0, sizeof(state->derivative));
    memset(state->squared, 0, sizeof(state->squared));
    memset(state->integral, 0, sizeof(state->integral));
    memset(state->outputSignal, 0, sizeof(state->outputSignal));

    /* Initialize RR arrays */
    for (i = 0; i < 8; i++) {
        state->rr1[i] = 0;
        state->rr2[i] = 0;
    }
    state->rravg1 = 0;
    state->rravg2 = 0;
    state->rrlow = 0;
    state->rrhigh = 0;
    state->rrmiss = 0;

    /* Reset counters */
    state->sample_count = 0;
    state->last_qrs_sample = 0;
    state->last_slope = 0;
    state->qrs_count = 0;
    state->current = 0;

    /* Reset thresholds */
    state->peak_i = 0;
    state->peak_f = 0;
    state->threshold_i1 = 0;
    state->threshold_i2 = 0;
    state->threshold_f1 = 0;
    state->threshold_f2 = 0;
    state->spk_i = 0;
    state->spk_f = 0;
    state->npk_i = 0;
    state->npk_f = 0;

    /* Reset flags */
    state->regular = 1;
    state->output_buffer_ready = 0;
    state->output_index = 0;
}

PanTompkinsState* panTompkins_create(int sampling_frequency)
{
    PanTompkinsState* state = (PanTompkinsState*)malloc(sizeof(PanTompkinsState));

    if (state == NULL) {
        return NULL;
    }

    /* Set configuration based on sampling frequency */
    state->fs = sampling_frequency;

    /* Window size: ~150ms worth of samples (as recommended in the original paper) */
    state->window_size = (int)(sampling_frequency * 0.15 + 0.5);
    if (state->window_size < 1) {
        state->window_size = 1;
    }

    /* Filter delay: ~61ms worth of samples (empirically determined at 360 Hz) */
    state->delay = (int)(sampling_frequency * 0.061 + 0.5);

    /* Initialize all state values */
    init_state_values(state);

    return state;
}

void panTompkins_destroy(PanTompkinsState* state)
{
    if (state != NULL) {
        free(state);
    }
}

void panTompkins_reset(PanTompkinsState* state)
{
    if (state != NULL) {
        init_state_values(state);
    }
}

int panTompkins_get_sampling_frequency(const PanTompkinsState* state)
{
    return state ? state->fs : 0;
}

unsigned long panTompkins_get_sample_count(const PanTompkinsState* state)
{
    return state ? state->sample_count : 0;
}

unsigned long panTompkins_get_qrs_count(const PanTompkinsState* state)
{
    return state ? state->qrs_count : 0;
}

unsigned long panTompkins_get_last_qrs_index(const PanTompkinsState* state)
{
    return state ? state->last_qrs_sample : 0;
}

unsigned long panTompkins_get_last_rr_interval(const PanTompkinsState* state)
{
    if (state == NULL || state->qrs_count < 2) {
        return 0;
    }
    return (unsigned long)state->rr1[7];
}

PanTompkinsResult panTompkins_process_sample(PanTompkinsState* state, dataType sample)
{
    PanTompkinsResult result = {0, 0};
    int i, j;
    int qrs = 0;
    int prev_regular;
    unsigned long current_slope;
    int current;
    int back_search_qrs_index = -1;

    if (state == NULL) {
        return result;
    }

    /* Update buffer position */
    if (state->sample_count >= BUFFSIZE) {
        /* Shift buffers */
        for (i = 0; i < BUFFSIZE - 1; i++) {
            state->signal[i] = state->signal[i + 1];
            state->dcblock[i] = state->dcblock[i + 1];
            state->lowpass[i] = state->lowpass[i + 1];
            state->highpass[i] = state->highpass[i + 1];
            state->derivative[i] = state->derivative[i + 1];
            state->squared[i] = state->squared[i + 1];
            state->integral[i] = state->integral[i + 1];
            state->outputSignal[i] = state->outputSignal[i + 1];
        }
        current = BUFFSIZE - 1;
    } else {
        current = (int)state->sample_count;
    }
    state->current = current;

    /* Store new sample */
    state->signal[current] = sample;
    state->sample_count++;

    /* DC Block filter */
    if (current >= 1) {
        state->dcblock[current] = state->signal[current] - state->signal[current - 1]
                                  + (dataType)(0.995 * state->dcblock[current - 1]);
    } else {
        state->dcblock[current] = 0;
    }

    /* Low Pass filter
     * y(nT) = 2y(nT - T) - y(nT - 2T) + x(nT) - 2x(nT - 6T) + x(nT - 12T) */
    state->lowpass[current] = state->dcblock[current];
    if (current >= 1) {
        state->lowpass[current] += 2 * state->lowpass[current - 1];
    }
    if (current >= 2) {
        state->lowpass[current] -= state->lowpass[current - 2];
    }
    if (current >= 6) {
        state->lowpass[current] -= 2 * state->dcblock[current - 6];
    }
    if (current >= 12) {
        state->lowpass[current] += state->dcblock[current - 12];
    }

    /* High Pass filter
     * y(nT) = 32x(nT - 16T) - [y(nT - T) + x(nT) - x(nT - 32T)] */
    state->highpass[current] = -state->lowpass[current];
    if (current >= 1) {
        state->highpass[current] -= state->highpass[current - 1];
    }
    if (current >= 16) {
        state->highpass[current] += 32 * state->lowpass[current - 16];
    }
    if (current >= 32) {
        state->highpass[current] += state->lowpass[current - 32];
    }

    /* Derivative filter (central difference method) */
    state->derivative[current] = state->highpass[current];
    if (current > 0) {
        state->derivative[current] -= state->highpass[current - 1];
    }

    /* Squaring */
    state->squared[current] = state->derivative[current] * state->derivative[current];

    /* Moving-Window Integration */
    state->integral[current] = 0;
    for (i = 0; i < state->window_size; i++) {
        if (current >= i) {
            state->integral[current] += state->squared[current - i];
        } else {
            break;
        }
    }
    if (i > 0) {
        state->integral[current] /= (dataType)i;
    }

    /* QRS Detection Logic */
    qrs = 0;

    /* If above thresholds, it's a peak candidate */
    if (state->integral[current] >= state->threshold_i1 ||
        state->highpass[current] >= state->threshold_f1) {
        state->peak_i = state->integral[current];
        state->peak_f = state->highpass[current];
    }

    /* If both thresholds are exceeded, check timing constraints */
    if ((state->integral[current] >= state->threshold_i1) &&
        (state->highpass[current] >= state->threshold_f1)) {

        /* 200ms refractory period */
        if (state->sample_count > state->last_qrs_sample + (unsigned long)(state->fs / 5)) {

            /* Check 360ms constraint with slope verification */
            if (state->sample_count <= state->last_qrs_sample + (unsigned long)(0.36 * state->fs)) {
                /* Calculate current slope */
                current_slope = 0;
                for (j = current - 10; j <= current; j++) {
                    if (j >= 0 && (unsigned long)state->squared[j] > current_slope) {
                        current_slope = (unsigned long)state->squared[j];
                    }
                }

                if (current_slope <= state->last_slope / 2) {
                    qrs = 0;
                } else {
                    /* Update thresholds and mark as QRS */
                    state->spk_i = (dataType)(0.125 * state->peak_i + 0.875 * state->spk_i);
                    state->threshold_i1 = state->npk_i + (dataType)(0.25 * (state->spk_i - state->npk_i));
                    state->threshold_i2 = (dataType)(0.5 * state->threshold_i1);

                    state->spk_f = (dataType)(0.125 * state->peak_f + 0.875 * state->spk_f);
                    state->threshold_f1 = state->npk_f + (dataType)(0.25 * (state->spk_f - state->npk_f));
                    state->threshold_f2 = (dataType)(0.5 * state->threshold_f1);

                    state->last_slope = current_slope;
                    qrs = 1;
                }
            } else {
                /* Beyond 360ms, definitely a QRS */
                current_slope = 0;
                for (j = current - 10; j <= current; j++) {
                    if (j >= 0 && (unsigned long)state->squared[j] > current_slope) {
                        current_slope = (unsigned long)state->squared[j];
                    }
                }

                state->spk_i = (dataType)(0.125 * state->peak_i + 0.875 * state->spk_i);
                state->threshold_i1 = state->npk_i + (dataType)(0.25 * (state->spk_i - state->npk_i));
                state->threshold_i2 = (dataType)(0.5 * state->threshold_i1);

                state->spk_f = (dataType)(0.125 * state->peak_f + 0.875 * state->spk_f);
                state->threshold_f1 = state->npk_f + (dataType)(0.25 * (state->spk_f - state->npk_f));
                state->threshold_f2 = (dataType)(0.5 * state->threshold_f1);

                state->last_slope = current_slope;
                qrs = 1;
            }
        } else {
            /* Within refractory period - noise */
            state->peak_i = state->integral[current];
            state->npk_i = (dataType)(0.125 * state->peak_i + 0.875 * state->npk_i);
            state->threshold_i1 = state->npk_i + (dataType)(0.25 * (state->spk_i - state->npk_i));
            state->threshold_i2 = (dataType)(0.5 * state->threshold_i1);

            state->peak_f = state->highpass[current];
            state->npk_f = (dataType)(0.125 * state->peak_f + 0.875 * state->npk_f);
            state->threshold_f1 = state->npk_f + (dataType)(0.25 * (state->spk_f - state->npk_f));
            state->threshold_f2 = (dataType)(0.5 * state->threshold_f1);

            qrs = 0;
            state->outputSignal[current] = 0;
            goto output_result;
        }
    }

    /* If QRS detected, update RR averages */
    if (qrs) {
        /* Update RR average 1 */
        state->rravg1 = 0;
        for (i = 0; i < 7; i++) {
            state->rr1[i] = state->rr1[i + 1];
            state->rravg1 += state->rr1[i];
        }
        state->rr1[7] = (int)(state->sample_count - state->last_qrs_sample);
        state->last_qrs_sample = state->sample_count;
        state->rravg1 += state->rr1[7];
        state->rravg1 = (int)(state->rravg1 * 0.125);

        /* Update RR average 2 if interval is "normal" */
        if ((state->rr1[7] >= state->rrlow) && (state->rr1[7] <= state->rrhigh)) {
            state->rravg2 = 0;
            for (i = 0; i < 7; i++) {
                state->rr2[i] = state->rr2[i + 1];
                state->rravg2 += state->rr2[i];
            }
            state->rr2[7] = state->rr1[7];
            state->rravg2 += state->rr2[7];
            state->rravg2 = (int)(state->rravg2 * 0.125);
            state->rrlow = (int)(0.92 * state->rravg2);
            state->rrhigh = (int)(1.16 * state->rravg2);
            state->rrmiss = (int)(1.66 * state->rravg2);
        }

        prev_regular = state->regular;
        if (state->rravg1 == state->rravg2) {
            state->regular = 1;
        } else {
            state->regular = 0;
            if (prev_regular) {
                state->threshold_i1 /= 2;
                state->threshold_f1 /= 2;
            }
        }

        state->qrs_count++;
    } else {
        /* No QRS - check for missed beat (back search) */
        if ((state->sample_count - state->last_qrs_sample > (unsigned long)state->rrmiss) &&
            (state->sample_count > state->last_qrs_sample + (unsigned long)(state->fs / 5)) &&
            (state->rrmiss > 0)) {

            for (i = current - (int)(state->sample_count - state->last_qrs_sample) + state->fs / 5;
                 i < current; i++) {
                if (i < 0) continue;

                if ((state->integral[i] > state->threshold_i2) &&
                    (state->highpass[i] > state->threshold_f2)) {

                    current_slope = 0;
                    for (j = i - 10; j <= i; j++) {
                        if (j >= 0 && (unsigned long)state->squared[j] > current_slope) {
                            current_slope = (unsigned long)state->squared[j];
                        }
                    }

                    if ((current_slope < state->last_slope / 2) &&
                        ((unsigned long)i + state->sample_count) < state->last_qrs_sample + (unsigned long)(0.36 * state->last_qrs_sample)) {
                        qrs = 0;
                    } else {
                        state->peak_i = state->integral[i];
                        state->peak_f = state->highpass[i];
                        state->spk_i = (dataType)(0.25 * state->peak_i + 0.75 * state->spk_i);
                        state->spk_f = (dataType)(0.25 * state->peak_f + 0.75 * state->spk_f);
                        state->threshold_i1 = state->npk_i + (dataType)(0.25 * (state->spk_i - state->npk_i));
                        state->threshold_i2 = (dataType)(0.5 * state->threshold_i1);
                        state->last_slope = current_slope;
                        state->threshold_f1 = state->npk_f + (dataType)(0.25 * (state->spk_f - state->npk_f));
                        state->threshold_f2 = (dataType)(0.5 * state->threshold_f1);

                        /* Update RR intervals for back-searched peak */
                        state->rravg1 = 0;
                        for (j = 0; j < 7; j++) {
                            state->rr1[j] = state->rr1[j + 1];
                            state->rravg1 += state->rr1[j];
                        }
                        state->rr1[7] = (int)(state->sample_count - (current - i) - state->last_qrs_sample);
                        qrs = 1;
                        back_search_qrs_index = i;
                        state->last_qrs_sample = state->sample_count - (unsigned long)(current - i);
                        state->rravg1 += state->rr1[7];
                        state->rravg1 = (int)(state->rravg1 * 0.125);

                        if ((state->rr1[7] >= state->rrlow) && (state->rr1[7] <= state->rrhigh)) {
                            state->rravg2 = 0;
                            for (j = 0; j < 7; j++) {
                                state->rr2[j] = state->rr2[j + 1];
                                state->rravg2 += state->rr2[j];
                            }
                            state->rr2[7] = state->rr1[7];
                            state->rravg2 += state->rr2[7];
                            state->rravg2 = (int)(state->rravg2 * 0.125);
                            state->rrlow = (int)(0.92 * state->rravg2);
                            state->rrhigh = (int)(1.16 * state->rravg2);
                            state->rrmiss = (int)(1.66 * state->rravg2);
                        }

                        prev_regular = state->regular;
                        if (state->rravg1 == state->rravg2) {
                            state->regular = 1;
                        } else {
                            state->regular = 0;
                            if (prev_regular) {
                                state->threshold_i1 /= 2;
                                state->threshold_f1 /= 2;
                            }
                        }

                        state->qrs_count++;
                        break;
                    }
                }
            }

            if (qrs && back_search_qrs_index >= 0) {
                state->outputSignal[current] = 0;
                state->outputSignal[back_search_qrs_index] = 1;
                goto output_result;
            }
        }

        /* Definitely no QRS - update noise estimates if peak was detected */
        if (!qrs) {
            if ((state->integral[current] >= state->threshold_i1) ||
                (state->highpass[current] >= state->threshold_f1)) {
                state->peak_i = state->integral[current];
                state->npk_i = (dataType)(0.125 * state->peak_i + 0.875 * state->npk_i);
                state->threshold_i1 = state->npk_i + (dataType)(0.25 * (state->spk_i - state->npk_i));
                state->threshold_i2 = (dataType)(0.5 * state->threshold_i1);

                state->peak_f = state->highpass[current];
                state->npk_f = (dataType)(0.125 * state->peak_f + 0.875 * state->npk_f);
                state->threshold_f1 = state->npk_f + (dataType)(0.25 * (state->spk_f - state->npk_f));
                state->threshold_f2 = (dataType)(0.5 * state->threshold_f1);
            }
        }
    }

    state->outputSignal[current] = qrs;

output_result:
    /* Handle output delay */
    if (state->sample_count > (unsigned long)(state->delay + BUFFSIZE)) {
        state->output_buffer_ready = 1;
    }

    if (state->output_buffer_ready) {
        result.qrs_detected = state->outputSignal[0];
        result.sample_index = state->output_index;
        state->output_index++;
    } else {
        result.qrs_detected = 0;
        result.sample_index = state->sample_count - 1;
    }

    return result;
}
