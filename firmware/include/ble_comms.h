#pragma once

#include <stddef.h>
#include <stdint.h>

void bleInit();
void bleLoop();

// Queues one complete newline-delimited JSON line for BLE notification chunks.
// Returns false if BLE is not connected or the TX buffer is full.
bool bleEnqueueLine(const char* line);

bool bleIsConnected();

// True once after an unexpected BLE disconnect; cleared when read.
bool bleConsumeDisconnectFlag();
