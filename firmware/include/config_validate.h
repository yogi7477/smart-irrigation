#pragma once

#include <stddef.h>
#include <stdint.h>

#include "types.h"

bool configGpioIsSafeOutput(int gpio);
bool configGpioIsSafeInput(int gpio);
bool configGpioIsAdc1(int gpio);

bool validateAutoValues(float thresholdPct, float hysteresisPct, uint32_t maxRuntimeS,
                        uint32_t minOffS, uint32_t watchdogS, char* error, size_t errorLen);

bool validateCalibrationValues(int dryRaw, int wetRaw, char* error, size_t errorLen);

// Validates thresholds, pins, pin conflicts, and calibration ranges.
bool validateDeviceConfig(const DeviceConfig& config, char* error, size_t errorLen);
