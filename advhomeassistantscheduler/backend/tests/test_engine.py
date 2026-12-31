import json
import os
import sys
import tempfile
import threading
import types
import unittest
from datetime import datetime, timezone

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

HAS_FLASK = True
try:
    import flask  # noqa: F401
except ImportError:
    HAS_FLASK = False
    # Lightweight stubs so pure-engine tests can run outside the add-on container
    flask_stub = types.ModuleType("flask")

    class _DummyFlask:
        def __init__(self, *a, **kw):
            pass

        def before_request(self, fn):
            return fn

        def route(self, *a, **kw):
            return lambda fn: fn

    flask_stub.Flask = _DummyFlask
    flask_stub.jsonify = lambda x: x
    flask_stub.request = types.SimpleNamespace(remote_addr="127.0.0.1", method="GET", path="/")
    flask_stub.send_from_directory = lambda *a, **kw: None
    flask_stub.abort = lambda code: (_ for _ in ()).throw(RuntimeError(code))
    flask_stub.Response = object
    sys.modules["flask"] = flask_stub

for mod_name in ("waitress", "websocket"):
    try:
        __import__(mod_name)
    except ImportError:
        stub = types.ModuleType(mod_name)
        if mod_name == "waitress":
            stub.serve = lambda *a, **kw: None
        sys.modules[mod_name] = stub

try:
    import requests  # noqa: F401
except ImportError:
    req_stub = types.ModuleType("requests")
    req_stub.RequestException = Exception

    class _DummySession:
        def __init__(self):
            self.headers = {}

        def mount(self, *a, **kw):
            pass

    req_stub.Session = _DummySession
    adapters_stub = types.ModuleType("requests.adapters")
    adapters_stub.HTTPAdapter = lambda *a, **kw: object()
    sys.modules["requests"] = req_stub
    sys.modules["requests.adapters"] = adapters_stub

import main  # noqa: E402


class TestValidationAndStorage(unittest.TestCase):
    def test_valid_schedule_ids(self):
        self.assertTrue(main.is_valid_schedule_id("bmw-ev-smart-night-charging-auto-shutoff"))
        self.assertTrue(main.is_valid_schedule_id("office_cover_2"))
        self.assertTrue(main.is_valid_schedule_id("sched.v1"))

    def test_invalid_schedule_ids_rejected(self):
        for bad in ("", None, "../secret", "..", "a/b", "a\\b", ".hidden", "foo..bar", "has space"):
            self.assertFalse(main.is_valid_schedule_id(bad), f"Expected invalid: {bad!r}")

    def test_atomic_write_json_concurrent(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            target = os.path.join(tmpdir, "state.json")
            errors = []

            def writer(idx):
                try:
                    for i in range(15):
                        main.atomic_write_json(target, {"worker": idx, "iter": i}, indent=2)
                except Exception as exc:
                    errors.append(exc)

            threads = [threading.Thread(target=writer, args=(n,)) for n in range(4)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()

            self.assertEqual(errors, [])
            with open(target, "r", encoding="utf-8") as f:
                data = json.load(f)
            self.assertIn("worker", data)
            leftovers = [name for name in os.listdir(tmpdir) if name.startswith(".tmp_")]
            self.assertEqual(leftovers, [])


class TestRuleEvaluators(unittest.TestCase):
    def test_numeric_operator_valid(self):
        self.assertTrue(main.evaluate_numeric_operator("<", "1.2", "1.4"))
        self.assertFalse(main.evaluate_numeric_operator("<", "1.5", "1.4"))
        self.assertTrue(main.evaluate_numeric_operator(">", "23.5 C", "20"))
        self.assertTrue(main.evaluate_numeric_operator("<", "-5.2", "-1.0"))

    def test_numeric_operator_non_numeric_returns_false(self):
        self.assertFalse(main.evaluate_numeric_operator("<", "unavailable", "1.4"))
        self.assertFalse(main.evaluate_numeric_operator(">", "unknown", "unknown"))
        self.assertFalse(main.evaluate_numeric_operator("<", "", ""))

    def test_rule_eval_and_edge_trigger(self):
        rule = {"operator": "<", "to_state": "1.4"}
        self.assertTrue(main.is_rule_edge_trigger(rule, "2.5", "1.1"))
        self.assertFalse(main.is_rule_edge_trigger(rule, "1.2", "1.0"))
        self.assertFalse(main.is_rule_edge_trigger(rule, "unavailable", "2.0"))

        eq_rule = {"operator": "==", "from_state": "off", "to_state": "on"}
        self.assertTrue(main.is_rule_edge_trigger(eq_rule, "off", "on"))
        self.assertFalse(main.is_rule_edge_trigger(eq_rule, "unavailable", "on"))


class TestTimeAndSolarMath(unittest.TestCase):
    def test_overnight_range(self):
        self.assertTrue(main.is_overnight_range("21:00", "07:00"))
        self.assertTrue(main.is_overnight_range("23:00", "23:00"))
        self.assertFalse(main.is_overnight_range("07:00", "21:00"))

    def test_time_within_window(self):
        dt_late = datetime(2026, 12, 2, 22, 30)
        dt_early = datetime(2026, 12, 2, 6, 15)
        dt_mid = datetime(2026, 12, 2, 12, 0)
        self.assertTrue(main.is_time_within_window(dt_late, "21:00", "07:00"))
        self.assertTrue(main.is_time_within_window(dt_early, "21:00", "07:00"))
        self.assertFalse(main.is_time_within_window(dt_mid, "21:00", "07:00"))
        self.assertTrue(main.is_time_within_window(dt_mid, "08:00", "17:00"))

    def test_solar_elevation_crossing(self):
        self.assertTrue(main.check_solar_elevation_crossing(-7.0, -5.5, True, True, -6.0, "sunrise"))
        self.assertFalse(main.check_solar_elevation_crossing(-5.0, -7.0, False, False, -6.0, "sunrise"))
        self.assertTrue(main.check_solar_elevation_crossing(-5.0, -6.5, False, False, -6.0, "sunset"))
        self.assertFalse(main.check_solar_elevation_crossing(-7.0, -5.0, True, True, -6.0, "sunset"))

    def test_choose_triggers_carry_explicit_opt_id(self):
        sched = {
            "id": "test-choose",
            "name": "Test Choose",
            "use_choose_mode": True,
            "choose_options": [
                {"id": "opt_short", "name": "Night", "start_time": "21:00", "entities": ["switch.a"]},
                {"id": "opt_long", "name": "Night Charging", "start_time": "22:00", "entities": ["switch.b"]},
            ],
        }
        target_local = datetime(2026, 12, 2, 12, 0, tzinfo=timezone.utc).astimezone()
        trigs = main.find_triggers_for_schedule(sched, target_local, {})
        self.assertEqual(len(trigs), 2)
        self.assertEqual(trigs[0][7], "opt_short")
        self.assertEqual(trigs[1][7], "opt_long")


class TestForecastBoost(unittest.TestCase):
    def test_forecast_boost_active_and_inactive(self):
        import dynamic_engine
        orig = dynamic_engine.get_entity_float
        try:
            # Sunny day: 30.3 kWh >= 22 -> boost active (-2.5)
            dynamic_engine.get_entity_float = lambda eid, default=None: 30.3 if "solcast" in eid else default
            offset, target = dynamic_engine.resolve_forecast_boost({
                "forecast_boost_enabled": True,
                "forecast_entity_id": "sensor.solcast_pv_forecast_forecast_today",
                "forecast_threshold": 22,
                "forecast_threshold_offset": -2.5,
            })
            self.assertEqual(offset, -2.5)
            self.assertEqual(target, "")

            # Cloudy day: 14.0 kWh < 22 -> boost inactive (0.0)
            dynamic_engine.get_entity_float = lambda eid, default=None: 14.0 if "solcast" in eid else default
            offset2, _ = dynamic_engine.resolve_forecast_boost({
                "forecast_boost_enabled": True,
                "forecast_entity_id": "sensor.solcast_pv_forecast_forecast_today",
                "forecast_threshold": 22,
                "forecast_threshold_offset": -2.5,
            })
            self.assertEqual(offset2, 0.0)
        finally:
            dynamic_engine.get_entity_float = orig


class TestWindAwareGuard(unittest.TestCase):
    def test_light_wind_uses_ventilation_floor(self):
        import dynamic_engine
        orig = dynamic_engine.get_entity_float
        try:
            dynamic_engine.get_entity_float = lambda eid, default=None: 12.0 if "wunderground" in eid else default
            guard = {
                "ventilation_position": 30,
                "wind_sensor": "sensor.wunderground_wind_gust",
                "wind_fallback_sensor": "sensor.lyall_bay_wind_gust",
                "max_wind_speed": 20,
                "high_wind_position": 100,
            }
            res = dynamic_engine.resolve_guard_ventilation(
                guard, "cover.master_cover_2", "binary_sensor.master_room_master_window_2", "on", "==", "off"
            )
            self.assertEqual(res["mode"], "floor")
            self.assertEqual(res["position"], 30.0)
        finally:
            dynamic_engine.get_entity_float = orig

    def test_high_wind_retracts_cover_to_safe_position(self):
        import dynamic_engine
        orig = dynamic_engine.get_entity_float
        try:
            dynamic_engine.get_entity_float = lambda eid, default=None: 35.0 if "wunderground" in eid else default
            guard = {
                "ventilation_position": 30,
                "wind_sensor": "sensor.wunderground_wind_gust",
                "max_wind_speed": 20,
                "high_wind_position": 100,
            }
            res = dynamic_engine.resolve_guard_ventilation(
                guard, "cover.anya_cover", "binary_sensor.anya_room_anya_window", "on", "==", "off"
            )
            self.assertEqual(res["mode"], "hold")
            self.assertEqual(res["position"], 100.0)
        finally:
            dynamic_engine.get_entity_float = orig

    def test_fallback_wind_and_unavailable_failsafe(self):
        import dynamic_engine
        orig = dynamic_engine.get_entity_float
        try:
            # Primary unavailable, fallback light -> floor 30%
            dynamic_engine.get_entity_float = lambda eid, default=None: 15.0 if "lyall_bay" in eid else None
            guard = {
                "ventilation_position": 30,
                "wind_sensor": "sensor.wunderground_wind_gust",
                "wind_fallback_sensor": "sensor.lyall_bay_wind_gust",
                "max_wind_speed": 20,
            }
            res = dynamic_engine.resolve_guard_ventilation(
                guard, "cover.hana_cover", "binary_sensor.hana_room_hana_window", "on", "==", "off"
            )
            self.assertEqual(res["mode"], "floor")
            self.assertEqual(res["position"], 30.0)

            # Both unavailable -> fail-safe retract 100%
            dynamic_engine.get_entity_float = lambda eid, default=None: None
            res2 = dynamic_engine.resolve_guard_ventilation(
                guard, "cover.hana_cover", "binary_sensor.hana_room_hana_window", "on", "==", "off"
            )
            self.assertEqual(res2["mode"], "hold")
            self.assertEqual(res2["position"], 100.0)
        finally:
            dynamic_engine.get_entity_float = orig


@unittest.skipUnless(HAS_FLASK, "Flask not installed in local host Python")
class TestSecurityGuards(unittest.TestCase):
    def test_ingress_network_guard(self):
        client = main.app.test_client()
        # Localhost allowed
        resp = client.get("/api/logs", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(resp.status_code, 200)
        # HA Ingress IP allowed
        resp = client.get("/api/logs", environ_base={"REMOTE_ADDR": "172.30.32.2"})
        self.assertEqual(resp.status_code, 200)
        # External LAN IP blocked
        resp = client.get("/api/logs", environ_base={"REMOTE_ADDR": "192.168.1.99"})
        self.assertEqual(resp.status_code, 403)

    def test_invalid_schedule_id_route_rejected(self):
        client = main.app.test_client()
        resp = client.delete("/api/schedules/..bad", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(resp.status_code, 400)


class TestRebootProofTimers(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_env = os.environ.get("SCHEDULES_DIR")
        os.environ["SCHEDULES_DIR"] = os.path.join(self._tmp.name, "schedules")
        os.makedirs(os.environ["SCHEDULES_DIR"], exist_ok=True)
        import state
        self._orig_options = state.OPTIONS_FILE
        state.OPTIONS_FILE = os.path.join(self._tmp.name, "nonexistent_options.json")

    def tearDown(self):
        import state
        with state.PENDING_TRIGGER_LOCK:
            for t in state.PENDING_TRIGGER_TIMERS.values():
                try: t.cancel()
                except Exception: pass
            state.PENDING_TRIGGER_TIMERS.clear()
        with state.TIMER_LOCK:
            for t in state.ACTIVE_AUTO_OFF_TIMERS.values():
                try: t.cancel()
                except Exception: pass
            state.ACTIVE_AUTO_OFF_TIMERS.clear()
        state.OPTIONS_FILE = self._orig_options
        if self._orig_env is None:
            os.environ.pop("SCHEDULES_DIR", None)
        else:
            os.environ["SCHEDULES_DIR"] = self._orig_env
        self._tmp.cleanup()

    def test_unavailable_blip_does_not_cancel_hold_timer(self):
        import ws_bus
        self.assertFalse(ws_bus.should_cancel_hold_timer("unavailable", "==", "off"))
        self.assertFalse(ws_bus.should_cancel_hold_timer("unknown", "==", "off"))
        self.assertFalse(ws_bus.should_cancel_hold_timer("", "==", "off"))
        self.assertFalse(ws_bus.should_cancel_hold_timer("off", "==", "off"))
        self.assertTrue(ws_bus.should_cancel_hold_timer("on", "==", "off"))

    def test_hold_timer_persists_and_restores_remaining_and_overdue(self):
        import time as _time
        import storage, ws_bus

        sched = {
            "id": "bath-fan-auto-off",
            "enabled": True,
            "name": "Bath Fan Auto-Off",
            "service": "fan.turn_off",
            "entities": "fan.bath",
        }
        fired = []
        orig_get_state = ws_bus.get_entity_state
        orig_eval = ws_bus.evaluate_and_dispatch_device_trigger
        try:
            # 1) Arm and verify persisted
            ws_bus.arm_hold_timer(
                "bath-fan-auto-off", sched, "rule-1", 600,
                "light.bath", "==", "off", "light.bath: on -> off",
                {"trigger_entity": "light.bath"}, None, persist=True
            )
            saved = storage.load_persisted_timers()
            self.assertIn("bath-fan-auto-off::rule-1", saved["hold_timers"])

            # Cancel in-memory to simulate reboot, make it overdue, and restore while light is still off
            import state
            with state.PENDING_TRIGGER_LOCK:
                state.PENDING_TRIGGER_TIMERS.pop(("bath-fan-auto-off", "rule-1")).cancel()
            saved["hold_timers"]["bath-fan-auto-off::rule-1"]["fire_at_ts"] = _time.time() - 5.0
            storage.save_persisted_timers(saved)

            evt = threading.Event()
            ws_bus.get_entity_state = lambda eid: "off"
            def fake_eval(sid, sdata, ents, tr, trigger_vars=None, retry_transient=False):
                fired.append((sid, retry_transient))
                evt.set()
                return True
            ws_bus.evaluate_and_dispatch_device_trigger = fake_eval

            count = ws_bus.restore_persisted_hold_timers({"bath-fan-auto-off": sched})
            self.assertEqual(count, 1)
            self.assertTrue(evt.wait(timeout=2.0))
            self.assertEqual(fired, [("bath-fan-auto-off", True)])
            self.assertEqual(storage.load_persisted_timers()["hold_timers"], {})
        finally:
            ws_bus.get_entity_state = orig_get_state
            ws_bus.evaluate_and_dispatch_device_trigger = orig_eval

    def test_hold_timer_discarded_if_entity_exited_state_while_offline(self):
        import time as _time
        import storage, ws_bus

        sched = {"id": "bath-fan-auto-off", "enabled": True, "name": "Bath Fan Auto-Off"}
        storage.upsert_persisted_hold_timer("bath-fan-auto-off::rule-1", {
            "schedule_id": "bath-fan-auto-off",
            "rule_id": "rule-1",
            "entity_id": "light.bath",
            "operator": "==",
            "to_state": "off",
            "duration_seconds": 1200,
            "fire_at_ts": _time.time() + 300,
        })
        orig_get_state = ws_bus.get_entity_state
        try:
            # Light was turned back ON while HA was rebooting -> timer should be discarded
            ws_bus.get_entity_state = lambda eid: "on"
            count = ws_bus.restore_persisted_hold_timers({"bath-fan-auto-off": sched})
            self.assertEqual(count, 0)
            self.assertEqual(storage.load_persisted_timers()["hold_timers"], {})
        finally:
            ws_bus.get_entity_state = orig_get_state

    def test_auto_off_timer_persists_and_restores_overdue(self):
        import time as _time
        import storage, actions

        sched = {"id": "floodlight", "enabled": True, "name": "Floodlight", "service": "light.turn_on", "auto_off_delay": 60}
        storage.upsert_persisted_auto_off_timer("floodlight", {
            "schedule_id": "floodlight",
            "delay_seconds": 60,
            "fire_at_ts": _time.time() - 10,
            "service_override": None,
        })
        called = []
        evt = threading.Event()
        orig_run = actions.run_scheduled_action
        try:
            def fake_run(sid, details, which="start", *args, **kwargs):
                called.append((sid, which, kwargs.get("retry_transient")))
                evt.set()
            actions.run_scheduled_action = fake_run
            count = actions.restore_persisted_auto_off_timers({"floodlight": sched})
            self.assertEqual(count, 1)
            self.assertTrue(evt.wait(timeout=2.0))
            self.assertEqual(called, [("floodlight", "end", True)])
            self.assertEqual(storage.load_persisted_timers()["auto_off_timers"], {})
        finally:
            actions.run_scheduled_action = orig_run

    def test_call_service_retries_transient_ha_restart_error(self):
        import requests
        import state, ha_client

        orig_token = state.SUPERVISOR_TOKEN
        orig_post = state.HA_SESSION.post
        attempts = {"n": 0}

        class FakeResp:
            def __init__(self, code):
                self.status_code = code
                self.text = "ok"
            def raise_for_status(self):
                if self.status_code >= 400:
                    err = requests.HTTPError(f"{self.status_code} Server Error")
                    err.response = self
                    raise err
            def json(self):
                return {}

        def flaky_post(url, json=None, timeout=None):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise requests.ConnectionError("HA Core restarting")
            if attempts["n"] == 2:
                return FakeResp(502)
            return FakeResp(200)

        try:
            state.SUPERVISOR_TOKEN = "test-token"
            state.HA_SESSION.post = flaky_post
            ok, _ = ha_client.call_home_assistant_service(
                "fan", "turn_off", {"entity_id": "fan.bath"},
                retry_transient=True, max_wait_seconds=2.0, retry_interval=0.01
            )
            self.assertTrue(ok)
            self.assertEqual(attempts["n"], 3)
        finally:
            state.SUPERVISOR_TOKEN = orig_token
            state.HA_SESSION.post = orig_post

    @unittest.skipUnless(HAS_FLASK, "Flask not installed in local host Python")
    def test_api_schedules_exposes_active_hold_timer_countdown(self):
        import time as _time
        import storage

        sched = {
            "id": "fan-auto-off",
            "enabled": True,
            "name": "Fan Auto-Off",
            "domain": "fan",
            "service": "fan.turn_off",
            "entities": "fan.bath",
            "trigger_device_active": True,
            "device_triggers": [{"id": "r1", "entity_id": "light.bath", "operator": "==", "to_state": "off", "duration_seconds": 1200}],
        }
        storage.atomic_write_json(os.path.join(os.environ["SCHEDULES_DIR"], "fan-auto-off.json"), sched)
        future_ts = _time.time() + 600
        storage.upsert_persisted_hold_timer("fan-auto-off::r1", {
            "schedule_id": "fan-auto-off",
            "rule_id": "r1",
            "entity_id": "light.bath",
            "operator": "==",
            "to_state": "off",
            "duration_seconds": 1200,
            "fire_at_ts": future_ts,
            "trigger_desc": "light.bath: 'on' -> 'off'",
        })

        client = main.app.test_client()
        resp = client.get("/api/schedules", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(resp.status_code, 200)
        items = resp.get_json()
        self.assertEqual(len(items), 1)
        self.assertIsNotNone(items[0]["active_timer"])
        self.assertEqual(items[0]["active_timer"]["type"], "hold")
        self.assertEqual(items[0]["next_trigger_utc"], items[0]["active_timer"]["fire_at_utc"])


class TestEveningHoldAndManualOverride(unittest.TestCase):
    def test_manual_override_zero_minutes_pauses_until_daily_reset(self):
        import state, dynamic_engine

        sched = {
            "id": "hana-cover-sun-tracking",
            "enabled": True,
            "name": "Hana - Cover Sun Tracking",
            "entities": "cover.hana_cover",
            "use_dynamic_mode": True,
            "dynamic_config": {
                "profile": "solar_cover",
                "manual_override_enabled": True,
                "manual_override_minutes": 0,
                "manual_override_reset_time": "00:01",
            },
        }
        orig_cache = dict(state.SCHEDULES_CACHE)
        orig_save = dynamic_engine.save_runtime_state
        try:
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE["hana-cover-sun-tracking"] = sched
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("hana-cover-sun-tracking", None)
            dynamic_engine.save_runtime_state = lambda: None
            dynamic_engine.check_manual_override_event(
                "cover.hana_cover",
                {"state": "open", "attributes": {"current_position": 40}},
                {"state": "open", "attributes": {"current_position": 10}},
            )
            rt = state.RUNTIME_STATE["hana-cover-sun-tracking"]
            ov = rt["manual_overrides"]["cover.hana_cover"]
            self.assertIsNone(ov["until"])
            self.assertIsNone(rt["override_expires_utc"])
        finally:
            dynamic_engine.save_runtime_state = orig_save
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE.clear()
                state.SCHEDULES_CACHE.update(orig_cache)
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("hana-cover-sun-tracking", None)

    def test_evening_hold_prevents_reopening_before_sunset(self):
        import state, dynamic_engine

        sched = {
            "id": "living-evening-test",
            "enabled": True,
            "name": "Living Evening Test",
            "entities": "cover.living_cover_2",
            "use_dynamic_mode": True,
            "dynamic_config": {
                "profile": "solar_cover",
                "window_azimuth": 250,
                "fov_left": 90,
                "fov_right": 90,
                "min_sun_elevation": 6,
                "evening_hold_elevation": 15,
                "open_position": 100,
                "hysteresis_rules": [
                    {"id": "solar", "entity_id": "sensor.inverter_active_power", "direction": "above", "start_threshold": 2200, "stop_threshold": 400}
                ],
            },
        }
        called = []
        orig_get_obj = dynamic_engine.get_entity_state_obj
        orig_get_float = dynamic_engine.get_entity_float
        orig_call = dynamic_engine.call_home_assistant_service
        orig_save = dynamic_engine.save_runtime_state
        try:
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("living-evening-test", None)
            dynamic_engine.save_runtime_state = lambda: None
            dynamic_engine.get_entity_state_obj = lambda eid, force_refresh=False: (
                {"state": "above_horizon", "attributes": {"azimuth": 248.0, "elevation": 12.0, "rising": False}}
                if eid == "sun.sun"
                else {"state": "open", "attributes": {"current_position": 35}}
            )
            dynamic_engine.get_entity_float = lambda eid, default=None: 200.0
            dynamic_engine.call_home_assistant_service = lambda *a, **kw: (called.append(a) or (True, {}))

            dynamic_engine.evaluate_dynamic_schedule("living-evening-test", sched, force_run=False)
            self.assertEqual(called, [])
            self.assertIn("Evening standby", state.RUNTIME_STATE["living-evening-test"]["detail"])
        finally:
            dynamic_engine.get_entity_state_obj = orig_get_obj
            dynamic_engine.get_entity_float = orig_get_float
            dynamic_engine.call_home_assistant_service = orig_call
            dynamic_engine.save_runtime_state = orig_save
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("living-evening-test", None)

    def test_other_scheduler_cover_move_does_not_trigger_manual_override(self):
        import time as _time
        import state, dynamic_engine

        sched = {
            "id": "hana-morning-guard-test",
            "enabled": True,
            "name": "Hana Morning Guard Test",
            "entities": "cover.hana_cover",
            "use_dynamic_mode": True,
            "dynamic_config": {
                "profile": "solar_cover",
                "manual_override_enabled": True,
                "manual_override_minutes": 0,
                "drive_time_seconds": 45,
            },
        }
        orig_cache = dict(state.SCHEDULES_CACHE)
        orig_save = dynamic_engine.save_runtime_state
        try:
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE["hana-morning-guard-test"] = sched
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("hana-morning-guard-test", None)
            with state.SCHEDULER_CMD_LOCK:
                state.SCHEDULER_LAST_COMMANDED["cover.hana_cover"] = _time.time()
            dynamic_engine.save_runtime_state = lambda: None

            dynamic_engine.check_manual_override_event(
                "cover.hana_cover",
                {"state": "opening", "attributes": {"current_position": 91}},
                {"state": "open", "attributes": {"current_position": 97}},
            )
            rt = state.RUNTIME_STATE["hana-morning-guard-test"]
            self.assertEqual(rt["manual_overrides"], {})
            self.assertEqual(rt["virtual_positions"].get("cover.hana_cover"), 97.0)
        finally:
            dynamic_engine.save_runtime_state = orig_save
            with state.SCHEDULER_CMD_LOCK:
                state.SCHEDULER_LAST_COMMANDED.pop("cover.hana_cover", None)
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE.clear()
                state.SCHEDULES_CACHE.update(orig_cache)
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("hana-morning-guard-test", None)

    def test_manual_shading_ceiling_caps_active_shading_and_reopens_when_sun_clears(self):
        import state, dynamic_engine

        sched = {
            "id": "dining-ceiling-test",
            "enabled": True,
            "name": "Dining Ceiling Test",
            "entities": "cover.dining_cover",
            "use_dynamic_mode": True,
            "dynamic_config": {
                "profile": "solar_cover",
                "manual_override_enabled": True,
                "manual_override_minutes": 60,
                "manual_close_acts_as_ceiling": True,
                "movement_threshold": 10,
                "window_azimuth": 324,
                "fov_left": 90,
                "fov_right": 90,
                "min_sun_elevation": 6,
                "evening_hold_elevation": 15,
                "window_size": "small",
                "open_position": 100,
                "hysteresis_rules": [
                    {"id": "solar", "entity_id": "sensor.inverter_active_power", "direction": "above", "start_threshold": 2000, "stop_threshold": 400}
                ],
            },
        }
        calls = []
        orig_cache = dict(state.SCHEDULES_CACHE)
        orig_get_obj = dynamic_engine.get_entity_state_obj
        orig_get_float = dynamic_engine.get_entity_float
        orig_call = dynamic_engine.call_home_assistant_service
        orig_save = dynamic_engine.save_runtime_state
        try:
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE["dining-ceiling-test"] = sched
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("dining-ceiling-test", None)
            dynamic_engine.save_runtime_state = lambda: None
            dynamic_engine.call_home_assistant_service = lambda dom, svc, data, **kw: (calls.append((dom, svc, data)) or (True, {}))

            # 1) While actively shading (status == "tracking"), user manually closes blind 70% -> 35% -> sets ceiling
            rt = dynamic_engine.get_runtime_entry("dining-ceiling-test")
            rt["status"] = "tracking"
            dynamic_engine.check_manual_override_event(
                "cover.dining_cover",
                {"state": "open", "attributes": {"current_position": 70}},
                {"state": "open", "attributes": {"current_position": 35}},
            )
            self.assertEqual(rt["manual_overrides"], {})
            self.assertEqual(rt["manual_shade_ceilings"]["cover.dining_cover"]["ceiling"], 35.0)

            # 2) Active sun wants ~50% (diff=45/90 -> 50%) -> capped at 35%, so no move!
            dynamic_engine.get_entity_state_obj = lambda eid, force_refresh=False: (
                {"state": "above_horizon", "attributes": {"azimuth": 279.0, "elevation": 40.0, "rising": False}}
                if eid == "sun.sun"
                else {"state": "open", "attributes": {"current_position": 35}}
            )
            dynamic_engine.get_entity_float = lambda eid, default=None: 3000.0
            dynamic_engine.evaluate_dynamic_schedule("dining-ceiling-test", sched, force_run=False)
            self.assertEqual(calls, [])

            # 3) Sun moves closer to window center -> wants ~20% (diff=18/90 -> 20% < 35%) -> closes further to 20%!
            dynamic_engine.get_entity_state_obj = lambda eid, force_refresh=False: (
                {"state": "above_horizon", "attributes": {"azimuth": 306.0, "elevation": 40.0, "rising": False}}
                if eid == "sun.sun"
                else {"state": "open", "attributes": {"current_position": 35}}
            )
            dynamic_engine.evaluate_dynamic_schedule("dining-ceiling-test", sched, force_run=False)
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[-1][2]["position"], 20)

            # 4) Sun clears (inverter drops to 200W, daytime elev=40 > 15) -> opens to 100% and clears ceiling!
            dynamic_engine.get_entity_float = lambda eid, default=None: 200.0
            dynamic_engine.evaluate_dynamic_schedule("dining-ceiling-test", sched, force_run=False)
            self.assertEqual(len(calls), 2)
            self.assertEqual(calls[-1][2]["position"], 100)
            self.assertEqual(rt["manual_shade_ceilings"], {})

            # 5) Manual OPEN (35% -> 80%) triggers normal manual override pause
            rt["virtual_positions"]["cover.dining_cover"] = 35.0
            rt["last_commanded"].pop("cover.dining_cover", None)
            dynamic_engine.check_manual_override_event(
                "cover.dining_cover",
                {"state": "open", "attributes": {"current_position": 35}},
                {"state": "open", "attributes": {"current_position": 80}},
            )
            self.assertIn("cover.dining_cover", rt["manual_overrides"])

            # 6) Manual CLOSE while IDLE (status == "idle") triggers normal manual override (does NOT reopen on next poll)
            rt["manual_overrides"].clear()
            rt["manual_shade_ceilings"].clear()
            rt["status"] = "idle"
            rt["virtual_positions"]["cover.dining_cover"] = 100.0
            dynamic_engine.check_manual_override_event(
                "cover.dining_cover",
                {"state": "open", "attributes": {"current_position": 100}},
                {"state": "closed", "attributes": {"current_position": 0}},
            )
            self.assertIn("cover.dining_cover", rt["manual_overrides"])
            self.assertEqual(rt["manual_shade_ceilings"], {})
        finally:
            dynamic_engine.get_entity_state_obj = orig_get_obj
            dynamic_engine.get_entity_float = orig_get_float
            dynamic_engine.call_home_assistant_service = orig_call
            dynamic_engine.save_runtime_state = orig_save
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE.clear()
                state.SCHEDULES_CACHE.update(orig_cache)
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("dining-ceiling-test", None)

    def test_manual_reversal_during_drive_time_triggers_override(self):
        import time as _time
        import state, dynamic_engine

        sched = {
            "id": "kitchen-reversal-test",
            "enabled": True,
            "name": "Kitchen Reversal Test",
            "entities": "cover.kitchen_cover",
            "use_dynamic_mode": True,
            "dynamic_config": {
                "profile": "solar_cover",
                "manual_override_enabled": True,
                "manual_override_minutes": 60,
                "drive_time_seconds": 45,
            },
        }
        orig_cache = dict(state.SCHEDULES_CACHE)
        orig_save = dynamic_engine.save_runtime_state
        try:
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE["kitchen-reversal-test"] = sched
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("kitchen-reversal-test", None)
            dynamic_engine.save_runtime_state = lambda: None

            rt = dynamic_engine.get_runtime_entry("kitchen-reversal-test")
            rt["status"] = "idle"
            # Simulate record_commanded_entity pre-setting virtual_positions to target (78) while blind is still at 100
            rt["virtual_positions"]["cover.kitchen_cover"] = 78.0
            rt["last_commanded"]["cover.kitchen_cover"] = {"ts": _time.time(), "value": 78}

            # 0) Initial 'closing' event at pos=100 right after command -> MUST NOT trigger false override!
            dynamic_engine.check_manual_override_event(
                "cover.kitchen_cover",
                {"state": "open", "attributes": {"current_position": 100}},
                {"state": "closing", "attributes": {"current_position": 100}},
            )
            self.assertEqual(rt["manual_overrides"], {})

            # 1) Normal travel toward commanded 100% (17 -> 100) within 45s -> ignored, syncs virtual_positions
            rt["virtual_positions"]["cover.kitchen_cover"] = 100.0
            rt["last_commanded"]["cover.kitchen_cover"] = {"ts": _time.time(), "value": 100}
            dynamic_engine.check_manual_override_event(
                "cover.kitchen_cover",
                {"state": "opening", "attributes": {"current_position": 17}},
                {"state": "open", "attributes": {"current_position": 100}},
            )
            self.assertEqual(rt["manual_overrides"], {})
            self.assertEqual(rt["virtual_positions"]["cover.kitchen_cover"], 100.0)

            # 2) User immediately reverses blind (100 -> 45) still within 45s -> MUST trigger manual override!
            dynamic_engine.check_manual_override_event(
                "cover.kitchen_cover",
                {"state": "open", "attributes": {"current_position": 100}},
                {"state": "open", "attributes": {"current_position": 45}},
            )
            self.assertIn("cover.kitchen_cover", rt["manual_overrides"])
        finally:
            dynamic_engine.save_runtime_state = orig_save
            with state.CACHE_LOCK:
                state.SCHEDULES_CACHE.clear()
                state.SCHEDULES_CACHE.update(orig_cache)
            with state.RUNTIME_STATE_LOCK:
                state.RUNTIME_STATE.pop("kitchen-reversal-test", None)


if __name__ == "__main__":
    unittest.main()
