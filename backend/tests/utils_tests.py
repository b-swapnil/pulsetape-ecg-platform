import pytest

from common.utils import RunLengthEncoders

test_cases = [
    {
        "unpacked": [1, -2, 0.1, None, None, None, 0, None, None, 4, 1, 5, 5, 2],
        "packed": [1, -2, 0.1, (3, None), 0, (2, None), 4, 1, (2, 5), 2],
    },
    {"unpacked": [None, None, None, None], "packed": [(4, None)]},
    {"unpacked": [1, 1, 1, 1], "packed": [(4, 1)]},
    {"unpacked": [None, 2, 2, 2, 3], "packed": [None, (3, 2), 3]},
    {"unpacked": [5, None, 5, None, 5, None, 0, 0], "packed": [5, None, 5, None, 5, None, (2, 0)]},
    {"unpacked": [], "packed": []},
]


@pytest.mark.requirements("NA")
@pytest.mark.parametrize("case", test_cases)
def test_rle_handling(case):
    unpacked = case["unpacked"]
    packed = case["packed"]

    assert RunLengthEncoders.to_packed_arr(unpacked) == packed
    assert RunLengthEncoders.from_packed_arr(packed) == unpacked
