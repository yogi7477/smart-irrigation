# Hardware Confirmation Record

> Status: **CONFIRMED by the user on 2026-12-16** (Plan A).
> The prototype must be wired to match this table before flashing.

## 1. Board

| Item | Confirmed value |
| --- | --- |
| Board | ESP32 DevKit V1 — 30-pin (classic ESP32) |
| PlatformIO board ID | `esp32dev` |
| Framework | Arduino |
| USB Serial | 115200 baud, 8-N-1 |
| BLE device name | `SmartIrrigation-ESP32` |
| BLE service | Nordic UART style (`6e400001-…`, RX `…002`, TX `…003`) |

## 2. Confirmed wiring (Plan A)

| Device | Installed | Model / output type | GPIO | Electrical notes |
| --- | --- | --- | --- | --- |
| Capacitive soil moisture sensor | Yes | Analog capacitive soil moisture sensor | **34** | ADC1 input. Raw ADC 0–4095. Calibration is required before moisture % is valid. |
| DHT22 temperature/humidity | Yes | DHT22 / AM2302 digital sensor | **27** | 3.3 V data. A 4.7 kΩ–10 kΩ pull-up from DATA to 3.3 V is required. Pull-up status was not confirmed; check it before use. |
| Float switch (low water) | Yes | Mechanical float switch | **26** | GPIO26 to switch to GND, internal pull-up enabled. Closed switch reads LOW = water available. |
| Rain detection sensor | Yes | Digital-output rain sensor module | **25** | Digital output; LOW = rain detected. Internal pull-up enabled. |
| Water flow sensor | **No** | Optional, not installed | Not assigned | Flow support exists in firmware and app but stays disabled until a sensor model and pulses-per-litre value are confirmed. |
| Relay module | Yes | Relay input | **33** | **Active LOW**: LOW on GPIO33 turns the pump ON. Pump OFF is the startup state. |
| Pump | Yes | Small DC pump | — | Must be powered through the relay from a suitable separate supply, with common ground and flyback protection. Never power the pump from an ESP32 GPIO. |

## 3. Confirmed safety behavior

- Relay active level: **active LOW**.
- Float switch: **closed to GND = water available** (LOW on GPIO26 with pull-up).
- Rain sensor: **digital LOW = rain detected**.
- Maximum continuous pump runtime: **600 s** default, configurable.
- Manual pump runs use a lease and stop if the desktop link or watchdog expires.
- Automatic and scheduled runs continue locally only under ESP32 safety supervision.
- Emergency stop latches until it is reset while the pump is OFF.
- Pump runtime limit latches in automatic mode until faults are reset.

## 4. Items still to verify on the physical prototype

- [ ] DHT22 pull-up resistor (4.7 kΩ–10 kΩ from DATA to 3.3 V). Add one if missing.
- [ ] Relay/pump supply wiring has common ground and flyback protection.
- [ ] Relay input has a pull-up so it stays OFF during ESP32 reset/boot (most active-LOW relay modules include one; verify).
- [ ] Soil raw dry reference: record in the Calibration page: __________
- [ ] Soil raw wet reference: record in the Calibration page: __________
- [ ] Flow sensor (if added later): model and pulses per litre: __________
- [ ] Confirm ESP32 USB cable is data-capable and the serial driver (CP2102 or CH340) is installed.

> Calibration values are measured on the actual sensor by the Calibration wizard. No universal values are hardcoded. Until calibration is complete, soil moisture percentage and automatic irrigation remain invalid.

## 5. Hardware availability

- The user confirmed the prototype is assembled and can be connected by USB for testing.
- At the time of the first build, no COM port was visible to Windows. Connect the ESP32 by USB before hardware tests.

## 6. Related documents

- `ARCHITECTURE.md` — system design, protocol, safety rules, data model.
- `WIRING.md` — wiring table and setup checks.
- `TROUBLESHOOTING.md` — setup and connection help.
