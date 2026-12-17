#include "safety.h"

#include <stdio.h>
#include <string.h>

#include "ble_comms.h"
#include "protocol.h"
#include "sensors.h"
#include "store.h"

namespace {

void setError(CommandOutcome& outcome, const char* code, const char* message) {
  outcome.ok = false;
  outcome.error = code;
  outcome.message = message;
}

void setOk(CommandOutcome& outcome, const String& message) {
  outcome.ok = true;
  outcome.error = nullptr;
  outcome.message = message;
}

uint8_t relayOffLevel() {
  return g_config.relayActiveLow ? HIGH : LOW;
}

uint8_t relayOnLevel() {
  return g_config.relayActiveLow ? LOW : HIGH;
}

void relayWrite(bool on) {
  digitalWrite((uint8_t)g_config.relayGpio, on ? relayOnLevel() : relayOffLevel());
}

void startPump(const char* source, const char* reason, uint32_t now, uint32_t leaseS) {
  g_runtime.pumpOn = true;
  strlcpy(g_runtime.pumpSource, source, sizeof(g_runtime.pumpSource));
  strlcpy(g_runtime.pumpReason, reason, sizeof(g_runtime.pumpReason));
  g_runtime.pumpStartedMs = now;
  g_runtime.manualLeaseS = (strcmp(source, "manual") == 0) ? leaseS : 0;
  g_runtime.manualLeaseEndMs = (strcmp(source, "manual") == 0) ? (now + leaseS * 1000UL) : 0;
  relayWrite(true);
  protocolEmitEvent("pump_started", nullptr, source);
}

void stopPump(const char* reason, uint32_t now) {
  if (!g_runtime.pumpOn) {
    return;
  }
  OpMode previousMode = g_runtime.mode;
  bool wasAutoSource = (strcmp(g_runtime.pumpSource, "auto") == 0);

  g_runtime.pumpOn = false;
  relayWrite(false);
  strlcpy(g_runtime.pumpReason, reason, sizeof(g_runtime.pumpReason));
  g_runtime.pumpSource[0] = '\0';
  g_runtime.hasLastStop = true;
  g_runtime.lastStopMs = now;
  g_runtime.manualLeaseS = 0;
  g_runtime.manualLeaseEndMs = 0;

  if (strcmp(reason, "runtime_limit") == 0 && previousMode == OpMode::AUTO && wasAutoSource) {
    g_runtime.runtimeLatch = true;
    g_runtime.operatorHold = true;
    storeSaveLatches();
  }
  if (previousMode == OpMode::SCHEDULED) {
    g_runtime.activeSchedule = false;
    g_runtime.activeScheduleId[0] = '\0';
  }
  protocolEmitEvent("pump_stopped", nullptr, reason);
}

bool waterReady(const SensorReadings& r) {
  return r.water.enabled && r.water.ok;
}

bool rainReady(const SensorReadings& r) {
  return r.rain.enabled && r.rain.ok;
}

bool rainClear(const SensorReadings& r) {
  return rainReady(r) && !r.rain.value;
}

void evaluateSchedules(uint32_t now, const SensorReadings& r) {
  if (!g_runtime.timeSynced || g_scheduleCount == 0) {
    return;
  }
  uint64_t elapsedSeconds = (uint64_t)(now - g_runtime.timeSyncBaseMs) / 1000ULL;
  uint64_t localEpoch = (uint64_t)g_runtime.localEpochBase + elapsedSeconds;
  uint32_t dayIndex = (uint32_t)(localEpoch / 86400ULL);
  uint32_t secondsOfDay = (uint32_t)(localEpoch % 86400ULL);
  uint8_t weekday = (uint8_t)(((dayIndex + 3UL) % 7UL) + 1UL);  // 1=Mon ... 7=Sun
  uint8_t hour = (uint8_t)(secondsOfDay / 3600UL);
  uint8_t minute = (uint8_t)((secondsOfDay % 3600UL) / 60UL);

  int firstDue = -1;
  for (uint8_t i = 0; i < g_scheduleCount; i++) {
    const Schedule& s = g_schedules[i];
    if (!s.enabled) continue;
    if ((s.daysMask & (uint8_t)(1U << (weekday - 1))) == 0) continue;
    if (s.hour != hour || s.minute != minute) continue;
    if (g_runtime.triggeredValid[i] && g_runtime.triggeredDay[i] == (int32_t)dayIndex) continue;

    g_runtime.triggeredDay[i] = (int32_t)dayIndex;
    g_runtime.triggeredValid[i] = true;
    if (firstDue < 0) firstDue = i;
  }
  if (firstDue < 0) return;
  if (g_runtime.activeSchedule || g_runtime.pumpOn) return;

  const Schedule& chosen = g_schedules[firstDue];
  if (!waterReady(r) || !rainClear(r)) {
    const char* reason = "sensor_unavailable";
    if (rainReady(r) && r.rain.value) {
      reason = "rain_detected";
    } else if (waterReady(r) && !r.water.value) {
      reason = "low_water";
    }
    protocolEmitEvent("schedule_skipped", chosen.id, reason);
    return;
  }

  uint32_t durationS = chosen.durationS;
  if (durationS > g_config.maxRuntimeS) durationS = g_config.maxRuntimeS;
  if (durationS < 5UL) durationS = 5UL;
  g_runtime.activeSchedule = true;
  strlcpy(g_runtime.activeScheduleId, chosen.id, sizeof(g_runtime.activeScheduleId));
  g_runtime.activeScheduleEndMs = now + durationS * 1000UL;
  startPump("schedule", "schedule", now, 0);
}

void evaluateOff(uint32_t now, const SensorReadings& r) {
  if (g_runtime.mode == OpMode::AUTO) {
    if (g_runtime.estop || g_runtime.runtimeLatch || g_runtime.operatorHold) return;
    if (!waterReady(r) || !r.water.value) return;
    if (!r.soil.enabled || !r.soil.ok) return;
    if (!rainClear(r)) return;
    if (g_runtime.hasLastStop && (now - g_runtime.lastStopMs) < g_config.minOffS * 1000UL) return;
    float startAt = g_config.soilThresholdPct - g_config.hysteresisPct;
    if (r.soil.pct <= startAt) {
      startPump("auto", "soil_dry", now, 0);
    }
    return;
  }
  if (g_runtime.mode == OpMode::SCHEDULED) {
    if (g_runtime.estop || g_runtime.runtimeLatch) return;
    evaluateSchedules(now, r);
  }
}

void evaluateRunning(uint32_t now, const SensorReadings& r) {
  if (g_runtime.estop) {
    stopPump("estop", now);
    return;
  }
  if (!r.water.enabled) {
    stopPump("safety_sensor_disabled", now);
    return;
  }
  if (!r.water.ok) {
    stopPump("invalid_sensor", now);
    return;
  }
  if (!r.water.value) {
    stopPump("low_water", now);
    return;
  }
  if ((now - g_runtime.pumpStartedMs) >= g_config.maxRuntimeS * 1000UL) {
    stopPump("runtime_limit", now);
    return;
  }

  if (g_runtime.mode == OpMode::MANUAL) {
    if (g_runtime.manualLeaseEndMs != 0 &&
        (int32_t)(now - g_runtime.manualLeaseEndMs) >= 0) {
      stopPump("lease_expired", now);
      return;
    }
    if ((now - g_runtime.lastHostContactMs) >= g_config.manualWatchdogS * 1000UL) {
      stopPump("watchdog", now);
      return;
    }
    return;
  }

  if (g_runtime.mode == OpMode::AUTO) {
    if (!r.soil.enabled) {
      stopPump("safety_sensor_disabled", now);
      return;
    }
    if (!r.soil.ok) {
      stopPump("invalid_sensor", now);
      return;
    }
    if (!r.rain.enabled) {
      stopPump("safety_sensor_disabled", now);
      return;
    }
    if (!r.rain.ok) {
      stopPump("invalid_sensor", now);
      return;
    }
    if (r.rain.value) {
      stopPump("rain_detected", now);
      return;
    }
    if (r.soil.pct >= g_config.soilThresholdPct) {
      stopPump("target_reached", now);
      return;
    }
    return;
  }

  if (g_runtime.mode == OpMode::SCHEDULED) {
    if (!g_runtime.activeSchedule) {
      stopPump("schedule_cancelled", now);
      return;
    }
    if ((int32_t)(now - g_runtime.activeScheduleEndMs) >= 0) {
      stopPump("schedule_complete", now);
      return;
    }
    if (!r.rain.enabled) {
      stopPump("safety_sensor_disabled", now);
      return;
    }
    if (!r.rain.ok) {
      stopPump("invalid_sensor", now);
      return;
    }
    if (r.rain.value) {
      stopPump("rain_detected", now);
      return;
    }
  }
}

}  // namespace

void safetyForcePumpOffAtBoot() {
  // Confirmed relay wiring is active LOW: HIGH is the OFF level.
  digitalWrite(DEFAULT_RELAY_GPIO, HIGH);
  pinMode(DEFAULT_RELAY_GPIO, OUTPUT);
  digitalWrite(DEFAULT_RELAY_GPIO, HIGH);
}

void safetyInit() {
  // Drive the configured relay pin to OFF before enabling the output.
  uint8_t off = relayOffLevel();
  digitalWrite((uint8_t)g_config.relayGpio, off);
  pinMode((uint8_t)g_config.relayGpio, OUTPUT);
  digitalWrite((uint8_t)g_config.relayGpio, off);

  g_runtime.mode = OpMode::AUTO;
  g_runtime.pumpOn = false;
  strlcpy(g_runtime.pumpReason, "boot", sizeof(g_runtime.pumpReason));
  g_runtime.pumpSource[0] = '\0';
  g_runtime.pumpStartedMs = 0;
  g_runtime.hasLastStop = false;
  g_runtime.lastStopMs = 0;
  g_runtime.manualLeaseS = 0;
  g_runtime.manualLeaseEndMs = 0;
  g_runtime.lastHostContactMs = millis();
  g_runtime.activeTransport = 255;

  // g_runtime.estop and g_runtime.runtimeLatch were loaded from NVS by storeBegin().
  g_runtime.operatorHold = g_runtime.runtimeLatch || g_runtime.estop;

  g_runtime.activeSchedule = false;
  g_runtime.activeScheduleId[0] = '\0';
  g_runtime.activeScheduleEndMs = 0;

  g_runtime.timeSynced = false;
  g_runtime.localEpochBase = 0;
  g_runtime.timeSyncBaseMs = 0;
  g_runtime.tzOffsetMin = 0;

  g_runtime.seq = 0;
  g_runtime.configVersion = 1;
  for (uint8_t i = 0; i < MAX_SCHEDULES; i++) {
    g_runtime.triggeredValid[i] = false;
    g_runtime.triggeredDay[i] = 0;
  }
}

void safetyUpdate() {
  uint32_t now = millis();
  bool bleLost = bleConsumeDisconnectFlag();
  const SensorReadings& r = sensorsGetReadings();

  if (bleLost && g_runtime.pumpOn && g_runtime.mode == OpMode::MANUAL &&
      g_runtime.activeTransport == SOURCE_BLE) {
    stopPump("link_lost", now);
  }

  if (g_runtime.pumpOn) {
    evaluateRunning(now, r);
    return;
  }
  evaluateOff(now, r);
}

void safetyOnConfigChanging() {
  uint32_t now = millis();
  if (g_runtime.pumpOn) {
    stopPump("config_changed", now);
  }
  // Make sure the old relay pin is inactive before the configuration changes.
  digitalWrite((uint8_t)g_config.relayGpio, relayOffLevel());
}

void safetyAfterConfigApplied() {
  uint8_t off = relayOffLevel();
  digitalWrite((uint8_t)g_config.relayGpio, off);
  pinMode((uint8_t)g_config.relayGpio, OUTPUT);
  digitalWrite((uint8_t)g_config.relayGpio, off);
  g_runtime.pumpOn = false;
  g_runtime.manualLeaseS = 0;
  g_runtime.manualLeaseEndMs = 0;
  g_runtime.activeSchedule = false;
  g_runtime.activeScheduleId[0] = '\0';
  g_runtime.lastHostContactMs = millis();
}

void safetyOnSchedulesChanged() {
  for (uint8_t i = 0; i < MAX_SCHEDULES; i++) {
    g_runtime.triggeredValid[i] = false;
    g_runtime.triggeredDay[i] = 0;
  }
  if (!g_runtime.activeSchedule) {
    return;
  }
  bool stillActive = false;
  for (uint8_t i = 0; i < g_scheduleCount; i++) {
    if (g_schedules[i].enabled && strcmp(g_schedules[i].id, g_runtime.activeScheduleId) == 0) {
      stillActive = true;
      break;
    }
  }
  if (!stillActive) {
    bool wasScheduledPump = g_runtime.mode == OpMode::SCHEDULED && g_runtime.pumpOn;
    g_runtime.activeSchedule = false;
    g_runtime.activeScheduleId[0] = '\0';
    if (wasScheduledPump) {
      stopPump("schedule_cancelled", millis());
    }
  }
}

void safetyHandleMode(OpMode newMode, CommandOutcome& outcome) {
  uint32_t now = millis();
  if (newMode != g_runtime.mode) {
    if (g_runtime.pumpOn) {
      stopPump("mode_changed", now);
    }
    g_runtime.mode = newMode;
    g_runtime.operatorHold = false;
    g_runtime.activeSchedule = false;
    g_runtime.activeScheduleId[0] = '\0';
    g_runtime.manualLeaseS = 0;
    g_runtime.manualLeaseEndMs = 0;
    protocolEmitEvent("mode_changed", nullptr, modeName(newMode));
  }
  String message = String("Mode set to ") + modeName(newMode);
  setOk(outcome, message);
}

void safetyHandleManualStart(uint32_t leaseS, CommandOutcome& outcome) {
  if (g_runtime.mode != OpMode::MANUAL) {
    setError(outcome, "not_in_manual", "Switch to manual mode before starting the pump");
    return;
  }
  if (g_runtime.estop) {
    setError(outcome, "estop_active", "Emergency stop is active. Reset it before starting the pump");
    return;
  }
  if (g_runtime.runtimeLatch) {
    setError(outcome, "runtime_limit_latched", "The runtime fault is latched. Reset faults first");
    return;
  }
  const SensorReadings& r = sensorsGetReadings();
  if (!r.water.enabled || !r.water.ok) {
    setError(outcome, "invalid_water_sensor", "The low-water sensor is disabled or invalid; pump start is blocked");
    return;
  }
  if (!r.water.value) {
    setError(outcome, "low_water", "Water level is low; pump start is blocked");
    return;
  }
  if (leaseS < 1UL) leaseS = 1UL;
  if (leaseS > g_config.maxRuntimeS) leaseS = g_config.maxRuntimeS;
  uint32_t now = millis();
  if (g_runtime.pumpOn) {
    g_runtime.manualLeaseS = leaseS;
    g_runtime.manualLeaseEndMs = now + leaseS * 1000UL;
    char buffer[80];
    snprintf(buffer, sizeof(buffer), "Manual pump lease extended to %lu s", (unsigned long)leaseS);
    setOk(outcome, String(buffer));
    return;
  }
  startPump("manual", "manual_start", now, leaseS);
  char buffer[80];
  snprintf(buffer, sizeof(buffer), "Pump started for %lu s", (unsigned long)leaseS);
  setOk(outcome, String(buffer));
}

void safetyHandlePumpStop(CommandOutcome& outcome) {
  uint32_t now = millis();
  if (g_runtime.mode == OpMode::AUTO) {
    g_runtime.operatorHold = true;
    if (g_runtime.pumpOn) {
      stopPump("operator_stop", now);
    }
    setOk(outcome, "Automatic irrigation paused. Use resume_auto to continue.");
    return;
  }
  if (g_runtime.mode == OpMode::SCHEDULED) {
    bool wasPumping = g_runtime.pumpOn;
    g_runtime.activeSchedule = false;
    g_runtime.activeScheduleId[0] = '\0';
    if (wasPumping) {
      stopPump("schedule_stopped", now);
      setOk(outcome, "Current schedule run stopped");
    } else {
      setOk(outcome, "Pump is already off");
    }
    return;
  }
  if (g_runtime.pumpOn) {
    stopPump("manual_stop", now);
    setOk(outcome, "Pump stopped");
  } else {
    setOk(outcome, "Pump is already off");
  }
}

void safetyHandleResumeAuto(CommandOutcome& outcome) {
  if (g_runtime.mode != OpMode::AUTO) {
    setError(outcome, "not_in_auto", "Automatic control can be resumed only in automatic mode");
    return;
  }
  if (g_runtime.estop) {
    setError(outcome, "estop_active", "Reset emergency stop before resuming automatic mode");
    return;
  }
  if (g_runtime.runtimeLatch) {
    setError(outcome, "runtime_limit_latched", "Reset the runtime fault before resuming automatic mode");
    return;
  }
  g_runtime.operatorHold = false;
  setOk(outcome, "Automatic control resumed");
}

void safetyHandleEmergencyStop(CommandOutcome& outcome) {
  uint32_t now = millis();
  bool wasActive = g_runtime.estop;
  g_runtime.estop = true;
  if (g_runtime.mode == OpMode::AUTO) {
    g_runtime.operatorHold = true;
  }
  g_runtime.activeSchedule = false;
  g_runtime.activeScheduleId[0] = '\0';
  if (g_runtime.pumpOn) {
    stopPump("estop", now);
  }
  if (!wasActive) {
    storeSaveLatches();
    protocolEmitEvent("estop", nullptr, nullptr);
  }
  setOk(outcome, "Emergency stop active. The pump is OFF.");
}

void safetyHandleResetEstop(CommandOutcome& outcome) {
  if (g_runtime.pumpOn) {
    setError(outcome, "pump_running", "The pump must be OFF before emergency stop is reset");
    return;
  }
  bool wasActive = g_runtime.estop;
  g_runtime.estop = false;
  if (wasActive) {
    storeSaveLatches();
    protocolEmitEvent("estop_reset", nullptr, nullptr);
    setOk(outcome, "Emergency stop cleared. The pump remains OFF.");
  } else {
    setOk(outcome, "Emergency stop was not active");
  }
}

void safetyHandleResetFaults(CommandOutcome& outcome) {
  if (g_runtime.pumpOn) {
    setError(outcome, "pump_running", "Stop the pump before resetting faults");
    return;
  }
  bool hadFault = g_runtime.runtimeLatch;
  g_runtime.runtimeLatch = false;
  if (hadFault) {
    storeSaveLatches();
    protocolEmitEvent("faults_reset", nullptr, nullptr);
    setOk(outcome, "Runtime fault reset. Use resume_auto or start the pump explicitly.");
  } else {
    setOk(outcome, "No runtime fault was latched");
  }
}
