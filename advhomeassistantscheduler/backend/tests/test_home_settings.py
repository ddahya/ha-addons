"""Unit tests for Home Settings, managed HA sensors, PV clear-sky math, and deferred guard persistence."""
import os
import tempfile
import unittest
from unittest.mock import patch

import state
import storage
import home_settings


class TestHomeSettings(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_env = os.environ.get("SCHEDULES_DIR")
        os.environ["SCHEDULES_DIR"] = os.path.join(self._tmp.name, "schedules")
        os.makedirs(os.environ["SCHEDULES_DIR"], exist_ok=True)
        state.HOME_SETTINGS = None
        state.ENTITY_STATE_CACHE.clear()
        state.ENTITY_CACHE_READY = True
        home_settings._SUNNY_LATCH_STATE.update({"pv": False, "lux": False, "weather": False, "unified": False})

    def tearDown(self):
        if self._orig_env is None:
            os.environ.pop("SCHEDULES_DIR", None)
        else:
            os.environ["SCHEDULES_DIR"] = self._orig_env
        self._tmp.cleanup()

    def test_save_and_load_home_settings(self):
        s = home_settings.default_home_settings()
        s["setup_completed"] = True
        s["house"]["rotation_degrees"] = -17
        s["enabled_features"]["solar_pv"] = True
        home_settings.save_home_settings(s)

        state.HOME_SETTINGS = None
        loaded = home_settings.load_home_settings()
        self.assertTrue(loaded["setup_completed"])
        self.assertEqual(loaded["house"]["rotation_degrees"], -17.0)
        self.assertTrue(loaded["enabled_features"]["solar_pv"])

    def test_pv_clear_sky_and_utilization(self):
        cfg = {
            "peak_power_w": 3800,
            "elevation_exponent": 1.25,
            "min_elevation_deg": 6,
            "shape_points": [[250, 1.45], [350, 1.01]],
        }
        # Below min elevation -> 0
        self.assertEqual(home_settings.compute_pv_clear_sky(4.0, 250.0, cfg), 0.0)
        # High sun at 250 deg
        est = home_settings.compute_pv_clear_sky(45.0, 250.0, cfg)
        self.assertGreater(est, 3000.0)
        self.assertEqual(home_settings.compute_pv_utilization(est, est, 300), 100.0)
        self.assertEqual(home_settings.compute_pv_utilization(200, 250, 300), 0.0)

    def test_primary_pv_with_weather_fallback(self):
        settings = home_settings.default_home_settings()
        settings["enabled_features"]["solar_pv"] = True
        settings["enabled_features"]["weather"] = True
        settings["solar_pv"]["sensor_mode"] = "managed"
        settings["solar_pv"]["inverter_power_entity"] = "sensor.inverter_power"
        settings["weather"]["weather_entity"] = "weather.home"
        settings["sunshine"]["primary_source"] = "pv"
        settings["sunshine"]["fallback_to_weather"] = True

        state.ENTITY_STATE_CACHE["sun.sun"] = {
            "entity_id": "sun.sun",
            "state": "above_horizon",
            "attributes": {"elevation": 45.0, "azimuth": 250.0},
        }
        state.ENTITY_STATE_CACHE["sensor.inverter_power"] = {
            "entity_id": "sensor.inverter_power",
            "state": "3400",
            "attributes": {},
        }
        state.ENTITY_STATE_CACHE["weather.home"] = {
            "entity_id": "weather.home",
            "state": "cloudy",
            "attributes": {"temperature": 22.5, "cloud_coverage": 90},
        }

        with patch.object(home_settings, "_push_ha_state", return_value=True) as mock_push, \
             patch.object(home_settings, "_delete_ha_state", return_value=True):
            home_settings.reconcile_managed_sensors(settings)
            self.assertEqual(home_settings.LIVE_SENSOR_SNAPSHOT["sunny_source"], "pv")
            self.assertTrue(home_settings.LIVE_SENSOR_SNAPSHOT["sunny"])
            self.assertEqual(home_settings.LIVE_SENSOR_SNAPSHOT["outdoor_temp"], 22.5)
            self.assertGreaterEqual(mock_push.call_count, 3)

            # Now simulate inverter offline -> should cleanly fall back to weather
            state.ENTITY_STATE_CACHE["sensor.inverter_power"]["state"] = "unavailable"
            home_settings.reconcile_managed_sensors(settings)
            self.assertEqual(home_settings.LIVE_SENSOR_SNAPSHOT["sunny_source"], "weather_fallback")
            self.assertFalse(home_settings.LIVE_SENSOR_SNAPSHOT["sunny"])

    def test_existing_sensor_mode_does_not_create_pv_sensors(self):
        settings = home_settings.default_home_settings()
        settings["enabled_features"]["solar_pv"] = True
        settings["solar_pv"]["sensor_mode"] = "existing"
        settings["solar_pv"]["existing_utilization_entity"] = "sensor.pv_utilization"
        settings["sunshine"]["create_unified_sunny_sensor"] = False
        self.assertFalse(home_settings._should_manage_sensor("pv_clear_sky", settings))
        self.assertFalse(home_settings._should_manage_sensor("pv_utilization", settings))
        self.assertFalse(home_settings._should_manage_sensor("sunny", settings))

    def test_deferred_guard_persistence(self):
        storage.upsert_persisted_deferred_guard("cover.dining", {
            "schedule_id": "close-all",
            "guard_sensor": "binary_sensor.dining_door",
            "operator": "==",
            "allowed_state": "off",
            "which": "start",
            "enqueued_at": 123456.0,
        })
        loaded = storage.load_persisted_timers()
        self.assertIn("cover.dining", loaded["deferred_guards"])
        storage.remove_persisted_deferred_guard("cover.dining")
        loaded2 = storage.load_persisted_timers()
        self.assertNotIn("cover.dining", loaded2["deferred_guards"])


if __name__ == "__main__":
    unittest.main()
