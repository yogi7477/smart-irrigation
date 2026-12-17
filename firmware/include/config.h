#pragma once

// ---------------------------------------------------------------------------
// Firmware identity and protocol
// ---------------------------------------------------------------------------
#define FIRMWARE_VERSION "1.0.0"
#define DEVICE_ID "esp32-irrigation"
#define PROTOCOL_VERSION 1

// ---------------------------------------------------------------------------
// USB Serial and BLE
// ---------------------------------------------------------------------------
#define SERIAL_BAUD 115200
#define BLE_DEVICE_NAME "SmartIrrigation-ESP32"
#define BLE_SERVICE_UUID "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define BLE_RX_CHAR_UUID "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
#define BLE_TX_CHAR_UUID "6e400003-b5a3-f393-e0a9-e50e24dcca9e"

#define MAX_MESSAGE_BYTES 8192
#define BLE_CHUNK_SIZE 20
#define BLE_TX_RING_CHUNKS 700
#define BLE_TX_SPACING_MS 6

// ---------------------------------------------------------------------------
// Loop intervals
// ---------------------------------------------------------------------------
#define TELEMETRY_INTERVAL_MS 1000UL
#define SOIL_SAMPLE_INTERVAL_MS 500UL
#define DHT_READ_INTERVAL_MS 2500UL
#define DIGITAL_SAMPLE_INTERVAL_MS 20UL
#define FLOW_SAMPLE_INTERVAL_MS 1000UL
#define DIGITAL_DEBOUNCE_SAMPLES 3

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------
#define MAX_SCHEDULES 8
#define MAX_DEDUPE_ENTRIES 32
#define DEDUPE_ACK_MAX 420
#define INPUT_CHUNK_BYTES 128
#define INPUT_QUEUE_LENGTH 32

// ---------------------------------------------------------------------------
// Confirmed default wiring: Plan A for the 30-pin ESP32 DevKit V1
// ---------------------------------------------------------------------------
#define DEFAULT_SOIL_GPIO 34
#define DEFAULT_DHT_GPIO 27
#define DEFAULT_FLOAT_GPIO 26
#define DEFAULT_RAIN_GPIO 25
#define DEFAULT_RELAY_GPIO 33
#define FLOW_GPIO_UNASSIGNED (-1)
#define DEFAULT_RELAY_ACTIVE_LOW true

// ---------------------------------------------------------------------------
// Confirmed default logic
// ---------------------------------------------------------------------------
// Float switch: GPIO to switch to GND, internal pull-up, LOW = water available.
#define FLOAT_WATER_AVAILABLE_LEVEL LOW
// Rain sensor digital output: LOW = rain detected.
#define RAIN_DETECTED_LEVEL LOW
// Relay: active LOW (LOW on the relay input turns the pump ON).
// Default auto settings (application limits, not sensor calibration).
#define DEFAULT_SOIL_THRESHOLD_PCT 35.0f
#define DEFAULT_HYSTERESIS_PCT 5.0f
#define DEFAULT_MAX_RUNTIME_S 600UL
#define DEFAULT_MIN_OFF_S 30UL
#define DEFAULT_MANUAL_WATCHDOG_S 5UL

// Soil moisture ADC: classic ESP32, 12-bit, 0..4095. No universal calibration values.
#define SOIL_ADC_MAX 4095
#define SOIL_CALIBRATION_MIN_SPAN 100

// Optional flow sensor pin must be interrupt-capable on this board.
#define FLOW_MAX_PULSES_PER_LITRE 1000000UL
