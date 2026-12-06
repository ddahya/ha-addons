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
)
from ha_client import get_current_sun_attrs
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
from ws_bus import reload_schedules_cache, start_ha_websocket
from routes import app


def start_server():
    print("🚀 [STARTUP] main.py v2.0 entrypoint reached, starting initialization...", flush=True)
    try:
        log.info("Starting Advance Scheduler Engine v2.0...")
        if state.SUPERVISOR_SOCKET_PATH:
            log.info(f"🔌 Supervisor API transport: Unix socket ({state.SUPERVISOR_SOCKET_PATH})")
        else:
            log.info("🔌 Supervisor API transport: TCP (http://supervisor)")
        configured_dir = get_schedules_dir()
        log.info(f"📂 Schedules directory active: '{configured_dir}'")
        load_runtime_state()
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

        log.info("Starting Flask server on port 5000...")
        serve(app, host="0.0.0.0", port=5000, threads=12)
    except Exception as err:
        print(f"❌ [CRITICAL STARTUP ERROR] Backend crashed: {err}", file=sys.stderr, flush=True)
        traceback.print_exc(file=sys.stderr)
        time.sleep(15)
        sys.exit(1)


if __name__ == "__main__":
    start_server()
