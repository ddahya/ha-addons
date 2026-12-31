"""Advance Scheduler Engine v2.0 entrypoint."""
import sys
import time
import threading
import traceback
from datetime import datetime, timezone

from waitress import serve

import state
from state import log
from storage import (
    is_valid_schedule_id,
    atomic_write_json,
    get_schedules_dir,
    load_runtime_state,
    load_persisted_timers,
    remove_persisted_deferred_guard,
)
from home_settings import load_home_settings, run_managed_sensors_loop
from ha_client import get_current_sun_attrs, seed_entity_state_cache, get_entity_state
from evaluators import (
    evaluate_numeric_operator,
    rule_eval,
    is_rule_edge_trigger,
    is_time_within_window,
    is_overnight_range,
    check_solar_elevation_crossing,
)
from dynamic_engine import check_dynamic_schedules
from time_engine import (
    find_triggers_for_schedule,
    check_startup_catchup,
    check_interval_schedules,
    run_pending_tasks,
)
from actions import restore_persisted_auto_off_timers, run_scheduled_action
from ws_bus import reload_schedules_cache, start_ha_websocket, restore_persisted_hold_timers
from routes import app


def restore_persisted_deferred_guards():
    """Restore non-expired deferred window/door guard actions after a reboot."""
    persisted = load_persisted_timers()
    guards = persisted.get("deferred_guards") or {}
    if not guards:
        return 0
    now_ts = time.time()
    restored = 0
    for target_eid, item in list(guards.items()):
        if not isinstance(item, dict):
            remove_persisted_deferred_guard(target_eid)
            continue
        enq_at = float(item.get("enqueued_at") or 0)
        if now_ts - enq_at > state.DEFERRED_GUARD_TTL_SECONDS:
            remove_persisted_deferred_guard(target_eid)
            continue
        guard_sensor = item.get("guard_sensor")
        op = item.get("operator", "==")
        allowed_val = str(item.get("allowed_state", "off")).lower()
        curr_val = get_entity_state(guard_sensor) if guard_sensor else ""
        if guard_sensor and curr_val not in ("", "unknown", "unavailable") and rule_eval(op, curr_val, allowed_val):
            log.info(f"🛡️ Startup Deferred Guard Cleared: '{guard_sensor}' is already '{curr_val}'. Executing deferred {item.get('which', 'start')} for '{target_eid}'.")
            remove_persisted_deferred_guard(target_eid)
            threading.Thread(
                target=run_scheduled_action,
                args=(
                    item["schedule_id"], item["details"], item.get("which", "start"), [target_eid],
                    "safety_guard_cleared_startup", f"Guard sensor {guard_sensor} was '{curr_val}' on startup",
                    None, item.get("service_override"), None, True
                ),
                daemon=True
            ).start()
            restored += 1
        else:
            with state.GUARD_QUEUE_LOCK:
                state.DEFERRED_GUARD_QUEUE[target_eid] = item
            restored += 1
    return restored


def restore_persisted_timers_async(max_wait_seconds=300.0, poll_interval=5.0):
    persisted = load_persisted_timers()
    if not persisted.get("hold_timers") and not persisted.get("auto_off_timers") and not persisted.get("deferred_guards"):
        return
    deadline = time.monotonic() + float(max_wait_seconds)
    while not state.ENTITY_CACHE_READY and state.SUPERVISOR_TOKEN and time.monotonic() < deadline:
        seed_entity_state_cache()
        if state.ENTITY_CACHE_READY:
            break
        time.sleep(min(float(poll_interval), max(0.0, deadline - time.monotonic())))
    try:
        h_cnt = restore_persisted_hold_timers()
        a_cnt = restore_persisted_auto_off_timers()
        g_cnt = restore_persisted_deferred_guards()
        if h_cnt or a_cnt or g_cnt:
            log.info(f"🔄 Startup recovery complete: restored {h_cnt} hold timer(s), {a_cnt} auto-off timer(s), and {g_cnt} deferred guard(s).")
    except Exception as e:
        log.error(f"Error restoring persisted timers on startup: {e}")


def start_server():
    print("🚀 [STARTUP] main.py v2.1 entrypoint reached, starting initialization...", flush=True)
    try:
        log.info("Starting Advance Scheduler Engine v2.1...")
        if state.SUPERVISOR_SOCKET_PATH:
            log.info(f"🔌 Supervisor API transport: Unix socket ({state.SUPERVISOR_SOCKET_PATH})")
        else:
            log.info("🔌 Supervisor API transport: TCP (http://supervisor)")
        configured_dir = get_schedules_dir()
        log.info(f"📂 Schedules directory active: '{configured_dir}'")
        load_runtime_state()
        load_home_settings()
        try:
            with state.SUN_LOCK:
                state.SUN_ATTRS = get_current_sun_attrs() or {}
                state.SUN_LAST_REFRESH_LOCAL_DATE = datetime.now(timezone.utc).astimezone().date()
                state.LIVE_SOLAR_ELEVATION = state.SUN_ATTRS.get("elevation")
        except Exception as e:
            log.warning(f"Could not load initial sun attributes: {e}")

        reload_schedules_cache()
        check_startup_catchup()

        threading.Thread(target=run_pending_tasks, daemon=True).start()
        threading.Thread(target=check_interval_schedules, daemon=True).start()
        threading.Thread(target=check_dynamic_schedules, daemon=True).start()
        threading.Thread(target=start_ha_websocket, daemon=True).start()
        threading.Thread(target=restore_persisted_timers_async, daemon=True).start()
        threading.Thread(target=run_managed_sensors_loop, daemon=True).start()

        log.info("Starting Flask server on port 5000...")
        serve(app, host="0.0.0.0", port=5000, threads=12)
    except Exception as err:
        print(f"❌ [CRITICAL STARTUP ERROR] Backend crashed: {err}", file=sys.stderr, flush=True)
        traceback.print_exc(file=sys.stderr)
        time.sleep(15)
        sys.exit(1)


if __name__ == "__main__":
    start_server()
