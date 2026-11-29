import unittest
from unittest.mock import patch

import server


class SensorApiTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        with server._state_lock:
            server._latest_reading = None
            server._reading_history.clear()

    def test_no_reading_starts_disconnected(self):
        with patch("server.monotonic", return_value=100.0), patch.object(
            server, "_server_started_monotonic", 100.0
        ):
            response = self.client.get("/api/sensor-data")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.get_json(),
            {
                "soilMoisture": None,
                "rawValue": None,
                "timestamp": None,
                "connected": False,
                "stale": False,
            },
        )

    def test_no_reading_is_stale_after_30_seconds(self):
        with patch("server.monotonic", return_value=130.0), patch.object(
            server, "_server_started_monotonic", 100.0
        ):
            reading = self.client.get("/api/sensor-data").get_json()
            status = self.client.get("/api/status").get_json()

        self.assertTrue(reading["stale"])
        self.assertTrue(status["stale"])
        self.assertFalse(status["connected"])

    def test_valid_reading_is_stored_and_timestamped(self):
        with patch("server.monotonic", return_value=100.0):
            response = self.client.post(
                "/api/sensor-data",
                json={"soilMoisture": 45, "rawValue": 1850},
            )
            reading = self.client.get("/api/sensor-data").get_json()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(reading["soilMoisture"], 45.0)
        self.assertEqual(reading["rawValue"], 1850)
        self.assertTrue(reading["timestamp"].endswith("Z"))
        self.assertTrue(reading["connected"])

    def test_reading_stays_connected_until_30_seconds(self):
        with patch("server.monotonic", return_value=100.0):
            self.client.post(
                "/api/sensor-data",
                json={"soilMoisture": 45, "rawValue": 1850},
            )
        with patch("server.monotonic", return_value=129.999):
            sensor_data = self.client.get("/api/sensor-data").get_json()
            status = self.client.get("/api/status").get_json()

        self.assertTrue(sensor_data["connected"])
        self.assertFalse(sensor_data["stale"])
        self.assertTrue(status["connected"])

    def test_reading_becomes_disconnected_at_30_seconds(self):
        with patch("server.monotonic", return_value=100.0):
            self.client.post(
                "/api/sensor-data",
                json={"soilMoisture": 45, "rawValue": 1850},
            )
        with patch("server.monotonic", return_value=130.0):
            sensor_data = self.client.get("/api/sensor-data").get_json()
            status = self.client.get("/api/status").get_json()

        self.assertFalse(sensor_data["connected"])
        self.assertTrue(sensor_data["stale"])
        self.assertFalse(status["connected"])
        self.assertTrue(status["stale"])
        self.assertIsNotNone(sensor_data["timestamp"])

    def test_new_reading_updates_last_received_timestamp_and_timeout(self):
        with patch(
            "server._timestamp",
            side_effect=["2026-11-25T10:00:00Z", "2026-11-25T10:00:25Z"],
        ):
            with patch("server.monotonic", return_value=100.0):
                self.client.post(
                    "/api/sensor-data",
                    json={"soilMoisture": 45, "rawValue": 1850},
                )
            with patch("server.monotonic", return_value=125.0):
                self.client.post(
                    "/api/sensor-data",
                    json={"soilMoisture": 46, "rawValue": 1840},
                )

        with patch("server.monotonic", return_value=129.0):
            reading = self.client.get("/api/sensor-data").get_json()
            status = self.client.get("/api/status").get_json()

        self.assertEqual(reading["timestamp"], "2026-11-25T10:00:25Z")
        self.assertEqual(status["lastSeen"], "2026-11-25T10:00:25Z")
        self.assertTrue(reading["connected"])
        self.assertEqual(reading["soilMoisture"], 46.0)

    def test_invalid_values_are_rejected_without_overwriting_latest(self):
        with patch("server.monotonic", return_value=100.0):
            self.client.post(
                "/api/sensor-data",
                json={"soilMoisture": 45, "rawValue": 1850},
            )
            invalid = self.client.post(
                "/api/sensor-data",
                json={"soilMoisture": 101, "rawValue": 1850},
            )
            latest = self.client.get("/api/sensor-data").get_json()

        self.assertEqual(invalid.status_code, 400)
        self.assertEqual(latest["soilMoisture"], 45.0)
        self.assertEqual(len(server._reading_history), 1)

    def test_non_json_request_is_rejected(self):
        response = self.client.post("/api/sensor-data", data="soilMoisture=45")
        self.assertEqual(response.status_code, 415)

    def test_history_returns_timestamped_readings(self):
        with patch("server.monotonic", return_value=100.0):
            self.client.post(
                "/api/sensor-data",
                json={"soilMoisture": 45, "rawValue": 1850},
            )
            self.client.post(
                "/api/sensor-data",
                json={"soilMoisture": 47, "rawValue": 1800},
            )

        response = self.client.get("/api/history?limit=1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.get_json()["readings"]), 1)
        self.assertEqual(response.get_json()["readings"][0]["soilMoisture"], 47.0)


if __name__ == "__main__":
    unittest.main()
