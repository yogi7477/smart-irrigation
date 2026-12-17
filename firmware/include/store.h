#pragma once

#include "types.h"

// Loads persisted configuration, schedules, and safety latches from NVS.
void storeBegin();

void storeSaveConfig();
void storeSaveSchedules();
void storeSaveLatches();
