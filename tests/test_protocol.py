"""Protocol parsing, sensor validation, and calibration tests."""

from __future__ import annotations

import json
import math

import pytest
from pydantic import ValidationError

from app.communication.errors import ProtocolError
from app.communication.framer import LineFramer, chunk_for_ble
from app.models.schemas import AckMessage, EventMessage, TelemetryMessage, encode_message, parse_device_message
from app.sensors.calibration import (
    is_calibration_valid,
    raw_is_live_value,
    raw_to_percent,
    validate_calibration_pair,
)

from tests.helpers import sample_telemetry


def _parse(payload: dict):
    return parse_device_message(json.dumps(payload))


def test_parse_valid_telemetry_and_ack_and_event():
    kind, message = _parse(sample_telemetry())
    assert kind == "telemetry"
    assert isinstance(message, TelemetryMessage)
    assert message.pump.on is False
    assert message.readings.soil.pct == 55.0

    kind, ack = _parse({"type": "ack", "protocol": 1, "id": "abc", "cmd": "pump.stop", "ok": True, "error": None, "message": "Pump stopped"})
    assert kind == "ack" and isinstance(ack, AckMessage) and ack.ok is True

    kind, event = _parse({"type": "event", "protocol": 1, "event": "pump_started", "at_ms": 10, "detail": {"source": "manual"}})
    assert kind == "event" and isinstance(event, EventMessage) and event.detail["source"] == "manual"


@pytest.mark.parametrize(
    "raw, code",
    [
        ("not json", "invalid_json"),
        ("[]", "invalid_envelope"),
        ('{"type":"bogus","protocol":1}', "unknown_message_type"),
        ('{"type":"ack","protocol":2,"id":"a","cmd":"x","ok":true}', "unsupported_protocol"),
        ('{"type":"ack","protocol":1,"cmd":"x","ok":true}', "invalid_payload"),
    ],
)
def test_parse_rejects_bad_messages(raw, code):
    with pytest.raises(ProtocolError) as exc:
        parse_device_message(raw)
    assert exc.value.code == code


def test_parse_rejects_invalid_readings_and_non_finite_values():
    bad = sample_telemetry()
    bad["readings"]["humidity_pct"]["value"] = 120.0
    with pytest.raises(ProtocolError) as exc:
        _parse(bad)
    assert exc.value.code == "invalid_payload"

    bad = sample_telemetry()
    bad["readings"]["soil"] = {"enabled": True, "ok": True, "raw": None, "pct": None, "gpio": 34, "error": None}
    with pytest.raises(ProtocolError):
        _parse(bad)

    bad = sample_telemetry()
    bad["readings"]["temperature_c"]["value"] = 10.0
    text = json.dumps(bad).replace("10.0", "NaN")
    with pytest.raises(ProtocolError):
        parse_device_message(text)

    too_big = {"type": "ack", "id": "a" * 9000}
    with pytest.raises(ProtocolError) as exc:
        parse_device_message(json.dumps(too_big))
    assert exc.value.code == "message_too_large"


def test_parse_validates_optional_flow_and_disabled_readings():
    payload = sample_telemetry()
    payload["readings"]["flow"] = {"enabled": True, "ok": True, "value_lpm": 2.4, "total_l": 12.3, "gpio": 18, "error": None}
    payload["readings"]["rain"] = {"enabled": True, "ok": False, "value": None, "gpio": 25, "error": "sensor_fault"}
    kind, message = _parse(payload)
    assert kind == "telemetry"
    assert message.readings.flow.total_l == 12.3
    assert message.readings.rain.value is None


def test_calibration_conversion_uses_measured_references():
    assert raw_to_percent(3200, 3200, 1200) == 0.0
    assert raw_to_percent(1200, 3200, 1200) == 100.0
    assert raw_to_percent(2200, 3200, 1200) == 50.0
    assert raw_to_percent(3500, 3200, 1200) == 0.0  # clamped below dry reference
    assert raw_to_percent(900, 3200, 1200) == 100.0  # clamped above wet reference
    # The formula also supports sensors whose output rises with moisture.
    assert raw_to_percent(2000, 1000, 3000) == 50.0


def test_calibration_changes_with_actual_references_not_universal_values():
    raw = 2400
    assert raw_to_percent(raw, 3200, 1200) == pytest.approx(40.0)
    assert raw_to_percent(raw, 2800, 1000) == pytest.approx(22.22, abs=0.01)
    assert not is_calibration_valid(None, 1200)
    assert not is_calibration_valid(3000, 3000)
    assert not is_calibration_valid(3000, 2950)  # too close (< 100 counts)
    assert is_calibration_valid(3000, 1200)


def test_calibration_validation_rejects_bad_values():
    with pytest.raises(ValueError):
        validate_calibration_pair(3000, 3000)
    with pytest.raises(ValueError):
        validate_calibration_pair(-1, 1200)
    with pytest.raises(ValueError):
        validate_calibration_pair(4096, 1200)
    with pytest.raises(ValueError):
        raw_to_percent(4096, 3200, 1200)
    with pytest.raises(ValueError):
        validate_calibration_pair(True, 1200)  # type: ignore[arg-type]


def test_adc_rail_values_are_not_live_soil_readings():
    assert raw_is_live_value(1) is True
    assert raw_is_live_value(4094) is True
    assert raw_is_live_value(0) is False
    assert raw_is_live_value(4095) is False
    assert raw_is_live_value(None) is False


def test_line_framer_and_ble_chunk_reassembly():
    message = json.dumps(sample_telemetry(), separators=(",", ":"))
    framer = LineFramer(max_bytes=len(message) + 10)
    chunks = chunk_for_ble(message, 20)
    assert all(len(chunk) <= 20 for chunk in chunks)
    assert b"".join(chunks) == (message + "\n").encode()
    lines: list[str] = []
    for chunk in chunks:
        lines.extend(framer.feed(chunk))
    assert lines == [message]

    framer = LineFramer(max_bytes=128)
    assert framer.feed("one\r\ntwo\nthree") == ["one", "two"]
    assert framer.feed("done\n") == ["threedone"]
    assert framer.feed("\n\n") == []

    framer = LineFramer(max_bytes=10)
    with pytest.raises(Exception) as exc:
        framer.feed(b"12345678901")
    assert getattr(exc.value, "code", None) == "frame_too_large"
    assert framer.feed(b"ok\n") == ["ok"]


def test_telemetry_requires_valid_soil_payload():
    with pytest.raises(ValidationError):
        TelemetryMessage.model_validate(sample_telemetry()["readings"]["soil"])
    with pytest.raises(ProtocolError) as exc:
        # protocol discriminator and mode are enforced
        _parse({**sample_telemetry(), "mode": "invalid"})
    assert exc.value.code == "invalid_payload"


def test_encode_message_round_trip():
    payload = {"type": "command", "protocol": 1, "id": "1", "cmd": "ping", "args": {}}
    encoded = encode_message(payload)
    assert json.loads(encoded) == payload
    assert "\n" not in encoded
    assert math.isfinite(1.0)
