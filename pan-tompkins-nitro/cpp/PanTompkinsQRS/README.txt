An ANSI-C implementation of the Pan-Tompkins Real-Time QRS Detection Algorithm
Author: Rafael de Moura Moreira <rafaelmmoreira@gmail.com>
        https://github.com/rafaelmmoreira/PanTompkinsQRS
License: MIT License
Copyright (C) 2018-2020

USING THE ALGORITHM
Just import the .c and .h to your project, or paste them in the same folder and include "panTompkins.h".

This fork has been modified to work with in-memory data instead of file I/O, making it easier to
integrate with other C code directly.

To use the algorithm:
1. Call init() with three arguments:
   - Pointer to your input data array (dataType*)
   - Number of samples in the array (int)
   - Callback function for output (or NULL if you don't need notifications)
2. Call panTompkins() to process the data

The callback function (if provided) will be called for each sample with either 0 or 1, where 0 means
a given sample didn't trigger a R-peak detection, while 1 means it did.

See example_usage.c for a complete example.

MODIFYING THE CODE
The code was designed to be easy to change and port: your input source (file, serial comms etc), the
input format (signed or unsigned int, float, double etc), sampling frequency, fine-tunings to the algorithm,
and so on.
The .c file is well documented, with every meaningful line or chunk of code explained in the comments,
besides a long description which suggests all the pertinent changes to make it work on different applications
and systems.

TESTING
The code, "as is", should work on Windows and Linux for x86. A test input file (the lead A for patient 100 from
the MIT-BIH database converted to ASCII) and the output for this signal are included in the examples folder.
There's also a plot of the first 10000 samples (~27.8 seconds) plus the output. One can note on this plot two
limitations from the algorithm: it takes about 2 R-R intervals to learn (before that, its thresholds are still
adjusting and there are a couple of false positives). After the first 2 seconds, the algorithm stabilizes. For
patients with anomalous ECG signals, chances of false positives or missed detections increase. However, this
algorithm is known for a very high precision.
Also, the output is delayed by a few milisseconds due to the filtering stages. A fix has been added by ignoring
the first few samples so that the input and output signals' peaks match one another. The down side is missing a
few samples.
I've also added (April 2019) another plot showing a few heartbeats from the original signal plus the output
from the bandpass filter, the derivative, the squared derivative, the integral and the Pan-Tompkins classification.

For further information about the data used on the test:
https://www.physionet.org/physiobank/database/mitdb/
Moody GB, Mark RG. The impact of the MIT-BIH Arrhythmia Database.
IEEE Eng in Med and Biol 20(3):45-50 (May-June 2001). (PMID: 11446209)

For further information about the algorithm, its details and its limitations:
Pan, J., & Tompkins, W. J. (1985). A real-time QRS detection algorithm.
IEEE transactions on biomedical engineering, (3), 230-236.





