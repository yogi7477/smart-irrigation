#include "store.h"

#include <ArduinoJson.h>
#include <Preferences.h>

#include "config_validate.h"

namespace {

Preferences prefs;
bool prefsReady = false;

void loadConfig() {
  g_config = defaultConfig();
  if (!prefsReady) return;

  String json = prefs.getString("config", "");
  if (json.length() == 0) return;

  JsonDocument doc;
  if (deserializeJson(doc, json) != DeserializationError::Ok) return;

  DeviceConfig candidate = defaultConfig();
  JsonObjectConst autoObj = doc["auto"].as<JsonObjectConst>();
  if (!autoObj.isNull()) {
    candidate.soilThresholdPct = autoObj["soil_threshold_pct"] | candidate.soilThresholdPct;
    candidate.hysteresisPct = autoObj["hysteresis_pct"] | candidate.hysteresisPct;
    candidate.maxRuntimeS = (uint32_t)(autoObj["max_runtime_s"] | (int)candidate.maxRuntimeS);
    candidate.minOffS = (uint32_t)(autoObj["min_off_s"] | (int)candidate.minOffS);
    candidate.manualWatchdogS = (uint32_t)(autoObj["manual_watchdog_s"] | (int)candidate.manualWatchdogS);
  }

  JsonObjectConst sensorsObj = doc["sensors"].as<JsonObjectConst>();
  if (!sensorsObj.isNull()) {
    candidate.soilEnabled = sensorsObj["soil"]["enabled"] | candidate.soilEnabled;
    candidate.soilGpio = (int8_t)(sensorsObj["soil"]["gpio"] | (int)candidate.soilGpio);
    candidate.dhtEnabled = sensorsObj["dht22"]["enabled"] | candidate.dhtEnabled;
    candidate.dhtGpio = (int8_t)(sensorsObj["dht22"]["gpio"] | (int)candidate.dhtGpio);
    candidate.floatEnabled = sensorsObj["float"]["enabled"] | candidate.floatEnabled;
    candidate.floatGpio = (int8_t)(sensorsObj["float"]["gpio"] | (int)candidate.floatGpio);
    candidate.rainEnabled = sensorsObj["rain"]["enabled"] | candidate.rainEnabled;
    candidate.rainGpio = (int8_t)(sensorsObj["rain"]["gpio"] | (int)candidate.rainGpio);
    candidate.flowEnabled = sensorsObj["flow"]["enabled"] | candidate.flowEnabled;
    candidate.flowGpio = (int8_t)(sensorsObj["flow"]["gpio"] | (int)candidate.flowGpio);
    candidate.pulsesPerLitre = (uint32_t)(sensorsObj["flow"]["pulses_per_litre"] | (int)candidate.pulsesPerLitre);
  }

  JsonObjectConst relayObj = doc["relay"].as<JsonObjectConst>();
  if (!relayObj.isNull()) {
    candidate.relayGpio = (int8_t)(relayObj["gpio"] | (int)candidate.relayGpio);
    candidate.relayActiveLow = relayObj["active_low"] | candidate.relayActiveLow;
  }

  JsonObjectConst calObj = doc["calibration"].as<JsonObjectConst>();
  if (!calObj.isNull()) {
    candidate.soilCalibrated = calObj["soil_calibrated"] | false;
    if (candidate.soilCalibrated) {
      candidate.soilDryRaw = (uint16_t)(calObj["dry_raw"] | 0);
      candidate.soilWetRaw = (uint16_t)(calObj["wet_raw"] | 0);
    } else {
      candidate.soilDryRaw = 0;
      candidate.soilWetRaw = 0;
    }
  }

  char error[160];
  if (validateDeviceConfig(candidate, error, sizeof(error))) {
    g_config = candidate;
  }
  // Invalid stored data is ignored; safe defaults remain in place (pump blocked).
}

void loadSchedules() {
  g_scheduleCount = 0;
  if (!prefsReady) return;
  String json = prefs.getString("schedules", "");
  if (json.length() == 0) return;

  JsonDocument doc;
  if (deserializeJson(doc, json) != DeserializationError::Ok) return;
  JsonArrayConst items = doc["schedules"].as<JsonArrayConst>();
  if (items.isNull()) return;

  Schedule loaded[MAX_SCHEDULES];
  uint8_t count = 0;

  for (JsonObjectConst item : items) {
    if (count >= MAX_SCHEDULES) break;
    const char* id = item["id"] | "";
    const char* name = item["name"] | "";
    const char* start = item["start_time"] | "";
    bool enabled = item["enabled"] | true;
    uint32_t duration = (uint32_t)(item["duration_s"] | 0);
    size_t idLen = strlen(id);
    size_t nameLen = strlen(name);
    if (idLen == 0 || idLen >= sizeof(loaded[0].id)) continue;
    if (nameLen == 0 || nameLen >= sizeof(loaded[0].name)) continue;
    if (strlen(start) != 5 || start[2] != ':') continue;
    if (start[0] < '0' || start[0] > '2' || start[1] < '0' || start[1] > '9' ||
        start[3] < '0' || start[3] > '5' || start[4] < '0' || start[4] > '9') {
      continue;
    }
    uint8_t hour = (uint8_t)((start[0] - '0') * 10 + (start[1] - '0'));
    uint8_t minute = (uint8_t)((start[3] - '0') * 10 + (start[4] - '0'));
    if (hour > 23 || minute > 59) continue;
    if (duration < 5UL || duration > 3600UL) continue;

    JsonArrayConst days = item["days"].as<JsonArrayConst>();
    if (days.isNull() || days.size() == 0 || days.size() > 7) continue;
    uint8_t mask = 0;
    bool daysOk = true;
    for (JsonVariantConst d : days) {
      int day = d.as<int>();
      if (day < 1 || day > 7) {
        daysOk = false;
        break;
      }
      mask |= (uint8_t)(1U << (day - 1));
    }
    if (!daysOk || mask == 0) continue;

    bool duplicate = false;
    for (uint8_t i = 0; i < count; i++) {
      if (strcmp(loaded[i].id, id) == 0) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) continue;

    Schedule& s = loaded[count];
    memset(&s, 0, sizeof(s));
    strlcpy(s.id, id, sizeof(s.id));
    strlcpy(s.name, name, sizeof(s.name));
    s.enabled = enabled;
    s.hour = hour;
    s.minute = minute;
    s.daysMask = mask;
    s.durationS = duration;
    count++;
  }

  memcpy(g_schedules, loaded, sizeof(Schedule) * count);
  g_scheduleCount = count;
}

void loadLatches() {
  g_runtime.estop = prefsReady ? prefs.getBool("estop", false) : false;
  g_runtime.runtimeLatch = prefsReady ? prefs.getBool("runtime_latch", false) : false;
  g_runtime.operatorHold = g_runtime.runtimeLatch;
}

}  // namespace

void storeBegin() {
  g_config = defaultConfig();
  g_scheduleCount = 0;
  prefsReady = prefs.begin("irrigation", false);
  if (prefsReady) {
    loadConfig();
    loadSchedules();
    loadLatches();
  }
}

void storeSaveConfig() {
  if (!prefsReady) return;
  JsonDocument doc;
  JsonObject autoObj = doc["auto"].to<JsonObject>();
  autoObj["soil_threshold_pct"] = g_config.soilThresholdPct;
  autoObj["hysteresis_pct"] = g_config.hysteresisPct;
  autoObj["max_runtime_s"] = g_config.maxRuntimeS;
  autoObj["min_off_s"] = g_config.minOffS;
  autoObj["manual_watchdog_s"] = g_config.manualWatchdogS;

  JsonObject sensors = doc["sensors"].to<JsonObject>();
  sensors["soil"]["enabled"] = g_config.soilEnabled;
  sensors["soil"]["gpio"] = g_config.soilGpio;
  sensors["dht22"]["enabled"] = g_config.dhtEnabled;
  sensors["dht22"]["gpio"] = g_config.dhtGpio;
  sensors["float"]["enabled"] = g_config.floatEnabled;
  sensors["float"]["gpio"] = g_config.floatGpio;
  sensors["rain"]["enabled"] = g_config.rainEnabled;
  sensors["rain"]["gpio"] = g_config.rainGpio;
  sensors["flow"]["enabled"] = g_config.flowEnabled;
  if (g_config.flowGpio >= 0) {
    sensors["flow"]["gpio"] = g_config.flowGpio;
  } else {
    sensors["flow"]["gpio"] = nullptr;
  }
  sensors["flow"]["pulses_per_litre"] = g_config.pulsesPerLitre;

  doc["relay"]["gpio"] = g_config.relayGpio;
  doc["relay"]["active_low"] = g_config.relayActiveLow;

  doc["calibration"]["soil_calibrated"] = g_config.soilCalibrated;
  if (g_config.soilCalibrated) {
    doc["calibration"]["dry_raw"] = g_config.soilDryRaw;
    doc["calibration"]["wet_raw"] = g_config.soilWetRaw;
  } else {
    doc["calibration"]["dry_raw"] = nullptr;
    doc["calibration"]["wet_raw"] = nullptr;
  }

  String out;
  serializeJson(doc, out);
  prefs.putString("config", out);
}

void storeSaveSchedules() {
  if (!prefsReady) return;
  JsonDocument doc;
  JsonArray items = doc["schedules"].to<JsonArray>();
  for (uint8_t i = 0; i < g_scheduleCount && i < MAX_SCHEDULES; i++) {
    const Schedule& s = g_schedules[i];
    JsonObject item = items.add<JsonObject>();
    item["id"] = s.id;
    item["name"] = s.name;
    item["enabled"] = s.enabled;
    char timeText[6];
    snprintf(timeText, sizeof(timeText), "%02u:%02u", s.hour, s.minute);
    item["start_time"] = timeText;
    JsonArray days = item["days"].to<JsonArray>();
    for (uint8_t day = 1; day <= 7; day++) {
      if (s.daysMask & (uint8_t)(1U << (day - 1))) {
        days.add(day);
      }
    }
    item["duration_s"] = s.durationS;
  }
  String out;
  serializeJson(doc, out);
  prefs.putString("schedules", out);
}

void storeSaveLatches() {
  if (!prefsReady) return;
  prefs.putBool("estop", g_runtime.estop);
  prefs.putBool("runtime_latch", g_runtime.runtimeLatch);
}
