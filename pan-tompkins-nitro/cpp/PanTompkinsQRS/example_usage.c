/**
 * Example usage of the PanTompkins QRS detection library
 *
 * This demonstrates how to use the library with streaming data
 * using the instance-based API.
 */

#include "panTompkins.h"
#include <stdio.h>

int main(void)
{
	/* Create a detector instance at 360 Hz sampling rate */
	PanTompkinsState* detector = panTompkins_create(PAN_TOMPKINS_DEFAULT_FS);
	if (detector == NULL) {
		printf("Failed to create detector\n");
		return 1;
	}

	/* Example: Create some sample data
	 * In a real application, this would come from an ECG sensor,
	 * file, or other data source */
	dataType sample_data[] = {
		100, 105, 110, 120, 150, 200, 180, 140, 110, 100,
		95, 100, 105, 110, 115, 120, 125, 130, 135, 140
		/* ... more samples would go here */
	};

	int num_samples = sizeof(sample_data) / sizeof(sample_data[0]);
	int i;

	/* Process samples one at a time (streaming mode) */
	for (i = 0; i < num_samples; i++) {
		PanTompkinsResult result = panTompkins_process_sample(detector, sample_data[i]);

		if (result.qrs_detected) {
			printf("QRS detected at sample %lu\n", result.sample_index);
		}
	}

	/* Print summary statistics */
	printf("\nProcessing complete\n");
	printf("Total samples processed: %lu\n", panTompkins_get_sample_count(detector));
	printf("Total QRS complexes detected: %lu\n", panTompkins_get_qrs_count(detector));

	unsigned long last_rr = panTompkins_get_last_rr_interval(detector);
	if (last_rr > 0) {
		/* Convert RR interval to BPM: BPM = 60 * FS / RR_samples */
		int fs = panTompkins_get_sampling_frequency(detector);
		double bpm = 60.0 * fs / last_rr;
		printf("Last RR interval: %lu samples (%.1f BPM)\n", last_rr, bpm);
	}

	/* Example: Reset and reuse the detector for a new signal */
	panTompkins_reset(detector);
	printf("\nDetector reset - ready for new signal\n");

	/* Clean up */
	panTompkins_destroy(detector);

	return 0;
}
