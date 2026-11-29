# ArecaBot Insight

ArecaBot Insight monitors soil moisture from an ESP32 over Wi-Fi. Flask serves this dashboard and the sensor API from the same origin. No USB serial data transfer, separate frontend server, CORS configuration, or random sensor values are used. USB is only needed to upload the sketch and may provide power.

The moisture thresholds default to 30% and 70%, inclusive. Thresholds can be changed in dashboard settings and persist in that browser. They are provisional prototype values and must be calibrated for the farm and sensor. Readings at or below 5% are treated as invalid soil contact: the dashboard displays a neutral `NORMAL` status and does not provide a health or disease-risk assessment until a reading rises above 5%. Moisture readings alone cannot diagnose disease.

## Requirements

- Windows laptop with Python 3.10 or newer
- Arduino IDE and an ESP32 development board
- ESP32 board package from Espressif Systems installed in Arduino IDE
- Soil moisture sensor signal connected to ESP32 GPIO 34
- ESP32 and laptop connected to the same Wi-Fi network

## Start the Flask dashboard

Open PowerShell in this project folder:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python server.py
```

Open `http://localhost:5000` in the laptop browser. Flask serves `index.html`, `styles.css`, and `app.js`; do not open `index.html` directly from File Explorer for live readings.

Flask always uses port 5000.

If PowerShell blocks virtual-environment activation, run the commands using `.venv\Scripts\python.exe` instead:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe server.py
```

## Configure the ESP32 and Wi-Fi

1. Connect the laptop to the same Wi-Fi network the ESP32 will use.
2. In PowerShell, run `ipconfig`. Under the active Wi-Fi adapter, note its `IPv4 Address` (usually a private address such as `192.168.x.x`). Do not use the default gateway, `localhost`, or `127.0.0.1`.
3. Open `esp32\ArecaBotSoilMoisture\ArecaBotSoilMoisture.ino` in Arduino IDE.
4. Set `WIFI_SSID` and `WIFI_PASSWORD` to your network credentials.
5. Set `LAPTOP_IPV4` to the laptop's IPv4 address. This is the one place to configure the laptop address. Set `FLASK_PORT` if you changed the Flask port.
6. Calibrate `DRY_ADC_VALUE` and `WET_ADC_VALUE` for your actual sensor. Check its raw reading in dry and suitably wet soil using Serial Monitor; use the dry reading for `DRY_ADC_VALUE` and the wet reading for `WET_ADC_VALUE`. These values must differ.
7. In Arduino IDE, choose your ESP32 board and port, then upload the sketch over USB. Open Serial Monitor at 115200 baud to inspect Wi-Fi, raw ADC, calculated percentage, and HTTP response diagnostics.
8. Once Wi-Fi is connected, the ESP32 sends readings to Flask approximately once per second. USB is not used to transfer readings.

The sketch assumes a classic ESP32 ADC range of 0–4095. Use a sensor output compatible with the ESP32 input voltage and GPIO 34. Sensor calibration and wiring depend on the exact board and sensor.

## Windows Firewall

Allow inbound TCP traffic to the Flask port on a trusted **Private** network if the ESP32 cannot reach the laptop. In an elevated PowerShell window:

```powershell
New-NetFirewallRule -DisplayName "ArecaBot Flask" -Direction Inbound -Protocol TCP -LocalPort 5000 -Action Allow -Profile Private
```

For a non-default Flask port, replace `5000` with that port. To remove the rule later:

```powershell
Remove-NetFirewallRule -DisplayName "ArecaBot Flask"
```

Avoid enabling this rule for Public networks. Some Wi-Fi networks enable client isolation, which prevents devices from communicating even when they share the same SSID.

## API

- `POST /api/sensor-data` accepts `{"soilMoisture":45,"rawValue":1850}`.
- `GET /api/sensor-data` returns the latest valid reading, its UTC timestamp, and `connected`.
- `GET /api/status` reports the ESP32 connection state.
- `GET /api/history?limit=120` returns recent timestamped readings.

Readings are validated before storage. The ESP32 is marked disconnected after 30 seconds without a valid update. The dashboard keeps the last measured moisture value and its calculated tree-health assessment visible while showing the sensor connection status separately; it never creates replacement readings. The backend updates the last-received timestamp for every valid ESP32 update. The latest reading and bounded history are in memory and reset when Flask restarts.

To send a test reading without the ESP32 while Flask is running:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/sensor-data -ContentType "application/json" -Body '{"soilMoisture":45,"rawValue":1850}'
```

This manual request is only a local API check; it does not create simulated or random readings.

## Run tests

```powershell
python -m unittest discover -s tests -v
```
