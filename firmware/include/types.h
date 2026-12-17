#pragma once

#include <Arduino.h>
#include <math.h>
#include <string.h>

#include "config.h"

#define SOURCE_SERIAL 0
#define SOURCE_BLE 1

enum class OpMode : uint8_t {
  AUTO = 0,
  MANUAL = 1,
  SCHEDULED = 2,
};

inline const char* modeName(OpMode mode) {
  switch (mode) {
    case OpMode::AUTO: return "auto";
    case OpMode::MANUAL: return "manual";
    case OpMode::SCHEDULED: return "scheduled";
    default: return "auto";
  }
}

struct DeviceConfig {
  float soilThresholdPct;
  float hysteresisPct;
  uint32_t maxRuntimeS;
  uint32_t minOffS;
  uint32_t manualWatchdogS;

  bool soilEnabled;
  int8_t soilGpio;
  bool dhtEnabled;
  int8_t dhtGpio;
  bool floatEnabled;
  int8_t floatGpio;
  bool rainEnabled;
  int8_t rainGpio;
  bool flowEnabled;
  int8_t flowGpio;
  uint32_t pulsesPerLitre;

  int8_t relayGpio;
  bool relayActiveLow;

  bool soilCalibrated;
  uint16_t soilDryRaw;
  uint16_t soilWetRaw;
};

struct Schedule {
  char id[40];
  char name[81];
  bool enabled;
  uint8_t hour;
  uint8_t minute;
  uint8_t daysMask;  // bit 0 = Monday (ISO weekday 1) ... bit 6 = Sunday (ISO weekday 7)
  uint32_t durationS;
};

struct SoilReading {
  bool enabled;
  bool ok;
  int raw;
  float pct;
  int8_t gpio;
  const char* error;
};

struct NumericReading {
  bool enabled;
  bool ok;
  float value;
  int8_t gpio;
  const char* error;
};

struct BoolReading {
  bool enabled;
  bool ok;
  bool value;
  int8_t gpio;
  const char* error;
};

struct FlowReading {
  bool enabled;
  bool ok;
  float valueLpm;
  float totalL;
  int8_t gpio;
  const char* error;
};

struct SensorReadings {
  SoilReading soil;
  NumericReading temperature;
  NumericReading humidity;
  BoolReading rain;
  BoolReading water;
  FlowReading flow;
};

struct RuntimeState {
  OpMode mode;
  bool pumpOn;
  char pumpReason[40];
  char pumpSource[16];
  uint32_t pumpStartedMs;
  bool hasLastStop;
  uint32_t lastStopMs;
  uint32_t manualLeaseS;
  uint32_t manualLeaseEndMs;
  uint32_t lastHostContactMs;
  uint8_t activeTransport;

  bool estop;
  bool runtimeLatch;
  bool operatorHold;

  bool activeSchedule;
  char activeScheduleId[40];
  uint32_t activeScheduleEndMs;

  bool timeSynced;
  uint32_t localEpochBase;
  uint32_t timeSyncBaseMs;
  int16_t tzOffsetMin;

  uint32_t seq;
  uint32_t configVersion;

  int32_t triggeredDay[MAX_SCHEDULES];
  bool triggeredValid[MAX_SCHEDULES];
};

struct CommandOutcome {
  bool ok;
  const char* error;
  String message;

  CommandOutcome() : ok(false), error(nullptr), message("") {}
};

struct InputChunk {
  uint8_t source;
  uint16_t len;
  uint8_t data[INPUT_CHUNK_BYTES];
};

inline DeviceConfig defaultConfig() {
  DeviceConfig c;
  c.soilThresholdPct = DEFAULT_SOIL_THRESHOLD_PCT;
  c.hysteresisPct = DEFAULT_HYSTERESIS_PCT;
  c.maxRuntimeS = DEFAULT_MAX_RUNTIME_S;
  c.minOffS = DEFAULT_MIN_OFF_S;
  c.manualWatchdogS = DEFAULT_MANUAL_WATCHDOG_S;

  c.soilEnabled = true;
  c.soilGpio = DEFAULT_SOIL_GPIO;
  c.dhtEnabled = true;
  c.dhtGpio = DEFAULT_DHT_GPIO;
  c.floatEnabled = true;
  c.floatGpio = DEFAULT_FLOAT_GPIO;
  c.rainEnabled = true;
  c.rainGpio = DEFAULT_RAIN_GPIO;
  c.flowEnabled = false;
  c.flowGpio = FLOW_GPIO_UNASSIGNED;
  c.pulsesPerLitre = 0;

  c.relayGpio = DEFAULT_RELAY_GPIO;
  c.relayActiveLow = DEFAULT_RELAY_ACTIVE_LOW;

  // No universal calibration: valid only after the user records real samples.
  c.soilCalibrated = false;
  c.soilDryRaw = 0;
  c.soilWetRaw = 0;
  return c;
}

extern DeviceConfig g_config;
extern RuntimeState g_runtime;
extern SensorReadings g_readings;
extern Schedule g_schedules[MAX_SCHEDULES];
extern uint8_t g_scheduleCount;
extern QueueHandle_t g_inputQueue;
