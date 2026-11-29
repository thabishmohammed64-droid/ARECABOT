#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

const char* WIFI_SSID = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// Configure the laptop's IPv4 address here; keep it on this ESP32 sketch only.
const char* LAPTOP_IPV4 = "192.168.1.100";
const uint16_t FLASK_PORT = 5000;
const char* SENSOR_ENDPOINT_PATH = "/api/sensor-data";

constexpr int SOIL_MOISTURE_PIN = 34;
constexpr int ADC_MAX_VALUE = 4095;
constexpr int DRY_ADC_VALUE = 3000;
constexpr int WET_ADC_VALUE = 1200;
constexpr unsigned long SEND_INTERVAL_MS = 1000;
constexpr unsigned long WIFI_RETRY_INTERVAL_MS = 5000;
constexpr uint16_t HTTP_TIMEOUT_MS = 2000;

unsigned long lastSendMillis = 0;
unsigned long lastWifiAttemptMillis = 0;
String serverUrl;
bool wasWifiConnected = false;
bool calibrationIsValid = false;

bool isValidCalibration() {
  return DRY_ADC_VALUE >= 0 && DRY_ADC_VALUE <= ADC_MAX_VALUE &&
      WET_ADC_VALUE >= 0 && WET_ADC_VALUE <= ADC_MAX_VALUE &&
      DRY_ADC_VALUE != WET_ADC_VALUE;
}

int moisturePercentFromRaw(int rawValue) {
  const float percent =
      (static_cast<float>(rawValue - DRY_ADC_VALUE) * 100.0f) /
      static_cast<float>(WET_ADC_VALUE - DRY_ADC_VALUE);
  return constrain(static_cast<int>(lroundf(percent)), 0, 100);
}

void startWifiConnection() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWifiAttemptMillis = millis();
  Serial.print("Connecting to Wi-Fi");
}

void maintainWifiConnection() {
  if (WiFi.status() == WL_CONNECTED) return;

  const unsigned long now = millis();
  if (now - lastWifiAttemptMillis >= WIFI_RETRY_INTERVAL_MS) {
    lastWifiAttemptMillis = now;
    Serial.println("Wi-Fi disconnected; retrying...");
    WiFi.reconnect();
  }
}

void sendReading(int moisturePercent, int rawValue) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Reading not sent: Wi-Fi is disconnected.");
    return;
  }

  WiFiClient client;
  HTTPClient http;
  http.setTimeout(HTTP_TIMEOUT_MS);
  if (!http.begin(client, serverUrl)) {
    Serial.println("HTTP setup failed.");
    return;
  }

  http.addHeader("Content-Type", "application/json");
  char payload[80];
  snprintf(
      payload,
      sizeof(payload),
      "{\"soilMoisture\":%d,\"rawValue\":%d}",
      moisturePercent,
      rawValue);

  const int responseCode = http.POST(reinterpret_cast<uint8_t*>(payload), strlen(payload));
  if (responseCode > 0) {
    Serial.printf("Flask response: HTTP %d\n", responseCode);
  } else {
    Serial.printf("HTTP POST failed: %s\n", http.errorToString(responseCode).c_str());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  pinMode(SOIL_MOISTURE_PIN, INPUT);
  calibrationIsValid = isValidCalibration();
  if (!calibrationIsValid) {
    Serial.println("Calibration error: dry/wet ADC values must be different and within 0-4095.");
  }

  serverUrl = String("http://") + LAPTOP_IPV4 + ":" + String(FLASK_PORT) + SENSOR_ENDPOINT_PATH;
  Serial.printf("Flask endpoint: %s\n", serverUrl.c_str());
  startWifiConnection();
}

void loop() {
  maintainWifiConnection();
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;
  if (wifiConnected && !wasWifiConnected) {
    Serial.printf("\nWi-Fi connected. ESP32 IP: %s\n", WiFi.localIP().toString().c_str());
  } else if (!wifiConnected && wasWifiConnected) {
    Serial.println("Wi-Fi connection lost.");
  } else {
    if (!wifiConnected) Serial.print(".");
  }
  wasWifiConnected = wifiConnected;

  const unsigned long now = millis();
  if (now - lastSendMillis >= SEND_INTERVAL_MS) {
    lastSendMillis = now;
    if (!calibrationIsValid) {
      Serial.println("Reading not sent: fix the dry/wet calibration values.");
      delay(10);
      return;
    }
    const int rawValue = analogRead(SOIL_MOISTURE_PIN);
    const int moisturePercent = moisturePercentFromRaw(rawValue);
    Serial.printf("GPIO 34 raw ADC: %d | Soil moisture: %d%%\n", rawValue, moisturePercent);
    sendReading(moisturePercent, rawValue);
  }

  delay(10);
}
