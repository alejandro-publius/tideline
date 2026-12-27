"""Validation shared by NOAA responses and broker messages."""

import math


def reading_value(raw: object) -> float:
    # Both JSON booleans and non-finite strings are accepted by float().
    # A bad value must never turn into a flood or a missing surge verdict.
    if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
        raise TypeError("expected a number")
    value = float(raw)
    if not math.isfinite(value):
        raise ValueError("expected a finite reading")
    return value
