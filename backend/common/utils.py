import logging
from typing import List, Literal, Tuple, TypeVar, Union

from common import models
from vendored import heartkey_schema as HeartKey

logger = logging.getLogger("utils")

RLEPackedElement = TypeVar("RLEPackedElement")
type RLEPackedArray[RLEPackedElement] = List[Union[RLEPackedElement, Tuple[int, RLEPackedElement]]]


class RunLengthEncoders:
    """
    Very simplistic RLE packing and unpacking utilities

    WARNING: This uses `==` for equality checks, not deep object comparison
    """

    @staticmethod
    def to_packed_arr(arr: List[RLEPackedElement]) -> RLEPackedArray[RLEPackedElement]:
        if not arr:
            return []

        packed: List[Union[RLEPackedElement, Tuple[int, RLEPackedElement]]] = []
        dupe_counter = 0
        last_val = arr[0]

        for i in range(1, len(arr)):
            if arr[i] == last_val:
                dupe_counter += 1
            else:
                if dupe_counter > 0:
                    packed.append((dupe_counter + 1, last_val))
                else:
                    packed.append(last_val)
                last_val = arr[i]
                dupe_counter = 0

        # Handle last value(s)
        if dupe_counter > 0:
            packed.append((dupe_counter + 1, last_val))
        else:
            packed.append(last_val)

        return packed

    @staticmethod
    def from_packed_arr(packed: RLEPackedArray[RLEPackedElement]) -> List[RLEPackedElement]:
        result: List[RLEPackedElement] = []
        for item in packed:
            if isinstance(item, tuple) or (isinstance(item, list) and len(item) == 2):
                count, value = item
                for _ in range(count):
                    result.append(value)
            else:
                result.append(item)
        return result


def _ST1VAFE3BX_ecgADCRawToMV(
    adc_val_int: int, gain: Literal[2, 4, 8, 16], offset: int = 0
) -> float:
    # sensitivity in LSB per mV
    sensitivity = 1311 * (gain / 16)
    corrected = adc_val_int - offset
    # convert to mV
    return corrected / sensitivity


def pulsetape_ecg_data_to_heartkey(samples: List["models.SampleData"]) -> HeartKey.RawDataSamples:
    """
    Convert a list of SampleData objects to HeartKey RawDataSamples format.

    This function:
    1. Filters for ECG sample data only
    2. Decodes RLE-packed data from each sample
    3. Concatenates all samples into a single array
    4. Returns HeartKey.RawDataSamples with the concatenated data
    """
    # Filter for ECG samples only and sort by sample_id_start for proper ordering
    ecg_samples = [s for s in samples if s.sample_type == "ECG"]
    ecg_samples.sort(key=lambda x: x.sample_id_start)

    if not ecg_samples:
        return HeartKey.RawDataSamples(data=[], dataFormat="MILLIVOLTS")

    # Concatenate all ECG data
    all_data: List[float] = []

    for sample in ecg_samples:
        # Parse the JSON data and decode from RLE
        adc_values = sample.unpacked_data
        decoded_data = [
            _ST1VAFE3BX_ecgADCRawToMV(adc_val or 0, gain=16, offset=0) for adc_val in adc_values
        ]
        all_data.extend(decoded_data)

    return HeartKey.RawDataSamples(data=all_data, dataFormat="MILLIVOLTS")
