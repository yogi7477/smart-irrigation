"""Soil moisture calibration helpers. No universal calibration values are stored here."""

from __future__ import annotations

from typing import Optional

ADC_MIN = 0
ADC_MAX = 4095
MIN_CALIBRATION_SPAN = 100


def validate_raw_reference(raw: int, name: str = "raw reference") -> None:
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError(f"{name} must be an integer ADC value")
    if not ADC_MIN <= raw <= ADC_MAX:
        raise ValueError(f"{name} must be between {ADC_MIN} and {ADC_MAX}")


def validate_calibration_pair(dry_raw: int, wet_raw: int) -> None:
    validate_raw_reference(dry_raw, "dry_raw")
    validate_raw_reference(wet_raw, "wet_raw")
    span = abs(int(dry_raw) - int(wet_raw))
    if span < MIN_CALIBRATION_SPAN:
        raise ValueError(
            f"Dry and wet references must differ by at least {MIN_CALIBRATION_SPAN} ADC counts"
        )


def is_calibration_valid(dry_raw: Optional[int], wet_raw: Optional[int]) -> bool:
    if dry_raw is None or wet_raw is None:
        return False
    try:
        validate_calibration_pair(dry_raw, wet_raw)
    except ValueError:
        return False
    return True


def raw_is_live_value(raw: Optional[int]) -> bool:
    """Reject ADC rail values (0 or 4095) as likely disconnected or shorted readings."""
    return isinstance(raw, int) and not isinstance(raw, bool) and 1 <= raw <= ADC_MAX - 1


def raw_to_percent(raw: int, dry_raw: int, wet_raw: int) -> float:
    """Convert an ADC reading using the measured dry and wet references.

    The formula maps dry_raw -> 0% and wet_raw -> 100%, then clamps to [0, 100].
    It works whether the sensor's raw output rises or falls with moisture.
    """
    validate_raw_reference(raw, "raw")
    validate_calibration_pair(dry_raw, wet_raw)
    pct = (float(dry_raw) - float(raw)) / (float(dry_raw) - float(wet_raw)) * 100.0
    return round(max(0.0, min(100.0, pct)), 2)
