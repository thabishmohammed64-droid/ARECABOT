from collections import deque
from datetime import datetime, timezone
from math import isfinite
from pathlib import Path
from threading import Lock
from time import monotonic

from flask import Flask, jsonify, request, send_from_directory
from werkzeug.exceptions import BadRequest


PROJECT_ROOT = Path(__file__).resolve().parent
READING_TIMEOUT_SECONDS = 30.0
HISTORY_LIMIT = 1000

app = Flask(__name__, static_folder=None)
_state_lock = Lock()
_server_started_monotonic = monotonic()
_latest_reading = None
_reading_history = deque(maxlen=HISTORY_LIMIT)


def _timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _sensor_status():
    with _state_lock:
        reading = _latest_reading
        now = monotonic()
        if reading is None:
            age_seconds = max(0.0, now - _server_started_monotonic)
            return None, False, age_seconds >= READING_TIMEOUT_SECONDS
        age_seconds = max(0.0, now - reading["_received_monotonic"])
        connected = age_seconds < READING_TIMEOUT_SECONDS
        return dict(reading), connected, not connected


def _public_reading(reading):
    return {
        "soilMoisture": reading["soilMoisture"],
        "rawValue": reading["rawValue"],
        "timestamp": reading["last_received"],
    }


def _validate_reading(payload):
    if not isinstance(payload, dict):
        return None, "Request body must be a JSON object."

    moisture = payload.get("soilMoisture")
    if isinstance(moisture, bool) or not isinstance(moisture, (int, float)):
        return None, "'soilMoisture' must be a number from 0 to 100."
    if not isfinite(float(moisture)) or not 0 <= moisture <= 100:
        return None, "'soilMoisture' must be a number from 0 to 100."

    raw_value = payload.get("rawValue")
    if isinstance(raw_value, bool) or not isinstance(raw_value, int):
        return None, "'rawValue' must be an integer from 0 to 4095."
    if not 0 <= raw_value <= 4095:
        return None, "'rawValue' must be an integer from 0 to 4095."

    return {"soilMoisture": float(moisture), "rawValue": raw_value}, None


@app.get("/")
def dashboard():
    return send_from_directory(PROJECT_ROOT, "index.html")


@app.get("/styles.css")
def dashboard_styles():
    return send_from_directory(PROJECT_ROOT, "styles.css")


@app.get("/app.js")
def dashboard_script():
    return send_from_directory(PROJECT_ROOT, "app.js")


@app.post("/api/sensor-data")
def receive_sensor_data():
    if not request.is_json:
        return jsonify(error="Content-Type must be application/json."), 415
    try:
        payload = request.get_json()
    except BadRequest:
        return jsonify(error="Request body must contain valid JSON."), 400

    reading, error = _validate_reading(payload)
    if error:
        return jsonify(error=error), 400

    received = {
        **reading,
        "last_received": _timestamp(),
        "_received_monotonic": monotonic(),
    }
    with _state_lock:
        global _latest_reading
        _latest_reading = received
        _reading_history.append(_public_reading(received))

    return jsonify(accepted=True, **_public_reading(received)), 201


@app.get("/api/sensor-data")
def get_sensor_data():
    reading, connected, stale = _sensor_status()
    if reading is None:
        return jsonify(soilMoisture=None, rawValue=None, timestamp=None, connected=False, stale=stale)
    return jsonify(**_public_reading(reading), connected=connected, stale=stale)


@app.get("/api/status")
def get_status():
    reading, connected, stale = _sensor_status()
    return jsonify(
        connected=connected,
        lastSeen=reading["last_received"] if reading else None,
        stale=stale,
    )


@app.get("/api/history")
def get_history():
    requested_limit = request.args.get("limit", "120")
    if not requested_limit.isdecimal():
        return jsonify(error="'limit' must be an integer from 1 to 1000."), 400
    limit = int(requested_limit)
    if not 1 <= limit <= HISTORY_LIMIT:
        return jsonify(error="'limit' must be an integer from 1 to 1000."), 400

    with _state_lock:
        history = list(_reading_history)[-limit:]
    return jsonify(readings=history)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000)
