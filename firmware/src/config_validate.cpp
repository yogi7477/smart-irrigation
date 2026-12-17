#include "config_validate.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

namespace {

bool isOneOf(int value, const int* allowed, size_t count) {
  for (size_t i = 0; i < count; i++) {
    if (allowed[i] == value) return true;
  }
  return false;
}

// Safe output-capable pins on the classic ESP32 (boot-strapping, UART0, and flash pins excluded).
const int SAFE_OUTPUT_PINS[] = {4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33};
// Additional input-only pins that are safe for digital inputs without pull-ups.
const int EXTRA_SAFE_INPUT_PINS[] = {34, 35};
const int ADC1_PINS[] = {32, 33, 34, 35, 36, 39};

void setError(char* error, size_t errorLen, const char* message) {
  if (error != nullptr && errorLen > 0) {
    strlcpy(error, message, errorLen);
  }
}

bool claimPin(int gpio, const char* owner, int* usedGpio, const char* usedOwner[], int& usedCount,
              int maxUsed, char* error, size_t errorLen) {
  for (int i = 0; i < usedCount; i++) {
    if (usedGpio[i] == gpio) {
      char buffer[128];
      snprintf(buffer, sizeof(buffer), "GPIO%d is assigned to both %s and %s", gpio, usedOwner[i], owner);
      setError(error, errorLen, buffer);
      return false;
    }
  }
  if (usedCount >= maxUsed) {
    setError(error, errorLen, "Too many pin assignments");
    return false;
  }
  usedGpio[usedCount] = gpio;
  usedOwner[usedCount] = owner;
  usedCount++;
  return true;
}

}  // namespace

bool configGpioIsSafeOutput(int gpio) {
  return isOneOf(gpio, SAFE_OUTPUT_PINS, sizeof(SAFE_OUTPUT_PINS) / sizeof(SAFE_OUTPUT_PINS[0]));
}

bool configGpioIsSafeInput(int gpio) {
  return configGpioIsSafeOutput(gpio) ||
         isOneOf(gpio, EXTRA_SAFE_INPUT_PINS, sizeof(EXTRA_SAFE_INPUT_PINS) / sizeof(EXTRA_SAFE_INPUT_PINS[0]));
}

bool configGpioIsAdc1(int gpio) {
  return isOneOf(gpio, ADC1_PINS, sizeof(ADC1_PINS) / sizeof(ADC1_PINS[0]));
}

bool validateAutoValues(float thresholdPct, float hysteresisPct, uint32_t maxRuntimeS,
                        uint32_t minOffS, uint32_t watchdogS, char* error, size_t errorLen) {
  if (!isfinite(thresholdPct) || thresholdPct < 5.0f || thresholdPct > 95.0f) {
    setError(error, errorLen, "soil_threshold_pct must be between 5 and 95");
    return false;
  }
  if (!isfinite(hysteresisPct) || hysteresisPct < 1.0f || hysteresisPct > 30.0f) {
    setError(error, errorLen, "hysteresis_pct must be between 1 and 30");
    return false;
  }
  if (thresholdPct - hysteresisPct < 5.0f) {
    setError(error, errorLen, "threshold minus hysteresis must be at least 5%");
    return false;
  }
  if (maxRuntimeS < 5UL || maxRuntimeS > 3600UL) {
    setError(error, errorLen, "max_runtime_s must be between 5 and 3600");
    return false;
  }
  if (minOffS > 3600UL) {
    setError(error, errorLen, "min_off_s must be between 0 and 3600");
    return false;
  }
  if (watchdogS < 3UL || watchdogS > 60UL) {
    setError(error, errorLen, "manual_watchdog_s must be between 3 and 60");
    return false;
  }
  return true;
}

bool validateCalibrationValues(int dryRaw, int wetRaw, char* error, size_t errorLen) {
  if (dryRaw < 0 || dryRaw > SOIL_ADC_MAX || wetRaw < 0 || wetRaw > SOIL_ADC_MAX) {
    setError(error, errorLen, "Calibration raw values must be between 0 and 4095");
    return false;
  }
  int span = dryRaw - wetRaw;
  if (span < 0) span = -span;
  if (span < SOIL_CALIBRATION_MIN_SPAN) {
    char buffer[96];
    snprintf(buffer, sizeof(buffer), "Dry and wet references must differ by at least %d ADC counts",
             SOIL_CALIBRATION_MIN_SPAN);
    setError(error, errorLen, buffer);
    return false;
  }
  return true;
}

bool validateDeviceConfig(const DeviceConfig& config, char* error, size_t errorLen) {
  if (!validateAutoValues(config.soilThresholdPct, config.hysteresisPct, config.maxRuntimeS,
                          config.minOffS, config.manualWatchdogS, error, errorLen)) {
    return false;
  }

  if (config.soilCalibrated) {
    if (!validateCalibrationValues((int)config.soilDryRaw, (int)config.soilWetRaw, error, errorLen)) {
      return false;
    }
  }

  if (!configGpioIsSafeOutput(config.relayGpio)) {
    setError(error, errorLen, "Relay needs a safe output-capable GPIO");
    return false;
  }

  int usedGpio[8];
  const char* usedOwner[8];
  int usedCount = 0;
  if (!claimPin(config.relayGpio, "relay", usedGpio, usedOwner, usedCount, 8, error, errorLen)) {
    return false;
  }

  if (config.soilEnabled) {
    if (!configGpioIsAdc1(config.soilGpio)) {
      setError(error, errorLen, "Soil moisture needs an ADC1 GPIO (32, 33, 34, 35, 36, or 39)");
      return false;
    }
    if (!claimPin(config.soilGpio, "soil", usedGpio, usedOwner, usedCount, 8, error, errorLen)) return false;
  }
  if (config.dhtEnabled) {
    if (!configGpioIsSafeOutput(config.dhtGpio)) {
      setError(error, errorLen, "DHT22 needs a safe output-capable GPIO");
      return false;
    }
    if (!claimPin(config.dhtGpio, "dht22", usedGpio, usedOwner, usedCount, 8, error, errorLen)) return false;
  }
  if (config.floatEnabled) {
    if (!configGpioIsSafeInput(config.floatGpio)) {
      setError(error, errorLen, "Float switch needs a safe input GPIO with pull-up support");
      return false;
    }
    if (!claimPin(config.floatGpio, "float", usedGpio, usedOwner, usedCount, 8, error, errorLen)) return false;
  }
  if (config.rainEnabled) {
    if (!configGpioIsSafeInput(config.rainGpio)) {
      setError(error, errorLen, "Rain sensor needs a safe input GPIO with pull-up support");
      return false;
    }
    if (!claimPin(config.rainGpio, "rain", usedGpio, usedOwner, usedCount, 8, error, errorLen)) return false;
  }
  if (config.flowEnabled) {
    if (!configGpioIsSafeOutput(config.flowGpio)) {
      setError(error, errorLen, "Flow sensor needs an interrupt-capable, safe output GPIO");
      return false;
    }
    if (config.pulsesPerLitre == 0UL || config.pulsesPerLitre > FLOW_MAX_PULSES_PER_LITRE) {
      setError(error, errorLen, "Flow sensor needs a confirmed pulses-per-litre value (1..1000000) before it is enabled");
      return false;
    }
    if (!claimPin(config.flowGpio, "flow", usedGpio, usedOwner, usedCount, 8, error, errorLen)) return false;
  }
  return true;
}
