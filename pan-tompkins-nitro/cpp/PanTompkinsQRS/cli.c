/**
 * CLI wrapper for the Pan-Tompkins QRS detection library.
 *
 * Reads line-delimited integer ECG samples from stdin and outputs TSV:
 *   original_value\tbeat_detected\tsample_index
 *
 * Usage:
 *   echo -e "100\n200\n300" | ./pan-tompkins-cli --sampleRateInHz 360
 *   cat ecg_samples.txt | ./pan-tompkins-cli --sampleRateInHz 250
 *
 * Options:
 *   --sampleRateInHz <hz>  Sampling frequency in Hz (default: 360)
 *   --help                 Show this help message
 */

#include "panTompkins.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_LINE_LENGTH 256

static void print_usage(const char *program_name)
{
    fprintf(stderr, "Usage: %s [--sampleRateInHz <hz>] [--help]\n", program_name);
    fprintf(stderr, "\n");
    fprintf(stderr, "Reads line-delimited integer ECG samples from stdin.\n");
    fprintf(stderr, "Outputs TSV to stdout: original_value\\tbeat_detected\\tsample_index\n");
    fprintf(stderr, "\n");
    fprintf(stderr, "Options:\n");
    fprintf(stderr, "  --sampleRateInHz <hz>  Sampling frequency in Hz (default: %d)\n",
            PAN_TOMPKINS_DEFAULT_FS);
    fprintf(stderr, "  --help                 Show this help message\n");
}

int main(int argc, char *argv[])
{
    int sample_rate_hz = PAN_TOMPKINS_DEFAULT_FS;
    int i;
    char line[MAX_LINE_LENGTH];
    dataType sample_value;
    PanTompkinsState *detector = NULL;
    PanTompkinsResult result;
    unsigned long line_number = 0;

    /* Parse command line arguments */
    for (i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--sampleRateInHz") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "Error: --sampleRateInHz requires a value\n");
                print_usage(argv[0]);
                return 1;
            }
            sample_rate_hz = atoi(argv[++i]);
            if (sample_rate_hz <= 0) {
                fprintf(stderr, "Error: sampleRateInHz must be a positive integer\n");
                return 1;
            }
        } else if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
            print_usage(argv[0]);
            return 0;
        } else {
            fprintf(stderr, "Error: Unknown option '%s'\n", argv[i]);
            print_usage(argv[0]);
            return 1;
        }
    }

    /* Create the detector */
    detector = panTompkins_create(sample_rate_hz);
    if (detector == NULL) {
        fprintf(stderr, "Error: Failed to create Pan-Tompkins detector\n");
        return 1;
    }

    /* Print TSV header to stderr (so stdout is pure data) */
    fprintf(stderr, "# Pan-Tompkins QRS Detector (sample_rate=%d Hz)\n", sample_rate_hz);
    fprintf(stderr, "# Output format: original_value\\tbeat_detected\\tsample_index\n");

    /* Read samples from stdin, one per line */
    while (fgets(line, sizeof(line), stdin) != NULL) {
        line_number++;

        /* Skip empty lines and comments */
        if (line[0] == '\n' || line[0] == '\r' || line[0] == '#') {
            continue;
        }

        /* Parse the integer value */
        char *endptr;
        long parsed_value = strtol(line, &endptr, 10);

        /* Check for parse errors */
        if (endptr == line) {
            fprintf(stderr, "Warning: Line %lu is not a valid integer, skipping: %s",
                    line_number, line);
            continue;
        }

        sample_value = (dataType)parsed_value;

        /* Process the sample */
        result = panTompkins_process_sample(detector, sample_value);

        /* Output TSV: original_value \t beat_detected \t sample_index */
        printf("%d\t%d\t%lu\n", sample_value, result.qrs_detected, result.sample_index);
    }

    /* Check for read errors */
    if (ferror(stdin)) {
        fprintf(stderr, "Error: Failed to read from stdin\n");
        panTompkins_destroy(detector);
        return 1;
    }

    /* Print summary to stderr */
    fprintf(stderr, "# Processed %lu samples, detected %lu QRS complexes\n",
            panTompkins_get_sample_count(detector),
            panTompkins_get_qrs_count(detector));

    /* Clean up */
    panTompkins_destroy(detector);

    return 0;
}
