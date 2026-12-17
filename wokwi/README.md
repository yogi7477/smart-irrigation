# Wokwi 3D wiring diagram

This folder has the files for the Wokwi web simulator. Wokwi shows the ESP32 circuit as a 3D board. It uses the same Plan A pins as the real firmware.

| Wokwi part | Real part | ESP32 pin |
| --- | --- | --- |
| Potentiometer `soil` | Capacitive soil moisture sensor | GPIO34 (ADC) |
| DHT22 `dht` | DHT22 air sensor | GPIO27 |
| Pushbutton `floatSw` | Float switch (pressed = water OK) | GPIO26 to GND |
| Slide switch `rainSw` | Rain sensor (right = rain) | GPIO25 to GND |
| LED `pumpLed` + 220 ohm | Relay module + pump (LED on = pump on) | GPIO33 (active LOW) |

The firmware pins are in `firmware/include/config.h`. The real firmware also has manual mode, schedules, emergency stop, and run-time limits. `sketch.ino` is a short demo for the Wokwi diagram. It uses only the automatic start and stop rule.

## Open the diagram on the Wokwi web page

1. Go to <https://wokwi.com/projects/new/esp32>.
2. Click the **diagram.json** tab. Select all text there and replace it with the contents of `wokwi/diagram.json` in this project.
3. Click the **sketch.ino** tab. Select all text there and replace it with the contents of `wokwi/sketch.ino`.
4. Add a file named `libraries.txt` (click the **+** tab, choose **Library Manager** or add a text file) and paste `DHT sensor library` from `wokwi/libraries.txt`.
5. Click the green **Play** button. The circuit starts and the serial monitor shows the JSON telemetry.
6. Turn the soil potentiometer down. Hold the float button down (or hold the **F** key, or Ctrl-click the button to keep it pressed) with the rain switch on the left. The green pump LED turns on. Turn the soil up or slide the rain switch to the right to turn it off.
7. Sign in to Wokwi (free) and click **Save** to keep the project. Click **Share** to get a link or take a screenshot for the report.

## Notes

- The float pushbutton is held down to mean "water is available". A real float switch closes to GND when the water is high enough.
- Slide the rain switch to the right to set rain. When rain is set, the pump stops. The switch connects the common pin (2) to pin 3 (GND) on the right.
- The LED stands for the relay and pump. A real relay module is powered from 5 V and switches the pump on a separate supply.
- Do not use this demo sketch on the real ESP32. Use `firmware/` for hardware. The real firmware uses USB Serial and BLE JSON messages from the app.
