#include <WiFi.h>
#include <HTTPClient.h>

// MOTOR DRIVER PINS
#define ENA 25
#define IN1 26
#define IN2 27

// SOIL MOISTURE SENSOR
#define SOIL_PIN 34

// LAPTOP HOTSPOT CREDENTIALS
const char* ssid = "THABISH 1551";
const char* password = "6Xx|0847";

// FLASK SERVER ADDRESS
// Replace HOTSPOT_IP with your laptop hotspot IPv4 address
const char* serverURL = "http://192.168.137.1:5000/api/sensor-data";

// MOTOR SETTINGS
int motorSpeed = 80;
int insertionTime = 1500;
int retractionTime = 1500;

// SOIL SENSOR CALIBRATION
int dryValue = 3000;
int wetValue = 1200;

void setup() {

  Serial.begin(115200);

  pinMode(ENA, OUTPUT);
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
  pinMode(SOIL_PIN, INPUT);

  stopMotor();

  Serial.println("ArecaBot Soil Moisture System");

  connectWiFi();
}

void loop() {

  // INSERT PROBE
  Serial.println("Probe Inserting...");

  digitalWrite(IN1, HIGH);
  digitalWrite(IN2, LOW);
  analogWrite(ENA, motorSpeed);

  delay(insertionTime);

  stopMotor();

  Serial.println("Probe Inserted");

  delay(7000);

  // READ SOIL MOISTURE
  int moistureValue = analogRead(SOIL_PIN);

  Serial.print("Soil Moisture Raw Value: ");
  Serial.println(moistureValue);

  // CONVERT RAW VALUE TO PERCENTAGE
  int moisturePercent = map(
    moistureValue,
    dryValue,
    wetValue,
    0,
    100
  );

  moisturePercent = constrain(moisturePercent, 0, 100);

  Serial.print("Soil Moisture: ");
  Serial.print(moisturePercent);
  Serial.println("%");

  // SEND DATA TO FLASK
  sendToFlask(moisturePercent, moistureValue);

  // RETRACT PROBE
  Serial.println("Probe Retracting...");

  digitalWrite(IN1, LOW);
  digitalWrite(IN2, HIGH);
  analogWrite(ENA, motorSpeed);

  delay(retractionTime);

  stopMotor();

  Serial.println("Probe Retracted");
  Serial.println("--------------------");

  delay(3000);
}

// WIFI CONNECTION WITH 15-SECOND TIMEOUT
void connectWiFi() {

  Serial.println("Connecting to Laptop Hotspot...");

  WiFi.begin(ssid, password);

  int attempts = 0;

  while (WiFi.status() != WL_CONNECTED && attempts < 30) {

    delay(500);
    Serial.print(".");

    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {

    Serial.println();
    Serial.println("WiFi Connected!");

    Serial.print("ESP32 IP Address: ");
    Serial.println(WiFi.localIP());

  } else {

    Serial.println();
    Serial.println("WiFi Connection Failed!");
    Serial.println("Rover will continue without WiFi.");

  }
}

// SEND SENSOR DATA TO FLASK
void sendToFlask(int moisturePercent, int rawValue) {

  if (WiFi.status() != WL_CONNECTED) {

    Serial.println("WiFi Disconnected. Reconnecting...");

    connectWiFi();
  }

  if (WiFi.status() != WL_CONNECTED) {

    Serial.println("Cannot send data. WiFi unavailable.");

    return;
  }

  HTTPClient http;

  http.begin(serverURL);

  http.addHeader("Content-Type", "application/json");

  http.setTimeout(3000);

  String jsonData = "{";

  jsonData += "\"soilMoisture\":";
  jsonData += String(moisturePercent);

  jsonData += ",";

  jsonData += "\"rawValue\":";
  jsonData += String(rawValue);

  jsonData += "}";

  Serial.println("Sending data to Flask...");

  int httpResponseCode = http.POST(jsonData);

  if (httpResponseCode > 0) {

    Serial.print("Flask Response: ");
    Serial.println(httpResponseCode);

    Serial.println("Data Sent Successfully!");

  } else {

    Serial.print("Error Sending Data: ");
    Serial.println(http.errorToString(httpResponseCode));

  }

  http.end();
}

// STOP MOTOR
void stopMotor() {

  analogWrite(ENA, 0);

  digitalWrite(IN1, LOW);
  digitalWrite(IN2, LOW);
}