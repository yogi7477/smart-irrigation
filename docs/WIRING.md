# Wiring Guide — Plan A Prototype

Confirmed hardware: **ESP32 DevKit V1, 30-pin, classic ESP32** (PlatformIO board `esp32dev`).
All GPIO numbers below are the confirmed Plan A defaults, and match the firmware defaults,
backend defaults, and the Sensor Configuration page. If your wiring differs, change it in
Sensor Configuration **before** flashing/uploading firmware and verify every reading.

> Work with the pump's DC supply disconnected until the dry test in this guide passes.
> Never power the pump from an ESP32 GPIO or from the ESP32 3.3 V regulator.

## 1. Pin map

| Function | ESP32 GPIO | Direction / mode | Confirmed logic | Notes |
| --- | --- | --- | --- | --- |
| Capacitive soil moisture sensor | **GPIO34** | Analog input (ADC1) | Higher raw ADC = drier (typical for capacitive probes; always confirm with your calibration spans) | Raw 0–4095. 0 and 4095 are rejected as invalid. Calibration is required before % is valid. GPIO34 is input-only. |
| DHT22 temperature / humidity | **GPIO27** | Digital input/output (single-wire) | DHT22 protocol | 3.3 V data. Fit a **4.7 kΩ–10 kΩ pull-up from DATA to 3.3 V** unless your DHT22 module already includes one. Pull-up status was not confirmed. |
| Float switch (low water) | **GPIO26** | Digital input with internal pull-up | Closed to GND = LOW = **water available** | Mount so the switch is closed when the tank has enough water and open when low. |
| Rain detection module | **GPIO25** | Digital input with internal pull-up | LOW = **rain detected** | Digital output of the rain module. Confirm the module output never exceeds 3.3 V. |
| Relay module input | **GPIO33** | Digital output | **Active LOW**: LOW = pump ON, HIGH = pump OFF | Pump is forced OFF at boot. Confirm your relay board's trigger polarity with a dry test. |
| Optional flow sensor | not assigned | Pulse input | Not installed | If installed later, use an output-capable GPIO, 3.3 V-compatible pulses, common ground, set pulses/L, then enable in Sensor Configuration. |

Board silkscreen labels vary by vendor; connect by GPIO number (for example `D34`, `D27`, `D26`,
`D25`, `D33`), not by physical position. GPIO34/35 are input-only and must never be used for the
relay, DHT22, or flow sensor.

## 2. Power wiring

```text
USB 5 V (PC) ──► ESP32 USB port
ESP32 3V3 ─────► soil sensor VCC, DHT22 VCC, rain module VCC
ESP32 GND ─────► sensor GNDs, relay module GND, pump supply negative (common ground)

Separate pump DC supply (+)
        │
        ▼
   Relay COM ── Relay NO ──► Pump (+)
   Pump (−) ──► Pump supply (−) ──► common ground with ESP32 GND
   Flyback diode across pump terminals (cathode to +) if not already on the relay board
```

- The relay is a switch in series with the pump supply. Do **not** power the pump through the ESP32 board.
- Keep the pump supply voltage and current within the pump's and relay contact ratings. Use a supply
  sized for the pump's startup current.
- Relay modules commonly need 5 V for the coil and accept a 3.3 V logic input for active-LOW trigger
  modules. Some modules have a JD-VCC jumper or separate logic supply. Follow your module's
  documentation and measure the relay input behavior before connecting the pump. If your relay
  board is active HIGH, change the polarity in Sensor Configuration and re-verify; the default
  active LOW assumption comes from the confirmed plan.
- Add a flyback diode across the pump (if not on the relay board) to suppress inductive kickback.
- Common ground between ESP32, sensors, relay logic, and pump supply is required.
- Keep water away from the ESP32, relay board, and USB connection. Power the pump from a separate
  supply; do not draw pump current from the ESP32 USB 5 V pin.

## 3. Sensor notes and connections

### Capacitive soil moisture sensor
- VCC to 3.3 V, GND to GND, analog output (AOUT) to **GPIO34**.
- Keep the probe electronics above soil/water level; only the sensing blade goes into the soil.
- Record dry and wet references on the actual soil mix with the Calibration page. Do not copy another sensor's values.
- If raw reads 0 or 4095, the firmware treats the reading as invalid (`out_of_range`), blocks
  automatic irrigation, and the Calibration page refuses to record it. Check power, ground, and signal wiring.
- Sample interval: 500 ms. Electrode corrosion is reduced by powering from a GPIO only with extra circuitry;
  this prototype powers the sensor continuously from 3.3 V, which is acceptable for a college demonstration
  but expect drift over long-term use.

### DHT22 temperature and humidity sensor
- VCC to 3.3 V, GND to GND, DATA to **GPIO27**.
- Fit a 4.7 kΩ–10 kΩ pull-up resistor between DATA and 3.3 V unless your module has one built in.
  This pull-up was not confirmed during planning, so check it on your board.
- Keep the sensor out of direct water spray and away from the pump's heat.
- If the DHT22 read fails, both temperature and humidity report invalid with `dht_read_failed`;
  a notification is generated and automatic/scheduled watering continues only if the other required sensors are valid.
- Firmware reads the DHT22 every 2.5 s (minimum DHT22 read period is 2 s).

### Float switch (low water)
- One lead to **GPIO26**, the other lead to **GND**. The internal pull-up reads LOW when the switch is closed.
- Confirmed logic: **closed = LOW = water available**; open = HIGH = low water.
- Use the Live Monitoring page to confirm the reading says "Available" when the float is in the full position
  and "LOW" when you move it to the low position. If your switch is normally closed the opposite way,
  invert the physical orientation or adjust the wiring — never work around a reversed float by assuming it is correct.
- Disabling the float switch blocks all pump starts; manual starts are rejected with `invalid_water_sensor`.
- Low water stops the pump immediately. The minimum off time applies before automatic restart after water returns.

### Rain detection sensor
- VCC to 3.3 V (confirm on your module it works at 3.3 V and outputs no more than 3.3 V), GND to GND,
  digital output (DO) to **GPIO25**.
- Confirmed logic: **LOW = rain detected**. Many digital rain boards have a sensitivity potentiometer;
  adjust it per the module's instructions and verify the state in Live Monitoring with a dry and a wet sensing pad.
- The rain sensor is required for automatic and scheduled modes: if it is disabled or invalid, automatic starts
  are blocked and running automatic/scheduled irrigation stops immediately. Manual starts are not blocked by rain.
- Keep the sensing pad outdoors / in the simulated rain area and the comparator electronics dry.

### Relay module and pump
- Relay input pin to **GPIO33**; relay module VCC/GND per its documentation; common ground with ESP32.
- Active LOW default: GPIO33 HIGH at boot = relay OFF. The firmware drives GPIO33 OFF before other
  initialization and when the relay pin/polarity changes.
- Most active-LOW relay boards have an input pull-up that holds the input HIGH during ESP32 reset so the
  relay stays OFF. **Verify this on your board.** If the relay clicks on during reset, add a suitable pull-up
  from the relay input to its logic-high supply (respecting the module's input voltage) and re-test with the pump
  disconnected.
- Wire the pump supply through the relay's COM and NO contacts so the pump runs only when the relay is energized.
- Leave the pump supply physically disconnected during the first ESP32 boot, pin changes, and firmware upload.

## 4. Assembly and dry-test procedure

1. Unplug the pump's DC supply or disconnect the pump lead from the relay. Keep USB connected only for the ESP32/sensors.
2. Wire sensors and relay logic with power off. Double-check 3.3 V, GND, and GPIO numbers.
3. Connect the ESP32 by USB. Confirm a COM port appears (see `TROUBLESHOOTING.md` if not).
4. Start the app (`scripts\run_app.ps1`) and connect over USB Serial.
5. Open **Live Monitoring** and check each reading:
   - Soil raw ADC changes when the probe is moved between dry and wet soil and is not 0/4095.
   - DHT22 temperature and humidity show plausible room values.
   - Float switch reads "Available" with the float in the full position and "LOW" when lowered.
   - Rain sensor reads "Dry" when the pad is dry and "Rain" when wetted.
   - Flow shows "Not installed" (disabled).
6. Open **Calibration** and record dry-soil and wet-soil references; apply. Confirm soil % now appears in Live Monitoring.
7. Watch the relay module LED only (pump still disconnected). It should be off after boot. In **Irrigation Control**,
   switch to Manual, start a short pump run, and confirm the relay clicks ON and OFF with the UI status.
8. Test safety before connecting the pump: simulate low water (float switch) and confirm the pump stops/blocks;
   wet the rain pad in Automatic mode and confirm auto irrigation is blocked; test Emergency stop and reset.
9. Power off, connect the pump to the relay's NO contact and pump supply, then keep water in the tank and
   test a short manual run with a safe, low-voltage pump supply.

## 5. Pin restrictions enforced by firmware and backend

- Safe output-capable pins: GPIO 4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33.
- Input-only pins: GPIO 34, 35 (usable for float/rain/soil; never for relay, DHT22, or flow).
- Soil moisture must use an ADC1 pin: GPIO 32, 33, 34, 35, 36, or 39.
- DHT22, relay, and optional flow need output-capable pins.
- A GPIO cannot be assigned to two roles.
- Boot-strapping, flash, and UART0 pins are rejected. The firmware re-validates on the device and rejects unsafe configurations.

## 6. Bench checklist

See `HARDWARE_CHECKLIST.md` for the signed-off confirmation table and remaining physical checks
(DHT22 pull-up, relay OFF at reset, calibration values, optional flow sensor). Do not skip those checks.
