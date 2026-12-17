#pragma once

#include "types.h"

// Drives the default relay pin to its OFF level before anything else at boot.
void safetyForcePumpOffAtBoot();

// Loads runtime defaults and the configured relay OFF level. Latches come from NVS.
void safetyInit();

// Evaluates the local safety state machine. Call continuously from loop().
void safetyUpdate();

// Called before applying a new sensor/relay configuration. Stops the pump if needed.
void safetyOnConfigChanging();

// Called after a new sensor/relay configuration is copied into g_config.
void safetyAfterConfigApplied();

// Called after schedules are replaced; stops an invalidated active run.
void safetyOnSchedulesChanged();

// Command handlers. These never send acknowledgements; protocol.cpp does that.
void safetyHandleMode(OpMode newMode, CommandOutcome& outcome);
void safetyHandleManualStart(uint32_t leaseS, CommandOutcome& outcome);
void safetyHandlePumpStop(CommandOutcome& outcome);
void safetyHandleResumeAuto(CommandOutcome& outcome);
void safetyHandleEmergencyStop(CommandOutcome& outcome);
void safetyHandleResetEstop(CommandOutcome& outcome);
void safetyHandleResetFaults(CommandOutcome& outcome);
