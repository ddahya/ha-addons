"""Atomic JSON storage for schedules, persistent runtime state, and execution traces."""
import os
import re
import json
import glob
import time
import uuid
import tempfile
import collections
from datetime import datetime, timezone

import state
from state import log

def is_valid_schedule_id(sid):
    if not isinstance(sid, str) or not sid or ".." in sid:
        return False
    return bool(state.VALID_SCHEDULE_ID_RE.match(sid))

def atomic_write_json(target_path, payload, indent=4):
    target_dir = os.path.dirname(target_path) or "."
    os.makedirs(target_dir, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp_", suffix=".json", dir=target_dir)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=indent, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        with state.FILE_WRITE_LOCK:
            os.replace(tmp_path, target_path)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass
        raise

def get_schedules_dir():
    target = None
    if os.path.exists(state.OPTIONS_FILE):
        try:
            with open(state.OPTIONS_FILE, "r") as f:
                options = json.load(f)
                val = options.get("schedule_file_path")
                if val and str(val).strip():
                    target = str(val).strip()
        except Exception as e:
            log.warning(f"Could not read options.json: {e}")
    if not target:
        target = os.environ.get("SCHEDULES_DIR", state.DEFAULT_DATA_DIR)
    target = target.rstrip("/\\") or state.DEFAULT_DATA_DIR
    try:
        os.makedirs(target, exist_ok=True)
        return target
    except Exception as e:
        log.warning(f"Cannot access or create configured schedules dir '{target}': {e}. Falling back to '{state.DEFAULT_DATA_DIR}'.")
        os.makedirs(state.DEFAULT_DATA_DIR, exist_ok=True)
        return state.DEFAULT_DATA_DIR

def get_traces_dir():
    schedules_dir = get_schedules_dir()
    parent_dir = os.path.dirname(schedules_dir) or "/data"
    traces_dir = os.path.join(parent_dir, "traces")
    try:
        os.makedirs(traces_dir, exist_ok=True)
        return traces_dir
    except Exception:
        fallback = "/data/traces"
        os.makedirs(fallback, exist_ok=True)
        return fallback

def get_state_file_path():
    schedules_dir = get_schedules_dir()
    parent_dir = os.path.dirname(schedules_dir) or "/data"
    state_dir = os.path.join(parent_dir, "state")
    try:
        os.makedirs(state_dir, exist_ok=True)
        return os.path.join(state_dir, "runtime_state.json")
    except Exception:
        fallback = "/data/state"
        os.makedirs(fallback, exist_ok=True)
        return os.path.join(fallback, "runtime_state.json")

def get_timers_file_path():
    schedules_dir = get_schedules_dir()
    parent_dir = os.path.dirname(schedules_dir) or "/data"
    state_dir = os.path.join(parent_dir, "state")
    try:
        os.makedirs(state_dir, exist_ok=True)
        return os.path.join(state_dir, "active_timers.json")
    except Exception:
        fallback = "/data/state"
        os.makedirs(fallback, exist_ok=True)
        return os.path.join(fallback, "active_timers.json")

def load_persisted_timers():
    with state.PERSISTED_TIMERS_LOCK:
        path = get_timers_file_path()
        default_data = {"hold_timers": {}, "auto_off_timers": {}, "deferred_guards": {}}
        if not os.path.exists(path):
            return default_data
        try:
            with open(path, "r", encoding="utf-8") as f:
                raw = json.load(f)
            if not isinstance(raw, dict):
                return default_data
            hold = raw.get("hold_timers")
            auto_off = raw.get("auto_off_timers")
            deferred = raw.get("deferred_guards")
            return {
                "hold_timers": hold if isinstance(hold, dict) else {},
                "auto_off_timers": auto_off if isinstance(auto_off, dict) else {},
                "deferred_guards": deferred if isinstance(deferred, dict) else {},
            }
        except Exception as e:
            log.warning(f"Could not load active_timers.json: {e}")
            return default_data

def save_persisted_timers(data):
    try:
        with state.PERSISTED_TIMERS_LOCK:
            path = get_timers_file_path()
            payload = {
                "hold_timers": data.get("hold_timers", {}) if isinstance(data, dict) else {},
                "auto_off_timers": data.get("auto_off_timers", {}) if isinstance(data, dict) else {},
                "deferred_guards": data.get("deferred_guards", {}) if isinstance(data, dict) else {},
            }
            atomic_write_json(path, payload, indent=2)
    except Exception as e:
        log.debug(f"Could not persist active_timers.json: {e}")

def upsert_persisted_deferred_guard(entity_id, entry):
    with state.PERSISTED_TIMERS_LOCK:
        data = load_persisted_timers()
        data["deferred_guards"][str(entity_id)] = entry
        save_persisted_timers(data)

def remove_persisted_deferred_guard(entity_id):
    with state.PERSISTED_TIMERS_LOCK:
        data = load_persisted_timers()
        if str(entity_id) in data["deferred_guards"]:
            data["deferred_guards"].pop(str(entity_id), None)
            save_persisted_timers(data)

def upsert_persisted_hold_timer(key_str, entry):
    with state.PERSISTED_TIMERS_LOCK:
        data = load_persisted_timers()
        data["hold_timers"][str(key_str)] = entry
        save_persisted_timers(data)

def remove_persisted_hold_timer(key_str):
    with state.PERSISTED_TIMERS_LOCK:
        data = load_persisted_timers()
        if str(key_str) in data["hold_timers"]:
            data["hold_timers"].pop(str(key_str), None)
            save_persisted_timers(data)

def upsert_persisted_auto_off_timer(schedule_id, entry):
    with state.PERSISTED_TIMERS_LOCK:
        data = load_persisted_timers()
        data["auto_off_timers"][str(schedule_id)] = entry
        save_persisted_timers(data)

def remove_persisted_auto_off_timer(schedule_id):
    with state.PERSISTED_TIMERS_LOCK:
        data = load_persisted_timers()
        if str(schedule_id) in data["auto_off_timers"]:
            data["auto_off_timers"].pop(str(schedule_id), None)
            save_persisted_timers(data)

def remove_persisted_timers_for_schedule(schedule_id):
    sid_str = str(schedule_id)
    with state.PERSISTED_TIMERS_LOCK:
        data = load_persisted_timers()
        changed = False
        if sid_str in data["auto_off_timers"]:
            data["auto_off_timers"].pop(sid_str, None)
            changed = True
        stale_hold_keys = [
            k for k, v in data["hold_timers"].items()
            if k.startswith(f"{sid_str}::") or (isinstance(v, dict) and str(v.get("schedule_id", "")) == sid_str)
        ]
        for k in stale_hold_keys:
            data["hold_timers"].pop(k, None)
            changed = True
        if changed:
            save_persisted_timers(data)

def load_schedules():
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    schedules = {}
    json_files = [f for f in glob.glob(os.path.join(schedules_dir, "*.json")) if os.path.isfile(f)]

    for file_path in json_files:
        try:
            with open(file_path, "r", encoding="utf-8") as f:
                item = json.load(f)
                if isinstance(item, dict):
                    sid = item.get("id") or os.path.splitext(os.path.basename(file_path))[0]
                    item["id"] = str(sid)
                    schedules[sid] = item
        except Exception as e:
            log.error(f"❌ Failed to parse schedule file '{file_path}': {e}. Skipping this file.")
    return schedules

def generate_schedule_slug(name_str, existing_ids=None, current_id=None):
    slug = re.sub(r"[^a-z0-9]+", "-", str(name_str or "schedule").lower()).strip("-")
    if not slug:
        slug = "schedule"
    if existing_ids is None:
        return slug
    candidate = slug
    counter = 2
    while candidate in existing_ids and candidate != current_id:
        candidate = f"{slug}-{counter}"
        counter += 1
    return candidate

def save_single_schedule(schedule_data, reload_cache=True):
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    sid = schedule_data["id"]
    if not is_valid_schedule_id(sid):
        raise ValueError(f"Invalid schedule id: {sid!r}")
    file_path = os.path.join(schedules_dir, f"{sid}.json")
    atomic_write_json(file_path, schedule_data, indent=4)
    if reload_cache:
        from ws_bus import reload_schedules_cache
        from ws_bus import reload_schedules_cache
    reload_schedules_cache()

def delete_single_schedule_file(sid):
    if not is_valid_schedule_id(sid):
        return False
    schedules_dir = get_schedules_dir()
    file_path = os.path.join(schedules_dir, f"{sid}.json")
    if os.path.exists(file_path):
        os.remove(file_path)
    trace_file = os.path.join(get_traces_dir(), f"{sid}.json")
    if os.path.exists(trace_file):
        try: os.remove(trace_file)
        except Exception: pass
    with state.TRACE_LOCK:
        state.TRACE_HISTORY.pop(sid, None)
    with state.RUNTIME_STATE_LOCK:
        state.RUNTIME_STATE.pop(sid, None)
        save_runtime_state()
    remove_persisted_timers_for_schedule(sid)
    from notifications import cancel_repeat_notification
    from ws_bus import reload_schedules_cache
    cancel_repeat_notification(sid)
    from ws_bus import reload_schedules_cache
    reload_schedules_cache()
    return True

def save_schedules(schedules_dict):
    for sid, data in schedules_dict.items():
        data["id"] = sid
        save_single_schedule(data, reload_cache=False)
    from ws_bus import reload_schedules_cache
    reload_schedules_cache()


def default_runtime_entry():
    return {
        "is_active": False,
        "virtual_positions": {},
        "last_commanded": {},
        "manual_overrides": {},
        "manual_shade_ceilings": {},
        "pending_start_since": None,
        "pending_stop_since": None,
        "last_calibration_ts": 0.0,
        "last_eval_ts": 0.0,
        "status": "idle",
        "target_display": "",
        "detail": "",
        "override_expires_utc": None,
        "active_notification_tag": None
    }

def get_runtime_entry(sid):
    with state.RUNTIME_STATE_LOCK:
        if sid not in state.RUNTIME_STATE or not isinstance(state.RUNTIME_STATE[sid], dict):
            state.RUNTIME_STATE[sid] = default_runtime_entry()
        else:
            for k, v in default_runtime_entry().items():
                if k not in state.RUNTIME_STATE[sid]:
                    state.RUNTIME_STATE[sid][k] = v
        return state.RUNTIME_STATE[sid]

def load_runtime_state():
    path = get_state_file_path()
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    with state.RUNTIME_STATE_LOCK:
                        state.RUNTIME_STATE = data
                    log.info(f"💾 Restored persistent runtime state for {len(data)} schedule(s).")
        except Exception as e:
            log.warning(f"Could not load runtime_state.json: {e}")

def save_runtime_state():
    try:
        path = get_state_file_path()
        with state.RUNTIME_STATE_LOCK:
            snapshot = json.loads(json.dumps(state.RUNTIME_STATE))
        atomic_write_json(path, snapshot, indent=2)
    except Exception as e:
        log.debug(f"Could not persist runtime_state.json: {e}")



class TraceRun:
    def __init__(self, schedule_id, schedule_name, trigger_type, trigger_description, which="start"):
        self.id = str(uuid.uuid4())
        self.schedule_id = schedule_id
        self.schedule_name = schedule_name
        self.timestamp = datetime.now(timezone.utc).isoformat()
        self.start_perf = time.perf_counter()
        self.trigger_type = trigger_type
        self.trigger_description = trigger_description
        self.which = which
        self.status = "running"
        self.summary = ""
        self.steps = []
        self.variables = {}

    def add_step(self, step_name, status, detail="", data=None):
        elapsed_ms = round((time.perf_counter() - self.start_perf) * 1000, 1)
        step_entry = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "elapsed_ms": elapsed_ms,
            "step": step_name,
            "status": status,
            "detail": detail,
        }
        if data is not None:
            step_entry["data"] = data
        self.steps.append(step_entry)

    def finish(self, status, summary="", persist=True):
        self.status = status
        self.summary = summary
        self.duration_ms = round((time.perf_counter() - self.start_perf) * 1000, 1)
        record = {
            "id": self.id,
            "schedule_id": self.schedule_id,
            "schedule_name": self.schedule_name,
            "timestamp": self.timestamp,
            "duration_ms": self.duration_ms,
            "trigger_type": self.trigger_type,
            "trigger_description": self.trigger_description,
            "which": self.which,
            "status": self.status,
            "summary": self.summary,
            "steps": self.steps,
            "variables": self.variables
        }
        with state.TRACE_LOCK:
            if self.schedule_id not in state.TRACE_HISTORY:
                state.TRACE_HISTORY[self.schedule_id] = collections.deque(maxlen=state.MAX_TRACES_PER_SCHEDULE)
            state.TRACE_HISTORY[self.schedule_id].appendleft(record)
            traces_list = list(state.TRACE_HISTORY[self.schedule_id])

        if persist and is_valid_schedule_id(self.schedule_id):
            try:
                trace_path = os.path.join(get_traces_dir(), f"{self.schedule_id}.json")
                atomic_write_json(trace_path, traces_list[:15], indent=2)
            except Exception as e:
                log.debug(f"Could not persist trace for {self.schedule_id}: {e}")
        return record

def get_traces_for_schedule(schedule_id):
    if not is_valid_schedule_id(schedule_id):
        return []
    with state.TRACE_LOCK:
        if schedule_id in state.TRACE_HISTORY:
            return list(state.TRACE_HISTORY[schedule_id])
    trace_path = os.path.join(get_traces_dir(), f"{schedule_id}.json")
    if os.path.exists(trace_path):
        try:
            with open(trace_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, list):
                    with state.TRACE_LOCK:
                        state.TRACE_HISTORY[schedule_id] = collections.deque(data, maxlen=state.MAX_TRACES_PER_SCHEDULE)
                    return data
        except Exception:
            pass
    return []

def clear_traces_for_schedule(schedule_id):
    if not is_valid_schedule_id(schedule_id):
        return
    with state.TRACE_LOCK:
        state.TRACE_HISTORY.pop(schedule_id, None)
    trace_path = os.path.join(get_traces_dir(), f"{schedule_id}.json")
    if os.path.exists(trace_path):
        try: os.remove(trace_path)
        except Exception: pass

