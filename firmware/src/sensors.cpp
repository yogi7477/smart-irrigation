#include "sensors.h"

#include <DHT.h>

#include "config_validate.h"

namespace {

DHT* dhtSensor = nullptr;
bool dhtSensorReady = false;

// ---------------- Soil moisture ----------------
uint32_t lastSoilMs = 0;
bool soilFirst = true;

// ---------------- DHT22 ----------------
uint32_t lastDhtMs = 0;
bool dhtFirst = true;

// ---------------- Digital sensors with debounce ----------------
int floatStable = HIGH;
int floatCandidate = HIGH;
uint8_t floatCount = 0;

int rainStable = HIGH;
int rainCandidate = HIGH;
uint8_t rainCount = 0;

uint32_t lastDigitalMs = 0;
bool digitalFirst = true;

// ---------------- Optional flow sensor ----------------
portMUX_TYPE flowMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t flowPulses = 0;
int8_t flowIsrPin = -1;

uint32_t lastFlowMs = 0;
uint32_t lastFlowPulses = 0;
float flowTotalLitres = 0.0f;
float flowLastLpm = 0.0f;
bool flowInitialized = false;

void IRAM_ATTR flowPulseIsr() {
  portENTER_CRITICAL_ISR(&flowMux);
  flowPulses++;
  portEXIT_CRITICAL_ISR(&flowMux);
}

uint32_t readFlowPulseCount() {
  portENTER_CRITICAL(&flowMux);
  uint32_t value = flowPulses;
  portEXIT_CRITICAL(&flowMux);
  return value;
}

int medianOfFive(int values[5]) {
  for (int i = 1; i < 5; i++) {
    int key = values[i];
    int j = i - 1;
    while (j >= 0 && values[j] > key) {
      values[j + 1] = values[j];
      j--;
    }
    values[j + 1] = key;
  }
  return values[2];
}

void setEnabledFlagsOnly() {
  g_readings.soil.enabled = g_config.soilEnabled;
  g_readings.soil.gpio = g_config.soilGpio;
  g_readings.temperature.enabled = g_config.dhtEnabled;
  g_readings.temperature.gpio = g_config.dhtGpio;
  g_readings.humidity.enabled = g_config.dhtEnabled;
  g_readings.humidity.gpio = g_config.dhtGpio;
  g_readings.rain.enabled = g_config.rainEnabled;
  g_readings.rain.gpio = g_config.rainGpio;
  g_readings.water.enabled = g_config.floatEnabled;
  g_readings.water.gpio = g_config.floatGpio;
  g_readings.flow.enabled = g_config.flowEnabled;
  g_readings.flow.gpio = g_config.flowGpio;
}

void sampleSoil(uint32_t now) {
  SoilReading& r = g_readings.soil;
  r.enabled = g_config.soilEnabled;
  r.gpio = g_config.soilGpio;
  if (!g_config.soilEnabled) {
    r.ok = false;
    r.raw = 0;
    r.pct = NAN;
    r.error = "disabled";
    return;
  }
  if (!soilFirst && (now - lastSoilMs) < SOIL_SAMPLE_INTERVAL_MS) return;
  soilFirst = false;
  lastSoilMs = now;

  int samples[5];
  for (int i = 0; i < 5; i++) {
    samples[i] = analogRead((uint8_t)g_config.soilGpio);
  }
  int raw = medianOfFive(samples);
  r.raw = raw;
  r.pct = NAN;

  if (raw <= 0 || raw >= SOIL_ADC_MAX) {
    // A rail value usually means the sensor is disconnected or shorted.
    r.ok = false;
    r.error = "out_of_range";
    return;
  }
  if (!g_config.soilCalibrated || g_config.soilDryRaw == g_config.soilWetRaw) {
    r.ok = false;
    r.error = "uncalibrated";
    return;
  }
  float pct = (float(g_config.soilDryRaw) - float(raw)) /
              (float(g_config.soilDryRaw) - float(g_config.soilWetRaw)) * 100.0f;
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  r.pct = pct;
  r.ok = true;
  r.error = nullptr;
}

void sampleDht(uint32_t now) {
  NumericReading& t = g_readings.temperature;
  NumericReading& h = g_readings.humidity;
  t.enabled = g_config.dhtEnabled;
  t.gpio = g_config.dhtGpio;
  h.enabled = g_config.dhtEnabled;
  h.gpio = g_config.dhtGpio;

  if (!g_config.dhtEnabled) {
    t.ok = false;
    h.ok = false;
    t.value = NAN;
    h.value = NAN;
    t.error = "disabled";
    h.error = "disabled";
    return;
  }
  if (!dhtSensorReady || dhtSensor == nullptr) {
    t.ok = false;
    h.ok = false;
    t.value = NAN;
    h.value = NAN;
    t.error = "dht_read_failed";
    h.error = "dht_read_failed";
    return;
  }
  if (!dhtFirst && (now - lastDhtMs) < DHT_READ_INTERVAL_MS) return;
  dhtFirst = false;
  lastDhtMs = now;

  float temperatureC = dhtSensor->readTemperature(false, true);
  float humidity = dhtSensor->readHumidity(false);
  bool valid = !isnan(temperatureC) && !isnan(humidity) &&
               temperatureC >= -40.0f && temperatureC <= 80.0f &&
               humidity >= 0.0f && humidity <= 100.0f;
  if (!valid) {
    t.ok = false;
    h.ok = false;
    t.value = NAN;
    h.value = NAN;
    t.error = "dht_read_failed";
    h.error = "dht_read_failed";
    return;
  }
  t.value = temperatureC;
  h.value = humidity;
  t.ok = true;
  h.ok = true;
  t.error = nullptr;
  h.error = nullptr;
}

void sampleDigital(uint32_t now) {
  if (!digitalFirst && (now - lastDigitalMs) < DIGITAL_SAMPLE_INTERVAL_MS) return;
  digitalFirst = false;
  lastDigitalMs = now;

  // Float switch: closed to GND with internal pull-up => LOW = water available.
  BoolReading& w = g_readings.water;
  w.enabled = g_config.floatEnabled;
  w.gpio = g_config.floatGpio;
  if (!g_config.floatEnabled) {
    w.ok = false;
    w.value = false;
    w.error = "disabled";
  } else {
    int raw = digitalRead((uint8_t)g_config.floatGpio);
    if (raw == floatStable) {
      floatCandidate = raw;
      floatCount = DIGITAL_DEBOUNCE_SAMPLES;
    } else if (raw == floatCandidate) {
      if (floatCount < 255) floatCount++;
    } else {
      floatCandidate = raw;
      floatCount = 1;
    }
    if (floatCount >= DIGITAL_DEBOUNCE_SAMPLES) {
      floatStable = floatCandidate;
    }
    w.ok = true;
    w.value = (floatStable == FLOAT_WATER_AVAILABLE_LEVEL);
    w.error = nullptr;
  }

  // Rain sensor digital output: LOW = rain detected.
  BoolReading& r = g_readings.rain;
  r.enabled = g_config.rainEnabled;
  r.gpio = g_config.rainGpio;
  if (!g_config.rainEnabled) {
    r.ok = false;
    r.value = false;
    r.error = "disabled";
  } else {
    int raw = digitalRead((uint8_t)g_config.rainGpio);
    if (raw == rainStable) {
      rainCandidate = raw;
      rainCount = DIGITAL_DEBOUNCE_SAMPLES;
    } else if (raw == rainCandidate) {
      if (rainCount < 255) rainCount++;
    } else {
      rainCandidate = raw;
      rainCount = 1;
    }
    if (rainCount >= DIGITAL_DEBOUNCE_SAMPLES) {
      rainStable = rainCandidate;
    }
    r.ok = true;
    r.value = (rainStable == RAIN_DETECTED_LEVEL);
    r.error = nullptr;
  }
}

void sampleFlow(uint32_t now) {
  FlowReading& f = g_readings.flow;
  f.enabled = g_config.flowEnabled;
  f.gpio = g_config.flowGpio;
  f.valueLpm = NAN;
  f.totalL = NAN;

  if (!g_config.flowEnabled) {
    f.ok = false;
    f.error = "disabled";
    return;
  }
  if (g_config.flowGpio < 0 || g_config.pulsesPerLitre == 0UL) {
    f.ok = false;
    f.error = "unconfigured";
    return;
  }

  if (!flowInitialized) {
    lastFlowMs = now;
    lastFlowPulses = readFlowPulseCount();
    flowInitialized = true;
    flowLastLpm = 0.0f;
    f.valueLpm = 0.0f;
    f.totalL = flowTotalLitres;
    f.ok = true;
    f.error = nullptr;
    return;
  }

  uint32_t elapsed = now - lastFlowMs;
  if (elapsed >= FLOW_SAMPLE_INTERVAL_MS) {
    uint32_t current = readFlowPulseCount();
    uint32_t delta = current - lastFlowPulses;
    lastFlowPulses = current;
    lastFlowMs = now;
    float addedLitres = float(delta) / float(g_config.pulsesPerLitre);
    flowTotalLitres += addedLitres;
    flowLastLpm = addedLitres * 60000.0f / float(elapsed);
  }
  f.valueLpm = flowLastLpm;
  f.totalL = flowTotalLitres;
  f.ok = true;
  f.error = nullptr;
}

}  // namespace

void sensorsApplyConfig() {
  if (dhtSensor != nullptr) {
    delete dhtSensor;
    dhtSensor = nullptr;
  }
  dhtSensorReady = false;
  if (g_config.dhtEnabled && g_config.dhtGpio >= 0) {
    dhtSensor = new DHT((uint8_t)g_config.dhtGpio, DHT22);
    dhtSensor->begin();
    dhtSensorReady = true;
  }

  if (g_config.soilEnabled && g_config.soilGpio >= 0) {
    analogReadResolution(12);
    analogSetPinAttenuation((uint8_t)g_config.soilGpio, ADC_11db);
  }

  if (g_config.floatEnabled && g_config.floatGpio >= 0) {
    pinMode((uint8_t)g_config.floatGpio, INPUT_PULLUP);
    floatStable = digitalRead((uint8_t)g_config.floatGpio);
    floatCandidate = floatStable;
    floatCount = DIGITAL_DEBOUNCE_SAMPLES;
  }
  if (g_config.rainEnabled && g_config.rainGpio >= 0) {
    pinMode((uint8_t)g_config.rainGpio, INPUT_PULLUP);
    rainStable = digitalRead((uint8_t)g_config.rainGpio);
    rainCandidate = rainStable;
    rainCount = DIGITAL_DEBOUNCE_SAMPLES;
  }

  if (flowIsrPin >= 0) {
    detachInterrupt(digitalPinToInterrupt((uint8_t)flowIsrPin));
    flowIsrPin = -1;
  }
  flowInitialized = false;
  flowTotalLitres = 0.0f;
  flowLastLpm = 0.0f;
  lastFlowPulses = 0;
  portENTER_CRITICAL(&flowMux);
  flowPulses = 0;
  portEXIT_CRITICAL(&flowMux);
  if (g_config.flowEnabled && g_config.flowGpio >= 0 && g_config.pulsesPerLitre > 0UL) {
    pinMode((uint8_t)g_config.flowGpio, INPUT_PULLUP);
    attachInterrupt(digitalPinToInterrupt((uint8_t)g_config.flowGpio), flowPulseIsr, RISING);
    flowIsrPin = g_config.flowGpio;
  }

  setEnabledFlagsOnly();
  soilFirst = true;
  dhtFirst = true;
  digitalFirst = true;
}

void sensorsInit() {
  memset(&g_readings, 0, sizeof(g_readings));
  sensorsApplyConfig();
  // Take initial samples immediately.
  uint32_t now = millis();
  sampleSoil(now);
  sampleDht(now);
  sampleDigital(now);
  sampleFlow(now);
}

void sensorsLoop() {
  uint32_t now = millis();
  sampleSoil(now);
  sampleDht(now);
  sampleDigital(now);
  sampleFlow(now);
}

const SensorReadings& sensorsGetReadings() {
  return g_readings;
}
