#pragma once

#include "types.h"

// Initializes the sensor subsystem and takes initial readings.
void sensorsInit();

// Applies the current g_config pin/enable settings to hardware.
void sensorsApplyConfig();

// Non-blocking periodic sampling. Call from the main loop.
void sensorsLoop();

// Latest sensor snapshot.
const SensorReadings& sensorsGetReadings();
