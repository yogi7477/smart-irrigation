#include <Arduino.h>
#include <string.h>

#include "ble_comms.h"
#include "config.h"
#include "protocol.h"
#include "safety.h"
#include "sensors.h"
#include "store.h"
#include "types.h"

// Global application state (declared extern in types.h).
DeviceConfig g_config;
RuntimeState g_runtime;
SensorReadings g_readings;
Schedule g_schedules[MAX_SCHEDULES];
uint8_t g_scheduleCount = 0;
QueueHandle_t g_inputQueue = nullptr;

void setup() {
  // 1. Critical safety: force the default relay pin OFF before any other initialization.
  safetyForcePumpOffAtBoot();

  // 2. Load persistent configuration and latches, then drive the configured relay OFF.
  memset(&g_runtime, 0, sizeof(g_runtime));
  storeBegin();
  safetyInit();

  // 3. Start USB Serial for telemetry and commands.
  Serial.begin(SERIAL_BAUD);
  delay(50);

  // 4. Input queue must exist before BLE callbacks can queue writes.
  g_inputQueue = xQueueCreate(INPUT_QUEUE_LENGTH, sizeof(InputChunk));

  // 5. Sensors, BLE, and initial safety evaluation.
  sensorsInit();
  bleInit();

  Serial.println();
  Serial.print(F("Smart Irrigation firmware "));
  Serial.println(F(FIRMWARE_VERSION));
  Serial.print(F("Pins - soil:"));
  Serial.print(g_config.soilGpio);
  Serial.print(F(" dht22:"));
  Serial.print(g_config.dhtGpio);
  Serial.print(F(" float:"));
  Serial.print(g_config.floatGpio);
  Serial.print(F(" rain:"));
  Serial.print(g_config.rainGpio);
  Serial.print(F(" relay:"));
  Serial.print(g_config.relayGpio);
  Serial.print(F(" (active "));
  Serial.print(g_config.relayActiveLow ? F("LOW") : F("HIGH"));
  Serial.println(F(")"));
  Serial.println(F("Pump is OFF at startup. Automatic mode will start only when sensors and safety checks allow."));

  safetyUpdate();
}

void loop() {
  // Queue USB Serial bytes for the shared line framer.
  while (Serial.available() > 0) {
    uint8_t buffer[64];
    size_t available = (size_t)Serial.available();
    size_t wanted = available > sizeof(buffer) ? sizeof(buffer) : available;
    size_t readCount = Serial.readBytes(buffer, wanted);
    if (readCount == 0) break;
    appQueueIncoming(SOURCE_SERIAL, buffer, readCount);
  }

  protocolLoop();  // incoming commands, acknowledgements, periodic telemetry
  sensorsLoop();   // periodic soil, DHT22, float, rain, and optional flow sampling
  safetyUpdate();  // local pump state machine and safety interlocks
  bleLoop();       // paced BLE notification chunks

  delay(1);        // yield to the ESP32 RTOS and BLE stack
}
