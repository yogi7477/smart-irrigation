#pragma once

#include <stddef.h>
#include <stdint.h>

#include "types.h"

// Queue raw bytes from USB Serial or BLE for line framing and command parsing.
void appQueueIncoming(uint8_t source, const uint8_t* data, size_t len);

// Drains incoming chunks, handles commands, and emits periodic telemetry.
void protocolLoop();

// Sends one complete telemetry snapshot to Serial and BLE.
void protocolSendTelemetry();

// Emits a protocol event to Serial and BLE. Optional fields may be nullptr.
void protocolEmitEvent(const char* eventName, const char* scheduleId, const char* reason);
