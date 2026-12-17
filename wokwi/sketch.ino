// Wokwi demo sketch for the Smart Irrigation wiring diagram.
// It uses the same Plan A pins as the real firmware.
// This is a simple model for the diagram. The real firmware is in firmware/.

#include <DHT.h>

#define SOIL_PIN 34
#define DHT_PIN 27
#define FLOAT_PIN 26
#define RAIN_PIN 25
#define RELAY_PIN 33

#define SOIL_STOP_PCT 35.0
#define SOIL_START_PCT 30.0

DHT dht(DHT_PIN, DHT22);
bool pumpOn = false;
unsigned long lastRead = 0;

void setup() {
  Serial.begin(115200);
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, HIGH); // Active LOW relay: HIGH = pump OFF.
  pinMode(FLOAT_PIN, INPUT_PULLUP);
  pinMode(RAIN_PIN, INPUT_PULLUP);
  dht.begin();
}

void loop() {
  if (millis() - lastRead < 1000) return;
  lastRead = millis();

  float soilPct = analogRead(SOIL_PIN) / 4095.0 * 100.0;
  bool waterOk = digitalRead(FLOAT_PIN) == LOW; // Float switch to GND = water available.
  bool rain = digitalRead(RAIN_PIN) == LOW;     // Rain sensor LOW = rain.
  float tempC = dht.readTemperature();
  float hum = dht.readHumidity();

  // Same start and stop rule as the firmware automatic mode.
  if (!pumpOn && soilPct <= SOIL_START_PCT && waterOk && !rain) {
    pumpOn = true;
  } else if (pumpOn && (soilPct >= SOIL_STOP_PCT || !waterOk || rain)) {
    pumpOn = false;
  }

  digitalWrite(RELAY_PIN, pumpOn ? LOW : HIGH);

  Serial.print("{\"soil_pct\":");
  Serial.print(soilPct, 1);
  Serial.print(",\"water_ok\":");
  Serial.print(waterOk ? "true" : "false");
  Serial.print(",\"rain\":");
  Serial.print(rain ? "true" : "false");
  Serial.print(",\"temperature_c\":");
  Serial.print(tempC, 1);
  Serial.print(",\"humidity_pct\":");
  Serial.print(hum, 1);
  Serial.print(",\"pump_on\":");
  Serial.print(pumpOn ? "true" : "false");
  Serial.println("}");
}
