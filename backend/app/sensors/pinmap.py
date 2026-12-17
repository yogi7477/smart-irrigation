"""ESP32 DevKit V1 (classic ESP32, 30-pin) pin validation.

Only pins that are safe for general use on this board are accepted. Boot-strapping,
UART0, and flash pins are rejected. These rules mirror the firmware validators.
"""

from __future__ import annotations

from typing import Any, Optional

SAFE_OUTPUT_PINS = {4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33}
SAFE_INPUT_ONLY_PINS = {34, 35}
SAFE_INPUT_PINS = SAFE_OUTPUT_PINS | SAFE_INPUT_ONLY_PINS
ADC1_PINS = {32, 33, 34, 35, 36, 39}

SENSOR_IDS = ("soil", "dht22", "float", "rain", "flow")
SENSOR_NAMES = {
    "soil": "Soil Moisture",
    "dht22": "DHT22 Temperature & Humidity",
    "float": "Float Switch",
    "rain": "Rain Sensor",
    "flow": "Water Flow Sensor",
}


def validate_pin_for_role(role: str, gpio: Optional[int]) -> None:
    if gpio is None:
        raise ValueError(f"GPIO is required for {role}")
    if isinstance(gpio, bool) or not isinstance(gpio, int):
        raise ValueError(f"GPIO for {role} must be an integer")
    if role == "soil":
        if gpio not in ADC1_PINS:
            raise ValueError(
                f"Soil moisture needs an ADC1 pin ({sorted(ADC1_PINS)}), not GPIO{gpio}"
            )
    elif role in {"relay", "dht22", "flow"}:
        if gpio not in SAFE_OUTPUT_PINS:
            raise ValueError(
                f"{role} needs a safe output-capable GPIO ({sorted(SAFE_OUTPUT_PINS)}), not GPIO{gpio}"
            )
    elif role in {"float", "rain"}:
        if gpio not in SAFE_INPUT_PINS:
            raise ValueError(
                f"{role} needs a safe input GPIO with pull-up support ({sorted(SAFE_INPUT_PINS)}), not GPIO{gpio}"
            )
    else:
        raise ValueError(f"Unknown pin role: {role}")


def validate_pin_map(sensors: dict[str, dict[str, Any]], relay: dict[str, Any]) -> None:
    """Validate the complete desired configuration before it is saved or sent."""
    used: dict[int, str] = {}

    def claim(gpio: int, owner: str) -> None:
        if gpio in used:
            raise ValueError(f"GPIO{gpio} is assigned to both {used[gpio]} and {owner}")
        used[gpio] = owner

    relay_gpio = relay.get("gpio")
    validate_pin_for_role("relay", relay_gpio)
    claim(int(relay_gpio), "relay")

    for sensor_id in SENSOR_IDS:
        sensor = sensors.get(sensor_id) or {}
        if not sensor.get("enabled"):
            continue
        gpio = sensor.get("gpio")
        validate_pin_for_role(sensor_id, gpio)
        claim(int(gpio), sensor_id)
        if sensor_id == "flow":
            pulses = sensor.get("pulses_per_litre") or 0
            if pulses <= 0:
                raise ValueError(
                    "The flow sensor needs a confirmed pulses-per-litre value before it can be enabled"
                )
