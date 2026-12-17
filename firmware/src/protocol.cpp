#include "protocol.h"

#include <ArduinoJson.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "ble_comms.h"
#include "config.h"
#include "config_validate.h"
#include "safety.h"
#include "sensors.h"
#include "store.h"

namespace {

char rxBuffer[2][MAX_MESSAGE_BYTES + 1];
size_t rxLength[2] = {0, 0};
bool rxOverflow[2] = {false, false};
uint32_t lastTelemetryMs = 0;

struct DedupeEntry {
  bool used;
  char id[40];
  char ack[DEDUPE_ACK_MAX];
};

DedupeEntry dedupeCache[MAX_DEDUPE_ENTRIES];
uint8_t dedupeNext = 0;

void sendToBoth(const char* line) {
  Serial.println(line);
  if (bleIsConnected()) {
    bleEnqueueLine(line);
  }
}

void sendToSource(uint8_t source, const char* line) {
  if (source == SOURCE_BLE) {
    if (bleIsConnected()) {
      bleEnqueueLine(line);
    }
  } else {
    Serial.println(line);
  }
}

void setOutcomeError(CommandOutcome& outcome, const char* code, const char* message) {
  outcome.ok = false;
  outcome.error = code;
  outcome.message = message;
}

void setOutcomeOk(CommandOutcome& outcome, const char* message) {
  outcome.ok = true;
  outcome.error = nullptr;
  outcome.message = message;
}

int findDedupe(const char* id) {
  for (uint8_t i = 0; i < MAX_DEDUPE_ENTRIES; i++) {
    if (dedupeCache[i].used && strcmp(dedupeCache[i].id, id) == 0) {
      return (int)i;
    }
  }
  return -1;
}

void storeDedupe(const char* id, const String& ack) {
  if (strlen(id) == 0 || strlen(id) >= sizeof(dedupeCache[0].id)) {
    return;
  }
  DedupeEntry& entry = dedupeCache[dedupeNext];
  entry.used = true;
  strlcpy(entry.id, id, sizeof(entry.id));
  strlcpy(entry.ack, ack.c_str(), sizeof(entry.ack));
  dedupeNext = (uint8_t)((dedupeNext + 1) % MAX_DEDUPE_ENTRIES);
}

// ---------------------------------------------------------------------------
// Argument helpers
// ---------------------------------------------------------------------------

bool argFloat(JsonObjectConst args, const char* key, float& out) {
  JsonVariantConst value = args[key];
  if (value.isNull()) return false;
  if (!(value.is<float>() || value.is<double>() || value.is<int>() || value.is<long>())) return false;
  out = value.as<float>();
  return isfinite(out);
}

bool argLong(JsonObjectConst args, const char* key, long& out) {
  JsonVariantConst value = args[key];
  if (value.isNull()) return false;
  if (!(value.is<long>() || value.is<int>())) return false;
  out = value.as<long>();
  return true;
}

bool argBool(JsonObjectConst args, const char* key, bool& out) {
  JsonVariantConst value = args[key];
  if (value.isNull() || !value.is<bool>()) return false;
  out = value.as<bool>();
  return true;
}

bool argString(JsonObjectConst args, const char* key, const char*& out) {
  JsonVariantConst value = args[key];
  if (value.isNull() || !value.is<const char*>()) return false;
  out = value.as<const char*>();
  return out != nullptr;
}

bool readGpio(JsonObjectConst obj, const char* key, int8_t& out) {
  JsonVariantConst value = obj[key];
  if (value.isNull()) {
    out = -1;
    return true;
  }
  if (!(value.is<int>() || value.is<long>())) return false;
  long gpio = value.as<long>();
  if (gpio < -1 || gpio > 39) return false;
  out = (int8_t)gpio;
  return true;
}

bool readEnabledGpio(JsonObjectConst sensors, const char* name, bool& enabled, int8_t& gpio) {
  JsonVariantConst entry = sensors[name];
  if (entry.isNull() || !entry.is<JsonObjectConst>()) return false;
  JsonObjectConst obj = entry.as<JsonObjectConst>();
  if (!argBool(obj, "enabled", enabled)) return false;
  if (!readGpio(obj, "gpio", gpio)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Telemetry helpers
// ---------------------------------------------------------------------------

void setErrorField(JsonObject obj, const char* key, const char* error) {
  if (error != nullptr) {
    obj[key] = error;
  } else {
    obj[key] = nullptr;
  }
}

void setFloatOrNull(JsonObject obj, const char* key, float value, bool valid) {
  if (valid && isfinite(value)) {
    obj[key] = value;
  } else {
    obj[key] = nullptr;
  }
}

void setBoolOrNull(JsonObject obj, const char* key, bool value, bool valid) {
  if (valid) {
    obj[key] = value;
  } else {
    obj[key] = nullptr;
  }
}

void setGpioOrNull(JsonObject obj, int gpio) {
  if (gpio >= 0) {
    obj["gpio"] = gpio;
  } else {
    obj["gpio"] = nullptr;
  }
}

void buildTelemetry(JsonDocument& doc) {
  const SensorReadings& r = g_readings;
  uint32_t now = millis();

  doc["type"] = "telemetry";
  doc["protocol"] = PROTOCOL_VERSION;
  doc["device_id"] = DEVICE_ID;
  g_runtime.seq++;
  doc["seq"] = g_runtime.seq;
  doc["uptime_ms"] = now;
  doc["mode"] = modeName(g_runtime.mode);
  doc["time_synced"] = g_runtime.timeSynced;

  JsonObject pump = doc["pump"].to<JsonObject>();
  pump["on"] = g_runtime.pumpOn;
  pump["reason"] = g_runtime.pumpReason;
  if (g_runtime.pumpOn && g_runtime.pumpSource[0] != '\0') {
    pump["source"] = g_runtime.pumpSource;
  } else {
    pump["source"] = nullptr;
  }
  pump["runtime_ms"] = g_runtime.pumpOn ? (uint32_t)(now - g_runtime.pumpStartedMs) : 0U;
  if (g_runtime.pumpOn && g_runtime.mode == OpMode::MANUAL && g_runtime.manualLeaseEndMs != 0) {
    int32_t remaining = (int32_t)(g_runtime.manualLeaseEndMs - now);
    pump["lease_remaining_ms"] = remaining > 0 ? (uint32_t)remaining : 0U;
  } else {
    pump["lease_remaining_ms"] = nullptr;
  }

  doc["estop"] = g_runtime.estop;

  JsonObject readings = doc["readings"].to<JsonObject>();

  JsonObject soil = readings["soil"].to<JsonObject>();
  soil["enabled"] = r.soil.enabled;
  soil["ok"] = r.soil.ok;
  if (r.soil.enabled) {
    soil["raw"] = r.soil.raw;
  } else {
    soil["raw"] = nullptr;
  }
  setFloatOrNull(soil, "pct", r.soil.pct, r.soil.ok);
  setGpioOrNull(soil, r.soil.gpio);
  setErrorField(soil, "error", r.soil.error);

  JsonObject temperature = readings["temperature_c"].to<JsonObject>();
  temperature["enabled"] = r.temperature.enabled;
  temperature["ok"] = r.temperature.ok;
  setFloatOrNull(temperature, "value", r.temperature.value, r.temperature.ok);
  setGpioOrNull(temperature, r.temperature.gpio);
  setErrorField(temperature, "error", r.temperature.error);

  JsonObject humidity = readings["humidity_pct"].to<JsonObject>();
  humidity["enabled"] = r.humidity.enabled;
  humidity["ok"] = r.humidity.ok;
  setFloatOrNull(humidity, "value", r.humidity.value, r.humidity.ok);
  setGpioOrNull(humidity, r.humidity.gpio);
  setErrorField(humidity, "error", r.humidity.error);

  JsonObject rain = readings["rain"].to<JsonObject>();
  rain["enabled"] = r.rain.enabled;
  rain["ok"] = r.rain.ok;
  setBoolOrNull(rain, "value", r.rain.value, r.rain.ok);
  setGpioOrNull(rain, r.rain.gpio);
  setErrorField(rain, "error", r.rain.error);

  JsonObject water = readings["water_ok"].to<JsonObject>();
  water["enabled"] = r.water.enabled;
  water["ok"] = r.water.ok;
  setBoolOrNull(water, "value", r.water.value, r.water.ok);
  setGpioOrNull(water, r.water.gpio);
  setErrorField(water, "error", r.water.error);

  JsonObject flow = readings["flow"].to<JsonObject>();
  flow["enabled"] = r.flow.enabled;
  flow["ok"] = r.flow.ok;
  setFloatOrNull(flow, "value_lpm", r.flow.valueLpm, r.flow.ok);
  setFloatOrNull(flow, "total_l", r.flow.totalL, r.flow.ok);
  setGpioOrNull(flow, g_config.flowGpio);
  setErrorField(flow, "error", r.flow.error);

  bool invalidSensor = (r.soil.enabled && !r.soil.ok) ||
                       (r.temperature.enabled && !r.temperature.ok) ||
                       (r.humidity.enabled && !r.humidity.ok) ||
                       (r.rain.enabled && !r.rain.ok) ||
                       (r.water.enabled && !r.water.ok) ||
                       (r.flow.enabled && !r.flow.ok);
  bool lowWater = r.water.enabled && r.water.ok && !r.water.value;
  bool rainDetected = r.rain.enabled && r.rain.ok && r.rain.value;

  JsonObject safety = doc["safety"].to<JsonObject>();
  safety["low_water"] = lowWater;
  safety["rain_detected"] = rainDetected;
  safety["runtime_limit_reached"] = g_runtime.runtimeLatch;
  safety["invalid_sensor"] = invalidSensor;
  safety["auto_paused"] = g_runtime.operatorHold;
  safety["runtime_latched"] = g_runtime.runtimeLatch;
  safety["max_runtime_s"] = g_config.maxRuntimeS;

  doc["config_version"] = g_runtime.configVersion;
}

String buildAck(const char* id, const char* cmd, const CommandOutcome& outcome) {
  JsonDocument doc;
  doc["type"] = "ack";
  doc["protocol"] = PROTOCOL_VERSION;
  doc["id"] = id;
  doc["cmd"] = cmd;
  doc["ok"] = outcome.ok;
  if (outcome.error != nullptr) {
    doc["error"] = outcome.error;
  } else {
    doc["error"] = nullptr;
  }
  if (outcome.message.length() > 0) {
    doc["message"] = outcome.message;
  } else {
    doc["message"] = nullptr;
  }
  String out;
  serializeJson(doc, out);
  return out;
}

// ---------------------------------------------------------------------------
// Command execution
// ---------------------------------------------------------------------------

CommandOutcome executeSetSensorConfig(JsonObjectConst args) {
  CommandOutcome outcome;
  JsonVariantConst sensorsVar = args["sensors"];
  JsonVariantConst relayVar = args["relay"];
  if (!sensorsVar.is<JsonObjectConst>() || !relayVar.is<JsonObjectConst>()) {
    setOutcomeError(outcome, "invalid_args", "sensors and relay objects are required");
    return outcome;
  }
  JsonObjectConst sensors = sensorsVar.as<JsonObjectConst>();
  JsonObjectConst relay = relayVar.as<JsonObjectConst>();

  DeviceConfig candidate = g_config;
  if (!readEnabledGpio(sensors, "soil", candidate.soilEnabled, candidate.soilGpio) ||
      !readEnabledGpio(sensors, "dht22", candidate.dhtEnabled, candidate.dhtGpio) ||
      !readEnabledGpio(sensors, "float", candidate.floatEnabled, candidate.floatGpio) ||
      !readEnabledGpio(sensors, "rain", candidate.rainEnabled, candidate.rainGpio) ||
      !readEnabledGpio(sensors, "flow", candidate.flowEnabled, candidate.flowGpio)) {
    setOutcomeError(outcome, "invalid_args", "Each sensor needs boolean enabled and a valid gpio (0..39 or null)");
    return outcome;
  }
  JsonObjectConst flowObj = sensors["flow"].as<JsonObjectConst>();
  long pulses = 0;
  if (!argLong(flowObj, "pulses_per_litre", pulses) || pulses < 0 || pulses > (long)FLOW_MAX_PULSES_PER_LITRE) {
    setOutcomeError(outcome, "invalid_args", "sensors.flow.pulses_per_litre must be 0..1000000");
    return outcome;
  }
  candidate.pulsesPerLitre = (uint32_t)pulses;

  if (!argBool(relay, "active_low", candidate.relayActiveLow)) {
    setOutcomeError(outcome, "invalid_args", "relay.active_low must be true or false");
    return outcome;
  }
  int8_t relayGpio = -1;
  if (!readGpio(relay, "gpio", relayGpio) || relayGpio < 0) {
    setOutcomeError(outcome, "invalid_args", "relay.gpio must be 0..39");
    return outcome;
  }
  candidate.relayGpio = relayGpio;

  char error[160];
  if (!validateDeviceConfig(candidate, error, sizeof(error))) {
    setOutcomeError(outcome, "invalid_config", error);
    return outcome;
  }

  safetyOnConfigChanging();
  g_config = candidate;
  safetyAfterConfigApplied();
  sensorsApplyConfig();
  g_runtime.configVersion++;
  storeSaveConfig();
  protocolEmitEvent("config_changed", nullptr, "sensors");
  setOutcomeOk(outcome, "Sensor and relay configuration applied");
  return outcome;
}

CommandOutcome executeSetSchedules(JsonObjectConst args) {
  CommandOutcome outcome;
  JsonVariantConst schedulesVar = args["schedules"];
  if (!schedulesVar.is<JsonArrayConst>()) {
    setOutcomeError(outcome, "invalid_args", "schedules must be a list");
    return outcome;
  }
  JsonArrayConst items = schedulesVar.as<JsonArrayConst>();
  if (items.size() > MAX_SCHEDULES) {
    setOutcomeError(outcome, "invalid_args", "At most 8 schedules are supported");
    return outcome;
  }

  Schedule loaded[MAX_SCHEDULES];
  uint8_t count = 0;
  for (JsonObjectConst item : items) {
    Schedule s;
    memset(&s, 0, sizeof(s));

    const char* id = nullptr;
    const char* name = nullptr;
    const char* startTime = nullptr;
    if (!argString(item, "id", id) || strlen(id) == 0 || strlen(id) >= sizeof(s.id)) {
      setOutcomeError(outcome, "invalid_args", "Each schedule needs an id of 1..36 characters");
      return outcome;
    }
    for (uint8_t i = 0; i < count; i++) {
      if (strcmp(loaded[i].id, id) == 0) {
        setOutcomeError(outcome, "duplicate_schedule_id", "Duplicate schedule id");
        return outcome;
      }
    }
    if (!argString(item, "name", name) || strlen(name) == 0 || strlen(name) >= sizeof(s.name)) {
      setOutcomeError(outcome, "invalid_args", "Each schedule needs a name of 1..80 characters");
      return outcome;
    }
    bool enabled = true;
    if (!argBool(item, "enabled", enabled)) {
      setOutcomeError(outcome, "invalid_args", "Schedule enabled must be true or false");
      return outcome;
    }
    if (!argString(item, "start_time", startTime) || strlen(startTime) != 5 || startTime[2] != ':') {
      setOutcomeError(outcome, "invalid_args", "Schedule start_time must be HH:MM");
      return outcome;
    }
    for (int i = 0; i < 5; i++) {
      if (i == 2) continue;
      if (startTime[i] < '0' || startTime[i] > '9') {
        setOutcomeError(outcome, "invalid_args", "Schedule start_time must be HH:MM");
        return outcome;
      }
    }
    uint8_t hour = (uint8_t)((startTime[0] - '0') * 10 + (startTime[1] - '0'));
    uint8_t minute = (uint8_t)((startTime[3] - '0') * 10 + (startTime[4] - '0'));
    if (hour > 23 || minute > 59) {
      setOutcomeError(outcome, "invalid_args", "Schedule start_time must be a valid 24-hour time");
      return outcome;
    }
    JsonVariantConst daysVar = item["days"];
    if (!daysVar.is<JsonArrayConst>()) {
      setOutcomeError(outcome, "invalid_args", "Schedule days must be a non-empty list of ISO weekdays 1..7");
      return outcome;
    }
    JsonArrayConst days = daysVar.as<JsonArrayConst>();
    if (days.size() == 0 || days.size() > 7) {
      setOutcomeError(outcome, "invalid_args", "Select at least one day (1=Mon ... 7=Sun)");
      return outcome;
    }
    uint8_t mask = 0;
    for (JsonVariantConst dayVar : days) {
      if (!(dayVar.is<int>() || dayVar.is<long>())) {
        setOutcomeError(outcome, "invalid_args", "Days must be ISO weekdays 1..7");
        return outcome;
      }
      long day = dayVar.as<long>();
      if (day < 1 || day > 7) {
        setOutcomeError(outcome, "invalid_args", "Days must be ISO weekdays 1..7");
        return outcome;
      }
      mask |= (uint8_t)(1U << (day - 1));
    }
    if (mask == 0) {
      setOutcomeError(outcome, "invalid_args", "Select at least one day");
      return outcome;
    }
    long duration = 0;
    if (!argLong(item, "duration_s", duration) || duration < 5 || duration > 3600) {
      setOutcomeError(outcome, "invalid_args", "Schedule duration_s must be 5..3600");
      return outcome;
    }
    if ((uint32_t)duration > g_config.maxRuntimeS) {
      char message[128];
      snprintf(message, sizeof(message), "Schedule duration %lds exceeds the maximum pump runtime %lu s",
               duration, (unsigned long)g_config.maxRuntimeS);
      setOutcomeError(outcome, "schedule_too_long", message);
      return outcome;
    }

    strlcpy(s.id, id, sizeof(s.id));
    strlcpy(s.name, name, sizeof(s.name));
    s.enabled = enabled;
    s.hour = hour;
    s.minute = minute;
    s.daysMask = mask;
    s.durationS = (uint32_t)duration;
    loaded[count++] = s;
  }

  if (count > 0) {
    memcpy(g_schedules, loaded, sizeof(Schedule) * count);
  }
  g_scheduleCount = count;
  safetyOnSchedulesChanged();
  storeSaveSchedules();
  protocolEmitEvent("schedules_changed", nullptr, nullptr);
  char message[64];
  snprintf(message, sizeof(message), "%u schedule(s) saved on device", (unsigned)count);
  setOutcomeOk(outcome, message);
  return outcome;
}

CommandOutcome executeCommand(uint8_t source, const char* cmd, JsonObjectConst args) {
  (void)source;
  CommandOutcome outcome;

  if (strcmp(cmd, "ping") == 0) {
    setOutcomeOk(outcome, "pong");
    return outcome;
  }
  if (strcmp(cmd, "get_status") == 0) {
    setOutcomeOk(outcome, "");
    return outcome;
  }
  if (strcmp(cmd, "set_time") == 0) {
    JsonVariantConst epochVar = args["local_epoch_s"];
    long long epochValue = 0;
    if (!(epochVar.is<long long>() || epochVar.is<long>())) {
      setOutcomeError(outcome, "invalid_args", "local_epoch_s is required");
      return outcome;
    }
    epochValue = epochVar.as<long long>();
    if (epochValue < 1000000000LL || epochValue > 4000000000LL) {
      setOutcomeError(outcome, "invalid_args", "local_epoch_s is out of range");
      return outcome;
    }
    long tz = 0;
    if (!args["tz_offset_min"].isNull()) {
      if (!argLong(args, "tz_offset_min", tz) || tz < -840 || tz > 840) {
        setOutcomeError(outcome, "invalid_args", "tz_offset_min must be -840..840");
        return outcome;
      }
    }
    g_runtime.localEpochBase = (uint32_t)epochValue;
    g_runtime.timeSyncBaseMs = millis();
    g_runtime.tzOffsetMin = (int16_t)tz;
    g_runtime.timeSynced = true;
    setOutcomeOk(outcome, "Time synchronized");
    return outcome;
  }
  if (strcmp(cmd, "set_mode") == 0) {
    const char* mode = nullptr;
    if (!argString(args, "mode", mode)) {
      setOutcomeError(outcome, "invalid_args", "mode must be auto, manual, or scheduled");
      return outcome;
    }
    OpMode newMode;
    if (strcmp(mode, "auto") == 0) {
      newMode = OpMode::AUTO;
    } else if (strcmp(mode, "manual") == 0) {
      newMode = OpMode::MANUAL;
    } else if (strcmp(mode, "scheduled") == 0) {
      newMode = OpMode::SCHEDULED;
    } else {
      setOutcomeError(outcome, "invalid_args", "mode must be auto, manual, or scheduled");
      return outcome;
    }
    safetyHandleMode(newMode, outcome);
    return outcome;
  }
  if (strcmp(cmd, "pump.start") == 0) {
    long lease = 60;
    if (!args["lease_s"].isNull()) {
      if (!argLong(args, "lease_s", lease)) {
        setOutcomeError(outcome, "invalid_args", "lease_s must be an integer");
        return outcome;
      }
    }
    if (lease < 1 || lease > (long)g_config.maxRuntimeS) {
      char message[96];
      snprintf(message, sizeof(message), "lease_s must be between 1 and %lu", (unsigned long)g_config.maxRuntimeS);
      setOutcomeError(outcome, "invalid_args", message);
      return outcome;
    }
    safetyHandleManualStart((uint32_t)lease, outcome);
    return outcome;
  }
  if (strcmp(cmd, "pump.stop") == 0) {
    safetyHandlePumpStop(outcome);
    return outcome;
  }
  if (strcmp(cmd, "resume_auto") == 0) {
    safetyHandleResumeAuto(outcome);
    return outcome;
  }
  if (strcmp(cmd, "emergency_stop") == 0) {
    safetyHandleEmergencyStop(outcome);
    return outcome;
  }
  if (strcmp(cmd, "reset_emergency_stop") == 0) {
    safetyHandleResetEstop(outcome);
    return outcome;
  }
  if (strcmp(cmd, "reset_faults") == 0) {
    safetyHandleResetFaults(outcome);
    return outcome;
  }
  if (strcmp(cmd, "set_auto_config") == 0) {
    float threshold = 0.0f;
    float hysteresis = 0.0f;
    long maxRuntime = 0;
    long minOff = 0;
    long watchdog = 0;
    if (!argFloat(args, "soil_threshold_pct", threshold) ||
        !argFloat(args, "hysteresis_pct", hysteresis) ||
        !argLong(args, "max_runtime_s", maxRuntime) ||
        !argLong(args, "min_off_s", minOff) ||
        !argLong(args, "manual_watchdog_s", watchdog)) {
      setOutcomeError(outcome, "invalid_args", "soil_threshold_pct, hysteresis_pct, max_runtime_s, min_off_s, and manual_watchdog_s are required numbers");
      return outcome;
    }
    if (maxRuntime < 0 || minOff < 0 || watchdog < 0) {
      setOutcomeError(outcome, "invalid_args", "Runtime and watchdog values cannot be negative");
      return outcome;
    }
    char error[160];
    if (!validateAutoValues(threshold, hysteresis, (uint32_t)maxRuntime, (uint32_t)minOff, (uint32_t)watchdog, error, sizeof(error))) {
      setOutcomeError(outcome, "invalid_args", error);
      return outcome;
    }
    g_config.soilThresholdPct = threshold;
    g_config.hysteresisPct = hysteresis;
    g_config.maxRuntimeS = (uint32_t)maxRuntime;
    g_config.minOffS = (uint32_t)minOff;
    g_config.manualWatchdogS = (uint32_t)watchdog;
    g_runtime.configVersion++;
    storeSaveConfig();
    protocolEmitEvent("config_changed", nullptr, "auto");
    setOutcomeOk(outcome, "Automatic irrigation settings applied");
    return outcome;
  }
  if (strcmp(cmd, "set_sensor_config") == 0) {
    return executeSetSensorConfig(args);
  }
  if (strcmp(cmd, "set_calibration") == 0) {
    long dry = 0;
    long wet = 0;
    if (!argLong(args, "dry_raw", dry) || !argLong(args, "wet_raw", wet)) {
      setOutcomeError(outcome, "invalid_args", "dry_raw and wet_raw are required integers");
      return outcome;
    }
    if (dry < 0 || dry > SOIL_ADC_MAX || wet < 0 || wet > SOIL_ADC_MAX) {
      setOutcomeError(outcome, "invalid_calibration", "Calibration raw values must be between 0 and 4095");
      return outcome;
    }
    char error[128];
    if (!validateCalibrationValues((int)dry, (int)wet, error, sizeof(error))) {
      setOutcomeError(outcome, "invalid_calibration", error);
      return outcome;
    }
    g_config.soilCalibrated = true;
    g_config.soilDryRaw = (uint16_t)dry;
    g_config.soilWetRaw = (uint16_t)wet;
    g_runtime.configVersion++;
    storeSaveConfig();
    protocolEmitEvent("config_changed", nullptr, "calibration");
    setOutcomeOk(outcome, "Soil calibration applied");
    return outcome;
  }
  if (strcmp(cmd, "clear_calibration") == 0) {
    g_config.soilCalibrated = false;
    g_config.soilDryRaw = 0;
    g_config.soilWetRaw = 0;
    g_runtime.configVersion++;
    storeSaveConfig();
    protocolEmitEvent("config_changed", nullptr, "calibration");
    setOutcomeOk(outcome, "Soil calibration cleared. Automatic irrigation needs calibration.");
    return outcome;
  }
  if (strcmp(cmd, "set_schedules") == 0) {
    return executeSetSchedules(args);
  }

  setOutcomeError(outcome, "unknown_command", "Command is not supported");
  return outcome;
}

void handleLine(uint8_t source, const char* line) {
  JsonDocument doc;
  if (deserializeJson(doc, line) != DeserializationError::Ok) {
    return;
  }
  JsonVariantConst typeVar = doc["type"];
  if (!typeVar.is<const char*>() || strcmp(typeVar.as<const char*>(), "command") != 0) {
    return;
  }
  int protocol = doc["protocol"] | PROTOCOL_VERSION;
  JsonVariantConst idVar = doc["id"];
  JsonVariantConst cmdVar = doc["cmd"];
  if (!idVar.is<const char*>() || !cmdVar.is<const char*>()) {
    return;
  }
  const char* id = idVar.as<const char*>();
  const char* cmd = cmdVar.as<const char*>();
  if (strlen(id) == 0 || strlen(cmd) == 0) {
    return;
  }

  // Any valid command counts as host activity for the manual watchdog.
  g_runtime.lastHostContactMs = millis();
  g_runtime.activeTransport = source;

  if (protocol != PROTOCOL_VERSION) {
    CommandOutcome bad;
    setOutcomeError(bad, "unsupported_protocol", "Protocol version is not supported");
    String ack = buildAck(id, cmd, bad);
    sendToSource(source, ack.c_str());
    return;
  }

  int cached = findDedupe(id);
  if (cached >= 0) {
    sendToSource(source, dedupeCache[cached].ack);
    return;
  }

  JsonDocument emptyArgsDoc;
  emptyArgsDoc.to<JsonObject>();
  JsonObjectConst args;
  bool argsOk = true;
  JsonVariantConst argsVar = doc["args"];
  if (argsVar.isNull()) {
    args = emptyArgsDoc.as<JsonObjectConst>();
  } else if (argsVar.is<JsonObjectConst>()) {
    args = argsVar.as<JsonObjectConst>();
  } else {
    argsOk = false;
  }

  CommandOutcome outcome;
  if (!argsOk) {
    setOutcomeError(outcome, "invalid_args", "args must be a JSON object");
  } else {
    outcome = executeCommand(source, cmd, args);
  }

  if (outcome.ok) {
    safetyUpdate();
  }

  String ack = buildAck(id, cmd, outcome);
  storeDedupe(id, ack);
  sendToSource(source, ack.c_str());

  if (outcome.ok && strcmp(cmd, "ping") != 0) {
    protocolSendTelemetry();
  }
}

void feedByte(uint8_t source, uint8_t byte) {
  if (rxOverflow[source]) {
    if (byte == '\n') {
      rxOverflow[source] = false;
      rxLength[source] = 0;
    }
    return;
  }
  if (byte == '\n') {
    while (rxLength[source] > 0 && rxBuffer[source][rxLength[source] - 1] == '\r') {
      rxLength[source]--;
    }
    rxBuffer[source][rxLength[source]] = '\0';
    if (rxLength[source] > 0) {
      handleLine(source, rxBuffer[source]);
    }
    rxLength[source] = 0;
    return;
  }
  if (rxLength[source] >= MAX_MESSAGE_BYTES) {
    rxLength[source] = 0;
    rxOverflow[source] = true;
    return;
  }
  rxBuffer[source][rxLength[source]++] = (char)byte;
}

}  // namespace

void appQueueIncoming(uint8_t source, const uint8_t* data, size_t len) {
  if (g_inputQueue == nullptr || data == nullptr || len == 0 || source > SOURCE_BLE) {
    return;
  }
  size_t offset = 0;
  while (offset < len) {
    InputChunk chunk;
    chunk.source = source;
    size_t take = len - offset;
    if (take > INPUT_CHUNK_BYTES) take = INPUT_CHUNK_BYTES;
    chunk.len = (uint16_t)take;
    memcpy(chunk.data, data + offset, take);
    if (xQueueSend(g_inputQueue, &chunk, 0) != pdTRUE) {
      // Input buffer full: stop queuing this read. A later newline resynchronizes framing.
      return;
    }
    offset += take;
  }
}

void protocolEmitEvent(const char* eventName, const char* scheduleId, const char* reason) {
  JsonDocument doc;
  doc["type"] = "event";
  doc["protocol"] = PROTOCOL_VERSION;
  doc["event"] = eventName;
  doc["at_ms"] = millis();
  JsonObject detail = doc["detail"].to<JsonObject>();
  if (scheduleId != nullptr && scheduleId[0] != '\0') {
    detail["schedule_id"] = scheduleId;
  }
  if (reason != nullptr && reason[0] != '\0') {
    detail["reason"] = reason;
  }
  String out;
  serializeJson(doc, out);
  sendToBoth(out.c_str());
}

void protocolSendTelemetry() {
  lastTelemetryMs = millis();
  JsonDocument doc;
  buildTelemetry(doc);
  String out;
  serializeJson(doc, out);
  sendToBoth(out.c_str());
}

void protocolLoop() {
  InputChunk chunk;
  // Bound the work per loop so safety checks stay responsive under a burst of BLE chunks.
  int processed = 0;
  while (processed < 24 && xQueueReceive(g_inputQueue, &chunk, 0) == pdTRUE) {
    processed++;
    if (chunk.source > SOURCE_BLE) continue;
    for (uint16_t i = 0; i < chunk.len; i++) {
      feedByte(chunk.source, chunk.data[i]);
    }
  }
  if ((millis() - lastTelemetryMs) >= TELEMETRY_INTERVAL_MS) {
    protocolSendTelemetry();
  }
}
