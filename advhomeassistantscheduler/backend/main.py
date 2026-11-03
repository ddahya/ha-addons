# scheduler_unified/backend/main.py
import sys
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(line_buffering=True)

import os
import json
import logging
import threading
import time
import uuid
import collections
import glob
import re
import random
import traceback
import websocket
from datetime import datetime, timedelta, timezone

import requests
from flask import Flask, jsonify, request, send_from_directory, abort, Response
from waitress import serve

# --- Logging Setup ---
LOG_LEVEL = logging.INFO
logging.basicConfig(
    level=LOG_LEVEL,
    format="%(asctime)s - %(levelname)s - %(message)s",
    stream=sys.stdout
)
log = logging.getLogger("scheduler_unified")

class MemoryLogHandler(logging.Handler):
    def __init__(self, capacity=300):
        super().__init__()
        self.buffer = collections.deque(maxlen=capacity)

    def emit(self, record):
        try:
            msg = self.format(record)
            self.buffer.append({
                "time": datetime.now().isoformat(),
                "level": record.levelname,
                "message": msg
            })
        except Exception:
            pass

log_memory_handler = MemoryLogHandler()
log_memory_handler.setFormatter(logging.Formatter("%(asctime)s - %(levelname)s - %(message)s"))
log.addHandler(log_memory_handler)

OPTIONS_FILE = "/data/options.json"
DEFAULT_DATA_DIR = "/data/schedules"
DEFAULT_LEGACY_FILE = "/data/schedules.json"
DEFERRED_GUARD_TTL_SECONDS = 12 * 3600
MAX_TRACES_PER_SCHEDULE = 25

def get_configured_path():
    if os.path.exists(OPTIONS_FILE):
        try:
            with open(OPTIONS_FILE, "r") as f:
                options = json.load(f)
                for k in (
                    "schedules_dir", "schedule_file_path", "schedule_file",
                    "schedules_path", "schedule_path", "storage_path",
                    "schedules_directory", "schedule_directory", "path"
                ):
                    val = options.get(k)
                    if val and str(val).strip():
                        return str(val).strip()
        except Exception as e:
            log.warning(f"Could not read options.json: {e}")
    return os.environ.get("SCHEDULE_FILE", DEFAULT_LEGACY_FILE)

def get_schedules_dir():
    cfg = get_configured_path()
    if cfg.endswith(".json") or (os.path.exists(cfg) and os.path.isfile(cfg)):
        base_dir = os.path.dirname(cfg)
        if not base_dir or base_dir == "/":
            return DEFAULT_DATA_DIR
        target = os.path.join(base_dir, "schedules")
    else:
        target = cfg.rstrip("/\\")
    
    try:
        os.makedirs(target, exist_ok=True)
        return target
    except Exception as e:
        log.warning(f"Cannot access or create configured schedules dir '{target}': {e}. Falling back to '{DEFAULT_DATA_DIR}'.")
        os.makedirs(DEFAULT_DATA_DIR, exist_ok=True)
        return DEFAULT_DATA_DIR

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

def get_legacy_schedule_file_path():
    cfg = get_configured_path()
    if os.path.exists(cfg) and os.path.isfile(cfg):
        return cfg
    if os.path.exists(cfg + ".migrated_bak") and os.path.isfile(cfg + ".migrated_bak"):
        return cfg + ".migrated_bak"
    schedules_dir = get_schedules_dir()
    parent_dir = os.path.dirname(schedules_dir)
    candidates = [
        os.path.join(parent_dir, "schedules.json"),
        os.path.join(schedules_dir, "schedules.json"),
        "/share/adv-scheduler/schedules.json",
        "/data/schedules.json"
    ]
    for c in candidates:
        if os.path.exists(c) and os.path.isfile(c):
            return c
        if os.path.exists(c + ".migrated_bak") and os.path.isfile(c + ".migrated_bak"):
            return c + ".migrated_bak"
    return DEFAULT_LEGACY_FILE

def migrate_legacy_storage_if_needed():
    try:
        legacy_file = get_legacy_schedule_file_path()
        schedules_dir = get_schedules_dir()
        os.makedirs(schedules_dir, exist_ok=True)
        if os.path.exists(legacy_file) and os.path.isfile(legacy_file) and os.path.getsize(legacy_file) > 0:
            log.info(f"📦 Found legacy schedule file at '{legacy_file}'. Starting migration to directory '{schedules_dir}'...")
            with open(legacy_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            count = 0
            if isinstance(data, dict):
                for sid, sched in data.items():
                    if isinstance(sched, dict):
                        sched["id"] = sid
                        file_path = os.path.join(schedules_dir, f"{sid}.json")
                        with open(file_path, "w", encoding="utf-8") as sf:
                            json.dump(sched, sf, indent=4, ensure_ascii=False)
                        count += 1
            elif isinstance(data, list):
                for item in data:
                    if isinstance(item, dict):
                        sid = item.get("id") or str(uuid.uuid4())
                        item["id"] = sid
                        file_path = os.path.join(schedules_dir, f"{sid}.json")
                        with open(file_path, "w", encoding="utf-8") as sf:
                            json.dump(item, sf, indent=4, ensure_ascii=False)
                        count += 1
            backup_path = legacy_file + ".migrated_bak"
            os.replace(legacy_file, backup_path)
            log.info(f"✅ Successfully migrated {count} schedules to '{schedules_dir}'. Archived legacy file to '{backup_path}'.")
    except Exception as e:
        log.warning(f"Legacy migration skipped or error: {e}")

def load_schedules():
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    schedules = {}
    json_files = [f for f in glob.glob(os.path.join(schedules_dir, "*.json")) if os.path.isfile(f) and not f.endswith("*.json")]
    
    if not json_files:
        try:
            legacy_file = get_legacy_schedule_file_path()
            backup_file = legacy_file + ".migrated_bak"
            file_to_read = legacy_file if (os.path.exists(legacy_file) and os.path.isfile(legacy_file)) else backup_file if (os.path.exists(backup_file) and os.path.isfile(backup_file)) else None
            if file_to_read and os.path.exists(file_to_read) and os.path.isfile(file_to_read) and os.path.getsize(file_to_read) > 0:
                log.info(f"Fail-safe: Loading schedules directly from legacy file '{file_to_read}'")
                with open(file_to_read, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        for sid, item in data.items():
                            if isinstance(item, dict): item["id"] = sid; schedules[sid] = item
                    elif isinstance(data, list):
                        for item in data:
                            if isinstance(item, dict):
                                sid = item.get("id") or str(uuid.uuid4())
                                item["id"] = sid; schedules[sid] = item
                return schedules
        except Exception as e:
            log.warning(f"Legacy read fallback skipped: {e}")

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
    file_path = os.path.join(schedules_dir, f"{sid}.json")
    temp_path = file_path + ".tmp"
    with open(temp_path, "w", encoding="utf-8") as f:
        json.dump(schedule_data, f, indent=4, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temp_path, file_path)
    if reload_cache:
        reload_schedules_cache()

def delete_single_schedule_file(sid):
    schedules_dir = get_schedules_dir()
    file_path = os.path.join(schedules_dir, f"{sid}.json")
    if os.path.exists(file_path):
        os.remove(file_path)
    trace_file = os.path.join(get_traces_dir(), f"{sid}.json")
    if os.path.exists(trace_file):
        try: os.remove(trace_file)
        except Exception: pass
    with TRACE_LOCK:
        TRACE_HISTORY.pop(sid, None)
    reload_schedules_cache()

def save_schedules(schedules_dict):
    for sid, data in schedules_dict.items():
        data["id"] = sid
        save_single_schedule(data, reload_cache=False)
    reload_schedules_cache()


# -------------------------------------------------------------
# EXECUTION TRACE RECORDER
# -------------------------------------------------------------
TRACE_HISTORY = {}
TRACE_LOCK = threading.RLock()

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
        with TRACE_LOCK:
            if self.schedule_id not in TRACE_HISTORY:
                TRACE_HISTORY[self.schedule_id] = collections.deque(maxlen=MAX_TRACES_PER_SCHEDULE)
            TRACE_HISTORY[self.schedule_id].appendleft(record)
            traces_list = list(TRACE_HISTORY[self.schedule_id])

        if persist:
            try:
                trace_path = os.path.join(get_traces_dir(), f"{self.schedule_id}.json")
                tmp_path = trace_path + ".tmp"
                with open(tmp_path, "w", encoding="utf-8") as f:
                    json.dump(traces_list[:15], f, indent=2, ensure_ascii=False)
                os.replace(tmp_path, trace_path)
            except Exception as e:
                log.debug(f"Could not persist trace for {self.schedule_id}: {e}")
        return record

def get_traces_for_schedule(schedule_id):
    with TRACE_LOCK:
        if schedule_id in TRACE_HISTORY:
            return list(TRACE_HISTORY[schedule_id])
    trace_path = os.path.join(get_traces_dir(), f"{schedule_id}.json")
    if os.path.exists(trace_path):
        try:
            with open(trace_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, list):
                    with TRACE_LOCK:
                        TRACE_HISTORY[schedule_id] = collections.deque(data, maxlen=MAX_TRACES_PER_SCHEDULE)
                    return data
        except Exception:
            pass
    return []

def clear_traces_for_schedule(schedule_id):
    with TRACE_LOCK:
        TRACE_HISTORY.pop(schedule_id, None)
    trace_path = os.path.join(get_traces_dir(), f"{schedule_id}.json")
    if os.path.exists(trace_path):
        try: os.remove(trace_path)
        except Exception: pass


# -------------------------------------------------------------
# HA UTILITIES & EVENT BUS
# -------------------------------------------------------------
SUPERVISOR_TOKEN = os.environ.get("SUPERVISOR_TOKEN")
HA_BASE_URL = "http://supervisor/core/api"
HA_HEADERS = {"Authorization": f"Bearer {SUPERVISOR_TOKEN}" if SUPERVISOR_TOKEN else "", "content-type": "application/json"}

LAST_CHECK_UTC = datetime.now(timezone.utc) - timedelta(minutes=1)
LAST_EXECUTED_MINUTE = None
SUN_ATTRS = {}
LIVE_SOLAR_ELEVATION = None
SUN_LOCK = threading.RLock()
SUN_LAST_REFRESH_LOCAL_DATE = None
WARNED_TRIGGERS = set()

ha_ws = None
ha_ws_id = 1
ha_subscriptions = {}
event_buffers = {}

SCHEDULES_CACHE = {}
CACHE_LOCK = threading.RLock()

LAST_TRIGGERED_TIMESTAMPS = {}
COOLDOWN_LOCK = threading.RLock()

LAST_INTERVAL_RUN = {}
INTERVAL_LOCK = threading.RLock()

ACTIVE_AUTO_OFF_TIMERS = {}
TIMER_LOCK = threading.RLock()

DEFERRED_GUARD_QUEUE = {}
GUARD_QUEUE_LOCK = threading.RLock()

PENDING_TRIGGER_TIMERS = {}
PENDING_TRIGGER_LOCK = threading.RLock()

SOLAR_ELEVATION_FIRED_TODAY = set()
SOLAR_ELEVATION_LOCK = threading.RLock()

RESOLVED_WORKDAY_CACHE = {}
WARNED_WORKDAY_SENSORS = set()

# Persistent condition rule state tracker (survives decimal sensor jitter)
CONDITION_MET_SINCE = {}
CONDITION_MET_LOCK = threading.RLock()

UI_BUILD_DIR = "/app/frontend"
app = Flask(__name__, static_folder=UI_BUILD_DIR, static_url_path="")


def get_entity_state_obj(entity_id):
    if not SUPERVISOR_TOKEN or not entity_id: return None
    try:
        resp = requests.get(f"{HA_BASE_URL}/states/{entity_id}", headers=HA_HEADERS, timeout=5)
        if resp.status_code == 200:
            return resp.json()
    except Exception: pass
    return None

def get_entity_state(entity_id):
    obj = get_entity_state_obj(entity_id)
    if obj:
        return str(obj.get("state", "")).lower()
    return ""

def is_subset(sub, superset):
    if isinstance(sub, dict) and isinstance(superset, dict):
        return all(k in superset and is_subset(sub[k], superset[k]) for k in sub)
    if isinstance(sub, list) and isinstance(superset, list): return sub == superset
    return sub == superset

def evaluate_numeric_operator(operator, current_state_str, target_state_str):
    try:
        cur_match = re.search(r"[-+]?(?:\d*\.\d+|\d+)", str(current_state_str))
        tgt_match = re.search(r"[-+]?(?:\d*\.\d+|\d+)", str(target_state_str))
        if cur_match and tgt_match:
            cur_f = float(cur_match.group())
            tgt_f = float(tgt_match.group())
            if operator == "<": return cur_f < tgt_f
            if operator == ">": return cur_f > tgt_f
    except (ValueError, TypeError):
        pass
    return str(current_state_str).strip().lower() == str(target_state_str).strip().lower()

def rule_eval(operator, val_str, target_str):
    if operator == "==":
        return str(val_str).strip().lower() == str(target_str).strip().lower()
    elif operator == "!=":
        return str(val_str).strip().lower() != str(target_str).strip().lower()
    elif operator in ("<", ">"):
        return evaluate_numeric_operator(operator, val_str, target_str)
    return False

def is_rule_edge_trigger(rule, old_state_val, new_state_val):
    operator = rule.get("operator", "==")
    target_val = str(rule.get("to_state", "")).strip().lower()
    from_val = str(rule.get("from_state", "")).strip().lower() if rule.get("from_state") else None

    new_match = rule_eval(operator, new_state_val, target_val)
    if not new_match: return False

    if from_val:
        return str(old_state_val).strip().lower() == from_val
    else:
        old_match = rule_eval(operator, old_state_val, target_val)
        return not old_match

def is_within_date_range(sched, target_dt_local):
    if not sched.get("enable_date_range"):
        return True
    try:
        sd_str = sched.get("start_date")
        ed_str = sched.get("end_date")
        if not sd_str or not ed_str:
            return True
        sd = datetime.strptime(sd_str, "%Y-%m-%d").date()
        ed = datetime.strptime(ed_str, "%Y-%m-%d").date()
        return sd <= target_dt_local.date() <= ed
    except Exception:
        return False

def is_time_within_window(now_local, start_time_str, end_time_str):
    if not start_time_str or not end_time_str:
        return True
    try:
        curr_hm = now_local.strftime("%H:%M")
        s_hm = start_time_str[:5]
        e_hm = end_time_str[:5]
        if s_hm <= e_hm:
            return s_hm <= curr_hm <= e_hm
        else:
            return curr_hm >= s_hm or curr_hm <= e_hm
    except Exception:
        return True

def is_overnight_range(start_time_str, end_time_str):
    if not start_time_str or not end_time_str:
        return False
    try:
        sh, sm = map(int, start_time_str[:5].split(":"))
        eh, em = map(int, end_time_str[:5].split(":"))
        return (eh, em) <= (sh, sm)
    except Exception:
        return False

def has_valid_solar_elevation(obj):
    if not isinstance(obj, dict): return False
    val = obj.get("solar_elevation")
    if val is None or val == "":
        return False
    try:
        float(val)
        return True
    except (ValueError, TypeError):
        return False

def has_valid_end_solar_elevation(obj):
    if not isinstance(obj, dict): return False
    val = obj.get("end_solar_elevation")
    if val is None or val == "":
        return False
    try:
        float(val)
        return True
    except (ValueError, TypeError):
        return False

def check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, target_elev, sun_event="sunset"):
    try:
        old_f = float(old_elev)
        new_f = float(new_elev)
        tgt_f = float(target_elev)
    except (ValueError, TypeError):
        return False

    if sun_event == "sunrise":
        if new_rising is False and old_rising is False:
            return False
        return old_f < tgt_f <= new_f
    else:
        if new_rising is True and old_rising is True:
            return False
        return old_f > tgt_f >= new_f

def evaluate_calendar_rules(calendar_rules, calendar_logic="or", fallback_calendar=None, trace=None):
    if calendar_rules and len(calendar_rules) > 0:
        results = []
        details_log = []
        for rule in calendar_rules:
            eid = rule.get("entity_id")
            tgt = str(rule.get("target_state", "on")).strip().lower()
            if not eid:
                continue
            curr = get_entity_state(eid)
            matched = (curr == tgt)
            results.append(matched)
            details_log.append(f"{eid}=='{tgt}' (actual: '{curr}') -> {'PASS' if matched else 'FAIL'}")
        if not results:
            return True
        final_ok = all(results) if calendar_logic == "and" else any(results)
        if trace:
            trace.add_step(f"Calendar Rules ({calendar_logic.upper()})", "pass" if final_ok else "fail", "; ".join(details_log))
        return final_ok

    if fallback_calendar:
        curr = get_entity_state(fallback_calendar)
        final_ok = (curr == "on")
        if trace:
            trace.add_step("Calendar Check", "pass" if final_ok else "fail", f"{fallback_calendar}=='on' (actual: '{curr}')")
        return final_ok
    return True

def evaluate_condition_rules(condition_rules, condition_logic="and", trace=None):
    if not condition_rules or len(condition_rules) == 0:
        return True
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()
    now_ts = time.time()
    results = []
    details_log = []

    for rule in condition_rules:
        cond_type = rule.get("condition_type", "entity")
        
        # 1. Visual Time Window Condition
        if cond_type == "time_window" or ("start_time" in rule and "end_time" in rule and not rule.get("entity_id")):
            s_time = rule.get("start_time", "00:00")
            e_time = rule.get("end_time", "23:59")
            matched = is_time_within_window(now_local, s_time, e_time)
            results.append(matched)
            curr_str = now_local.strftime("%H:%M")
            details_log.append(f"Time Window {s_time}..{e_time} (now: {curr_str}) -> {'PASS' if matched else 'FAIL'}")
            continue

        # 2. Entity State / Numeric Condition
        eid = rule.get("entity_id")
        if not eid:
            continue
        op = rule.get("operator", "==")
        target_val = str(rule.get("to_state", "")).strip().lower()
        dur_sec = float(rule.get("duration_seconds") or 0)
        state_obj = get_entity_state_obj(eid)
        if not state_obj:
            results.append(False)
            details_log.append(f"{eid} state unavailable -> FAIL")
            continue
        curr_val = str(state_obj.get("state", "")).lower()
        matched = rule_eval(op, curr_val, target_val)

        elapsed_info = ""
        # Continuous condition hold evaluation
        rule_key = (eid, op, target_val)
        if matched:
            with CONDITION_MET_LOCK:
                if rule_key not in CONDITION_MET_SINCE:
                    # Initialize start of condition truth period
                    CONDITION_MET_SINCE[rule_key] = now_ts
                first_true_ts = CONDITION_MET_SINCE[rule_key]

            if dur_sec > 0:
                # Calculate elapsed time from persistent memory tracker
                elapsed = now_ts - first_true_ts
                elapsed_info = f" [held {elapsed:.0f}s / {dur_sec:.0f}s]"
                if elapsed < dur_sec:
                    matched = False
        else:
            with CONDITION_MET_LOCK:
                CONDITION_MET_SINCE.pop(rule_key, None)

        results.append(matched)
        details_log.append(f"{eid} {op} '{target_val}' (actual: '{curr_val}'{elapsed_info}) -> {'PASS' if matched else 'FAIL'}")

    if not results:
        return True
    final_ok = all(results) if condition_logic == "and" else any(results)
    if trace:
        trace.add_step(f"Execution Conditions ({condition_logic.upper()})", "pass" if final_ok else "fail", "; ".join(details_log))
    return final_ok

def resolve_workday_sensor(configured_sensor=None):
    key = configured_sensor or "__default__"
    if key in RESOLVED_WORKDAY_CACHE:
        return RESOLVED_WORKDAY_CACHE[key]

    candidates = []
    if configured_sensor:
        candidates.append(configured_sensor)
    candidates.extend(["binary_sensor.workday_sensor", "binary_sensor.workday"])

    for cand in candidates:
        state = get_entity_state(cand)
        if state:
            if configured_sensor and cand != configured_sensor and configured_sensor not in WARNED_WORKDAY_SENSORS:
                log.info(f"ℹ️ Workday sensor '{configured_sensor}' auto-resolved to '{cand}'.")
                WARNED_WORKDAY_SENSORS.add(configured_sensor)
            RESOLVED_WORKDAY_CACHE[key] = cand
            return cand

    if SUPERVISOR_TOKEN:
        try:
            resp = requests.get(f"{HA_BASE_URL}/states", headers=HA_HEADERS, timeout=5)
            if resp.status_code == 200:
                for item in resp.json():
                    eid = item.get("entity_id", "")
                    if eid.startswith("binary_sensor.") and "workday" in eid:
                        if (configured_sensor or "binary_sensor.workday") not in WARNED_WORKDAY_SENSORS:
                            log.info(f"ℹ️ Discovered workday sensor '{eid}' in Home Assistant.")
                            WARNED_WORKDAY_SENSORS.add(configured_sensor or "binary_sensor.workday")
                        RESOLVED_WORKDAY_CACHE[key] = eid
                        return eid
        except Exception:
            pass

    resolved = configured_sensor or "binary_sensor.workday"
    RESOLVED_WORKDAY_CACHE[key] = resolved
    return resolved

def evaluate_workday_and_calendar_filters(sched, cond_override=None, target_dt=None, trace=None, check_runtime_conditions=True):
    source = cond_override if cond_override else sched
    if not target_dt:
        target_dt = datetime.now(timezone.utc).astimezone()

    if cond_override and "enable_condition_workday" in cond_override:
        workday_rules_enabled = bool(cond_override.get("enable_condition_workday", True))
    else:
        explicit_toggle = source.get("enable_workday_rules")
        if explicit_toggle is not None:
            workday_rules_enabled = bool(explicit_toggle)
        else:
            has_restrictions = (
                source.get("workday_rule_workdays") is False
                or source.get("workday_rule_weekends") is False
                or source.get("workday_rule_holidays") is False
            )
            workday_rules_enabled = has_restrictions or bool(source.get("workday_sensor"))

    if workday_rules_enabled:
        workdays_allowed = source.get("workday_rule_workdays", True)
        weekends_allowed = source.get("workday_rule_weekends", True)
        holidays_allowed = source.get("workday_rule_holidays", True)
        raw_workday_sensor = source.get("workday_sensor") or sched.get("workday_sensor")
        workday_sensor = resolve_workday_sensor(raw_workday_sensor)
        
        day_idx = target_dt.weekday()
        is_weekend_day = day_idx in (5, 6)

        if is_weekend_day and not weekends_allowed:
            if trace: trace.add_step("Workday / Weekend Filter", "fail", f"Today ({target_dt.strftime('%A')}) is a weekend and weekends are disallowed.")
            return False
        if not is_weekend_day and not workdays_allowed:
            if trace: trace.add_step("Workday / Weekend Filter", "fail", f"Today ({target_dt.strftime('%A')}) is a weekday and workdays are disallowed.")
            return False

        current_workday_state = get_entity_state(workday_sensor)
        if current_workday_state:
            if not is_weekend_day and current_workday_state == "off" and not holidays_allowed:
                if trace: trace.add_step("Public Holiday Filter", "fail", f"{workday_sensor} is 'off' on a weekday (Public Holiday) and holidays are disallowed.")
                return False
            if is_weekend_day and not weekends_allowed and current_workday_state == "off":
                if trace: trace.add_step("Workday / Weekend Filter", "fail", f"{workday_sensor} is 'off' on weekend.")
                return False

        if trace:
            trace.add_step("Workday & Holiday Check", "pass", f"Day={target_dt.strftime('%a')}, {workday_sensor}='{current_workday_state or 'n/a'}'")

    calendar_active = source.get("enable_condition_calendar", True) if cond_override else True
    if calendar_active:
        cal_rules = source.get("calendar_rules") or []
        cal_logic = source.get("calendar_logic", "or")
        legacy_cal = source.get("calendar_entity") or sched.get("calendar_entity")
        if not evaluate_calendar_rules(cal_rules, cal_logic, legacy_cal, trace=trace):
            return False

    if check_runtime_conditions:
        cond_rules = source.get("condition_rules") or []
        cond_logic = source.get("condition_logic", "and")
        if cond_rules:
            if not evaluate_condition_rules(cond_rules, cond_logic, trace=trace):
                return False

        branch_tpl = source.get("condition_template")
        if branch_tpl and str(branch_tpl).strip():
            if not evaluate_ha_template(str(branch_tpl).strip()):
                if trace: trace.add_step("Branch Template Condition", "fail", str(branch_tpl))
                return False
            elif trace:
                trace.add_step("Branch Template Condition", "pass", str(branch_tpl))

    return True

def evaluate_cooldown_rate_limit(schedule_id, sched, trace=None):
    cooldown_sec = sched.get("cooldown_seconds")
    if not cooldown_sec or not isinstance(cooldown_sec, (int, float)) or cooldown_sec <= 0:
        return True

    now_time = time.time()
    with COOLDOWN_LOCK:
        last_time = LAST_TRIGGERED_TIMESTAMPS.get(schedule_id, 0)
        elapsed = now_time - last_time
        if elapsed < cooldown_sec:
            if trace:
                trace.add_step("Cooldown Throttle", "fail", f"Triggered {elapsed:.1f}s ago (cooldown is {cooldown_sec}s).")
            return False
        LAST_TRIGGERED_TIMESTAMPS[schedule_id] = now_time

    if trace:
        trace.add_step("Cooldown Throttle", "pass", f"Cooldown ({cooldown_sec}s) clear.")
    return True


# -------------------------------------------------------------
# AI VISION & SERVICE CALLS
# -------------------------------------------------------------
def evaluate_ha_template_str(template_string: str, extra_vars: dict = None) -> str:
    if not SUPERVISOR_TOKEN or not template_string:
        return str(template_string or "")
    rendered_input = str(template_string)
    if extra_vars:
        for k, v in extra_vars.items():
            rendered_input = re.sub(r"\{\{\s*" + re.escape(k) + r"\s*\}\}", str(v), rendered_input)
    if "{{" not in rendered_input and "{%" not in rendered_input:
        return rendered_input
    try:
        resp = requests.post(f"{HA_BASE_URL}/template", headers=HA_HEADERS, json={"template": rendered_input}, timeout=10)
        if resp.status_code == 200:
            return resp.text.strip()
    except Exception:
        pass
    return rendered_input

def evaluate_ha_template(template_string: str, extra_vars: dict = None) -> bool:
    rendered = evaluate_ha_template_str(template_string, extra_vars=extra_vars)
    return rendered.strip().lower() in ("true", "on", "1", "yes")

def call_home_assistant_service(domain, service, data=None, return_response=False, trace=None, silent=False):
    if not SUPERVISOR_TOKEN:
        if trace: trace.add_step(f"Service {domain}.{service}", "error", "Missing SUPERVISOR_TOKEN")
        return False, None

    url = f"{HA_BASE_URL}/services/{domain}/{service}"
    if return_response:
        url += "?return_response"

    payload = data.copy() if data else {}
    if not silent:
        log.debug(f"Sending service call {domain}.{service} (return_response={return_response}) with payload: {json.dumps(payload)}")

    try:
        resp = requests.post(url, headers=HA_HEADERS, json=payload, timeout=45 if return_response else 15)
        resp.raise_for_status()
        resp_json = None
        try: resp_json = resp.json()
        except Exception: resp_json = None

        service_resp = None
        if isinstance(resp_json, dict) and "service_response" in resp_json:
            service_resp = resp_json["service_response"]
        elif isinstance(resp_json, dict):
            service_resp = resp_json

        if trace:
            trace.add_step(
                f"Service Call: {domain}.{service}",
                "pass",
                f"Target: {payload.get('entity_id', 'service-level')}",
                data={"payload": payload, "service_response": service_resp} if service_resp else {"payload": payload}
            )
        return True, service_resp
    except requests.RequestException as e:
        err_detail = str(e)
        try:
            if e.response is not None and e.response.text:
                err_detail = f"{e} - {e.response.text}"
        except Exception:
            pass
        log.error(f"Error calling service {domain}.{service}: {err_detail}")
        if trace:
            trace.add_step(f"Service Call: {domain}.{service}", "error", err_detail, data={"payload": payload})
        return False, None

def wait_for_fresh_entity_update(entity_id, baseline_dt_utc, timeout_sec=3.0, trace=None):
    if not entity_id or not timeout_sec or float(timeout_sec) <= 0:
        return True
    timeout_f = min(float(timeout_sec), 30.0)
    deadline = time.time() + timeout_f
    while time.time() < deadline:
        obj = get_entity_state_obj(entity_id)
        if obj:
            lu_str = obj.get("last_updated") or obj.get("last_changed")
            if lu_str:
                try:
                    lu_dt = datetime.fromisoformat(lu_str.replace("Z", "+00:00"))
                    if lu_dt > baseline_dt_utc:
                        if trace: trace.add_step("Image Freshness Check", "pass", f"'{entity_id}' updated at {lu_str} (> trigger time).")
                        return True
                except Exception:
                    pass
        time.sleep(0.35)

    if trace:
        trace.add_step("Image Freshness Check", "warn", f"Timeout ({timeout_f}s) waiting for '{entity_id}' to update; continuing anyway.")
    return False

def extract_ai_text_and_title(service_resp):
    if not isinstance(service_resp, dict):
        return str(service_resp or ""), ""
    text = ""
    title = str(service_resp.get("title") or "")
    if "response_text" in service_resp:
        text = str(service_resp["response_text"])
    elif "data" in service_resp:
        data_val = service_resp["data"]
        if isinstance(data_val, dict):
            text = str(data_val.get("text") or data_val.get("description") or data_val.get("message") or json.dumps(data_val))
            if not title and "title" in data_val:
                title = str(data_val["title"])
        else:
            text = str(data_val)
    elif "text" in service_resp:
        text = str(service_resp["text"])
    elif "response" in service_resp and isinstance(service_resp["response"], dict):
        speech = service_resp["response"].get("speech", {}).get("plain", {}).get("speech")
        if speech: text = str(speech)

    if not text:
        text = json.dumps(service_resp)
    return text.strip(), title.strip()

def execute_ai_vision_analysis(ai_config: dict, trigger_dt_utc: datetime, trace: TraceRun = None) -> dict:
    result_vars = {
        "ai_response": "",
        "ai_title": "",
        "response.response_text": "",
        "response.title": "",
        "response.data": "",
        "ai_suppressed": False
    }
    if not ai_config or not ai_config.get("enabled"):
        return result_vars

    provider_type = ai_config.get("provider_type", "ai_task")
    source_entity = (ai_config.get("image_entity") or "").strip()
    prompt = (ai_config.get("prompt") or "Describe any people, animals, or vehicles in this image.").strip()
    wait_fresh_sec = float(ai_config.get("wait_for_fresh_image_sec") or 0)
    pre_delay_sec = float(ai_config.get("pre_delay_sec") or 0)

    if pre_delay_sec > 0:
        if trace: trace.add_step("AI Pre-Delay", "info", f"Pausing {pre_delay_sec}s before image capture")
        time.sleep(min(pre_delay_sec, 30.0))

    if source_entity and wait_fresh_sec > 0:
        wait_for_fresh_entity_update(source_entity, trigger_dt_utc, timeout_sec=wait_fresh_sec, trace=trace)

    domain = "ai_task"
    service = "generate_data"
    payload = {}

    if provider_type == "ai_task":
        domain = "ai_task"
        service = "generate_data"
        payload = {
            "task_name": ai_config.get("task_name") or "camera_motion_analysis",
            "instructions": prompt
        }
        if ai_config.get("ai_task_entity"):
            payload["entity_id"] = ai_config["ai_task_entity"].strip()
        if source_entity:
            ent_domain = source_entity.split(".")[0]
            payload["attachments"] = [{
                "media_content_id": f"media-source://{ent_domain}/{source_entity}",
                "media_content_type": "image/jpeg"
            }]
    elif provider_type == "llmvision":
        domain = "llmvision"
        service = ai_config.get("llmvision_service") or "image_analyzer"
        payload = {
            "message": prompt,
            "remember": bool(ai_config.get("remember", False)),
            "include_filename": False,
            "target_width": int(ai_config.get("target_width") or 1280),
            "max_tokens": int(ai_config.get("max_tokens") or 150),
            "generate_title": bool(ai_config.get("generate_title", True)),
            "expose_images": bool(ai_config.get("expose_images", False)),
        }
        if ai_config.get("provider"):
            payload["provider"] = ai_config["provider"].strip()
        if ai_config.get("model"):
            payload["model"] = ai_config["model"].strip()
        if source_entity:
            payload["image_entity"] = [source_entity]
    elif provider_type == "google_genai":
        domain = "google_generative_ai_conversation"
        service = "generate_content"
        payload = {"prompt": prompt}
        if ai_config.get("image_filename"):
            payload["filenames"] = [ai_config["image_filename"].strip()]
    elif provider_type == "custom":
        custom_svc = (ai_config.get("custom_service") or "ai_task.generate_data").strip()
        if "." in custom_svc:
            domain, service = custom_svc.split(".", 1)
        if ai_config.get("custom_payload"):
            try: payload = json.loads(ai_config["custom_payload"])
            except Exception: payload = {}

    if ai_config.get("extra_payload_json"):
        try:
            extra_obj = json.loads(ai_config["extra_payload_json"])
            if isinstance(extra_obj, dict): payload.update(extra_obj)
        except Exception: pass

    ok, svc_resp = call_home_assistant_service(domain, service, payload, return_response=True, trace=trace)
    if ok and svc_resp:
        ai_text, ai_title = extract_ai_text_and_title(svc_resp)
        result_vars["ai_response"] = ai_text
        result_vars["ai_title"] = ai_title
        result_vars["response.response_text"] = ai_text
        result_vars["response.title"] = ai_title
        result_vars["response.data"] = ai_text

        suppress_phrase = (ai_config.get("suppress_if_contains") or "").strip()
        if suppress_phrase and suppress_phrase.lower() in ai_text.lower():
            result_vars["ai_suppressed"] = True
            if trace:
                trace.add_step("AI False-Alarm Filter", "warn", f"AI response matched suppression phrase '{suppress_phrase}'. Notification suppressed.", data={"ai_response": ai_text})
        else:
            if trace:
                trace.add_step("AI Analysis Complete", "pass", ai_text, data={"title": ai_title, "response": ai_text})

    return result_vars

def dispatch_notification(notif_config: dict, schedule_name: str, context_vars: dict, trace: TraceRun = None):
    if not notif_config or not notif_config.get("enabled"):
        return
    if context_vars.get("ai_suppressed"):
        log.info(f"🔕 Skipping notification for '{schedule_name}' because AI marked event as suppressed/false alarm.")
        return

    notify_service_full = (notif_config.get("service") or "notify.notify").strip()
    if "." not in notify_service_full:
        notify_service_full = f"notify.{notify_service_full}"
    domain, service = notify_service_full.split(".", 1)

    now_local = datetime.now(timezone.utc).astimezone()
    template_vars = {
        "schedule_name": schedule_name,
        "timestamp": now_local.strftime("%-I:%M %p (%d-%m-%y)"),
        **context_vars
    }

    raw_title = notif_config.get("title") or context_vars.get("ai_title") or schedule_name
    raw_message = notif_config.get("message") or context_vars.get("ai_response") or f"Schedule '{schedule_name}' executed at {template_vars['timestamp']}."

    rendered_title = evaluate_ha_template_str(raw_title, extra_vars=template_vars)
    rendered_message = evaluate_ha_template_str(raw_message, extra_vars=template_vars)

    payload = {
        "title": rendered_title,
        "message": rendered_message
    }
    data_obj = {}
    image_entity = (notif_config.get("image_entity") or "").strip()
    if image_entity:
        if image_entity.startswith("camera."): data_obj["image"] = f"/api/camera_proxy/{image_entity}"
        elif image_entity.startswith("image."): data_obj["image"] = f"/api/image_proxy/{image_entity}"
        else: data_obj["image"] = image_entity

    if notif_config.get("click_url"):
        data_obj["url"] = notif_config["click_url"].strip()
        data_obj["clickAction"] = notif_config["click_url"].strip()

    if notif_config.get("custom_data_json"):
        try:
            extra_data = json.loads(notif_config["custom_data_json"])
            if isinstance(extra_data, dict): data_obj.update(extra_data)
        except Exception: pass

    if data_obj: payload["data"] = data_obj
    call_home_assistant_service(domain, service, payload, return_response=False, trace=trace)


# -------------------------------------------------------------
# WEBSOCKET EVENT BUS & INTERVAL ENGINE
# -------------------------------------------------------------
def start_ha_websocket():
    global ha_ws, ha_ws_id, ha_subscriptions, SUN_ATTRS, LIVE_SOLAR_ELEVATION
    if not SUPERVISOR_TOKEN: return

    ws_url = HA_BASE_URL.replace("http://", "ws://").replace("https://", "wss://").replace("/core/api", "/core/websocket")
    was_connected = False
    reconnect_attempts = 0

    def on_message(ws, message):
        nonlocal was_connected, reconnect_attempts
        try:
            data = json.loads(message)
            if data.get("type") == "auth_required":
                ws.send(json.dumps({"type": "auth", "access_token": SUPERVISOR_TOKEN}))
            elif data.get("type") == "auth_ok":
                was_connected = True
                reconnect_attempts = 0
                ha_subscriptions.clear()
                log.info("✅ Event Bus connected successfully.")
                for evt_type in list(event_buffers.keys()):
                    _do_subscribe(ws, evt_type)
            elif data.get("type") == "event":
                event_data_full = data.get("event", {})
                evt_type = event_data_full.get("event_type")
                evt_data_payload = event_data_full.get("data", {})

                if evt_type in event_buffers:
                    event_buffers[evt_type].append({ "id": str(uuid.uuid4()), "time": datetime.now().isoformat(), "data": event_data_full })

                now_utc = datetime.now(timezone.utc)
                now_local = now_utc.astimezone()
                today_code = now_local.strftime("%a").lower()
                today_str = now_local.date().isoformat()

                if evt_type == "state_changed":
                    evt_entity = evt_data_payload.get("entity_id")
                    new_state_obj = evt_data_payload.get("new_state")

                    # Deferred Safety Guard Resolution
                    if new_state_obj:
                        new_state_val = str(new_state_obj.get("state", "")).lower() if isinstance(new_state_obj, dict) else str(new_state_obj).lower()
                        now_ts = time.time()

                        with GUARD_QUEUE_LOCK:
                            expired_targets = [
                                tid for tid, item in DEFERRED_GUARD_QUEUE.items()
                                if now_ts - item.get("enqueued_at", now_ts) > DEFERRED_GUARD_TTL_SECONDS
                            ]
                            for tid in expired_targets:
                                log.info(f"⌛ Deferred guard action for '{tid}' expired (>12h old). Removing from queue.")
                                DEFERRED_GUARD_QUEUE.pop(tid, None)

                            matching_deferred = [
                                (target_eid, item) for target_eid, item in list(DEFERRED_GUARD_QUEUE.items())
                                if item.get("guard_sensor") == evt_entity
                            ]

                        for target_eid, item in matching_deferred:
                            op = item.get("operator", "==")
                            allowed_val = item.get("allowed_state", "off")
                            if rule_eval(op, new_state_val, allowed_val):
                                log.info(f"🛡️ Safety Guard Cleared: '{evt_entity}' is now '{new_state_val}'. Executing deferred {item['which']} action for '{target_eid}'.")
                                with GUARD_QUEUE_LOCK:
                                    DEFERRED_GUARD_QUEUE.pop(target_eid, None)
                                
                                threading.Thread(
                                    target=run_scheduled_action,
                                    args=(
                                        item["schedule_id"], item["details"], item["which"], [target_eid],
                                        "safety_guard_cleared", f"Guard sensor {evt_entity} became '{new_state_val}'",
                                        None, item.get("service_override"), None, True
                                    ),
                                    daemon=True
                                ).start()

                    # Reactive Solar Elevation Evaluation on sun.sun state updates
                    if evt_entity == "sun.sun" and isinstance(new_state_obj, dict) and isinstance(evt_data_payload.get("old_state"), dict):
                        old_state_obj = evt_data_payload["old_state"]
                        new_attrs = new_state_obj.get("attributes") or {}
                        old_attrs = old_state_obj.get("attributes") or {}
                        
                        old_elev = old_attrs.get("elevation")
                        new_elev = new_attrs.get("elevation")
                        old_rising = old_attrs.get("rising")
                        new_rising = new_attrs.get("rising")

                        with SUN_LOCK:
                            LIVE_SOLAR_ELEVATION = new_elev
                            if "elevation" in SUN_ATTRS:
                                SUN_ATTRS["elevation"] = new_elev

                        if old_elev is not None and new_elev is not None and old_elev != new_elev:
                            with CACHE_LOCK:
                                schedules_for_sun = SCHEDULES_CACHE.copy()

                            for sid, sched in schedules_for_sun.items():
                                if not sched.get("enabled", True): continue
                                if not is_within_date_range(sched, now_local): continue
                                configured_days = [d.strip().lower() for d in (sched.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                                if today_code not in configured_days: continue

                                if sched.get("use_choose_mode") and sched.get("choose_options"):
                                    for opt in sched.get("choose_options", []):
                                        if not isinstance(opt, dict): continue
                                        opt_id = opt.get("id", "opt")
                                        opt_name = opt.get("name", "Option")
                                        opt_entities = opt.get("entities") or [e.strip() for e in str(sched.get("entities", "")).split(",") if e.strip()]
                                        opt_service = opt.get("service") or sched.get("service")

                                        if opt.get("sun_event") and has_valid_solar_elevation(opt):
                                            fire_key = (sid, f"choose_start_{opt_id}", today_str)
                                            with SOLAR_ELEVATION_LOCK: already_fired = fire_key in SOLAR_ELEVATION_FIRED_TODAY
                                            if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, opt.get("solar_elevation"), opt.get("sun_event", "sunset")):
                                                trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"{opt_name}: Sun elevation {new_elev}° crossed {opt.get('solar_elevation')}°", "start")
                                                if evaluate_workday_and_calendar_filters(sched, cond_override=opt, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                                    if not sched.get("condition") or evaluate_ha_template(sched["condition"]):
                                                        with SOLAR_ELEVATION_LOCK: SOLAR_ELEVATION_FIRED_TODAY.add(fire_key)
                                                        log.info(f"📐 Solar Elevation ({new_elev}° crossed {opt.get('solar_elevation')}°) matched for '{sched.get('name')}' - {opt_name} (start)")
                                                        dispatch_scheduled_action_with_random_delay(sid, sched, "start", opt_entities, trace=trace, service_override=opt_service)
                                                    else:
                                                        trace.add_step("Global Template Condition", "fail", sched.get("condition"))
                                                        trace.finish("skipped", "Global template condition evaluated to False")
                                                else:
                                                    trace.finish("skipped", f"Choose option '{opt_name}' conditions not met")

                                        if opt.get("enable_end_time") and opt.get("end_time_trigger") == "sun" and has_valid_end_solar_elevation(opt):
                                            fire_key = (sid, f"choose_end_{opt_id}", today_str)
                                            with SOLAR_ELEVATION_LOCK: already_fired = fire_key in SOLAR_ELEVATION_FIRED_TODAY
                                            if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, opt.get("end_solar_elevation"), opt.get("end_sun_event", "sunset")):
                                                trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"{opt_name} End: Sun elevation {new_elev}° crossed {opt.get('end_solar_elevation')}°", "end")
                                                with SOLAR_ELEVATION_LOCK: already_fired = fire_key in SOLAR_ELEVATION_FIRED_TODAY
                                                log.info(f"📐 Solar Elevation ({new_elev}° crossed {opt.get('end_solar_elevation')}°) matched for '{sched.get('name')}' - {opt_name} (end)")
                                                dispatch_scheduled_action_with_random_delay(sid, sched, "end", opt_entities, trace=trace, service_override=opt_service)
                                    continue

                                if sched.get("trigger_sun_active") and has_valid_solar_elevation(sched):
                                    fire_key = (sid, "std_start", today_str)
                                    with SOLAR_ELEVATION_LOCK: already_fired = fire_key in SOLAR_ELEVATION_FIRED_TODAY
                                    if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, sched.get("solar_elevation"), sched.get("sun_event") or "sunset"):
                                        trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"Sun elevation {new_elev}° crossed {sched.get('solar_elevation')}°", "start")
                                        if evaluate_workday_and_calendar_filters(sched, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                            if not sched.get("condition") or evaluate_ha_template(sched["condition"]):
                                                with SOLAR_ELEVATION_LOCK: SOLAR_ELEVATION_FIRED_TODAY.add(fire_key)
                                                log.info(f"📐 Solar Elevation ({new_elev}° crossed {sched.get('solar_elevation')}°) matched for '{sched.get('name')}' (start)")
                                                dispatch_scheduled_action_with_random_delay(sid, sched, "start", trace=trace)
                                            else:
                                                trace.add_step("Global Template Condition", "fail", sched.get("condition"))
                                                trace.finish("skipped", "Global template condition evaluated to False")
                                        else:
                                            trace.finish("skipped", "Workday or Calendar filter evaluated to False")

                                if sched.get("enable_end_time") and sched.get("end_time_trigger") == "sun" and has_valid_end_solar_elevation(sched):
                                    fire_key = (sid, "std_end", today_str)
                                    with SOLAR_ELEVATION_LOCK: already_fired = fire_key in SOLAR_ELEVATION_FIRED_TODAY
                                    if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, sched.get("end_solar_elevation"), sched.get("end_sun_event") or "sunset"):
                                        trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"End: Sun elevation {new_elev}° crossed {sched.get('end_solar_elevation')}°", "end")
                                        with SOLAR_ELEVATION_LOCK: already_fired = fire_key in SOLAR_ELEVATION_FIRED_TODAY
                                        log.info(f"📐 Solar Elevation ({new_elev}° crossed {sched.get('end_solar_elevation')}°) matched for '{sched.get('name')}' (end)")
                                        dispatch_scheduled_action_with_random_delay(sid, sched, "end", trace=trace)

                # Standard Event Evaluation & Choose Branch Resolution
                with CACHE_LOCK: schedules_copy = SCHEDULES_CACHE.copy()
                for sid, sched in schedules_copy.items():
                    if not sched.get("enabled", True): continue
                    if not (sched.get("trigger_device_active") or sched.get("trigger_custom_active")): continue
                    
                    target_event_type = sched.get("event_type") if sched.get("trigger_custom_active") else "state_changed"
                    if target_event_type != evt_type: continue

                    trigger_matched = False
                    trigger_specific_entities = None
                    hold_duration_sec = 0
                    matched_rule_id = None
                    trigger_desc = f"Event {evt_type}"
                    trigger_vars = {}
                    
                    active_dev_triggers = []
                    primary_time_gated = bool(sched.get("trigger_time_active") and sched.get("start_time") and sched.get("end_time"))
                    if not primary_time_gated or is_time_within_window(now_local, sched.get("start_time"), sched.get("end_time")):
                        active_dev_triggers.extend(list(sched.get("device_triggers") or []))

                    for tr in (sched.get("time_ranges") or []):
                        if tr.get("device_triggers") and is_time_within_window(now_local, tr.get("start_time"), tr.get("end_time")):
                            active_dev_triggers.extend(tr.get("device_triggers"))

                    all_configured_dev_triggers = list(sched.get("device_triggers") or [])
                    for tr in (sched.get("time_ranges") or []):
                        if tr.get("device_triggers"): all_configured_dev_triggers.extend(tr.get("device_triggers"))

                    if evt_type == "state_changed" and sched.get("trigger_device_active"):
                        evt_entity = evt_data_payload.get("entity_id")
                        new_state_obj = evt_data_payload.get("new_state")
                        old_state_obj = evt_data_payload.get("old_state")
                        if not new_state_obj: continue

                        new_state_val = str(new_state_obj.get("state", "")).lower() if isinstance(new_state_obj, dict) else str(new_state_obj).lower()
                        old_state_val = str(old_state_obj.get("state", "")).lower() if isinstance(old_state_obj, dict) else str(old_state_obj).lower()
                        
                        for rule in [t for t in all_configured_dev_triggers if t.get("entity_id") == evt_entity]:
                            r_id = rule.get("id")
                            t_key = (sid, r_id)
                            op = rule.get("operator", "==")
                            tgt_val = str(rule.get("to_state", "")).strip().lower()
                            if not rule_eval(op, new_state_val, tgt_val):
                                with PENDING_TRIGGER_LOCK:
                                    if t_key in PENDING_TRIGGER_TIMERS:
                                        PENDING_TRIGGER_TIMERS[t_key].cancel()
                                        del PENDING_TRIGGER_TIMERS[t_key]

                        matching_rules = [t for t in active_dev_triggers if t.get("entity_id") == evt_entity]
                        if not matching_rules: continue

                        has_edge_transition = any(is_rule_edge_trigger(rule, old_state_val, new_state_val) for rule in matching_rules)
                        if has_edge_transition:
                            matched_rule = next((r for r in matching_rules if is_rule_edge_trigger(r, old_state_val, new_state_val)), None)
                            if matched_rule:
                                matched_rule_id = matched_rule.get("id")
                                hold_duration_sec = float(matched_rule.get("duration_seconds") or 0)
                                if matched_rule.get("entities"):
                                    trigger_specific_entities = matched_rule.get("entities")
                                trigger_desc = f"{evt_entity}: '{old_state_val}' -> '{new_state_val}'"
                                trigger_vars = {
                                    "trigger_entity": evt_entity,
                                    "trigger_state": new_state_val,
                                    "trigger_old_state": old_state_val
                                }

                            logic = sched.get("device_trigger_logic", "or")
                            if logic == "or": trigger_matched = True
                            elif logic == "and":
                                all_others_ok = True
                                for other in active_dev_triggers:
                                    if other.get("entity_id") == evt_entity: continue
                                    curr_state = get_entity_state(other.get("entity_id"))
                                    op = other.get("operator", "==")
                                    t_val = str(other.get("to_state", "")).strip().lower()
                                    if not rule_eval(op, curr_state, t_val):
                                        all_others_ok = False
                                        break
                                if all_others_ok: trigger_matched = True

                    if trigger_matched:
                        trace = TraceRun(sid, sched.get("name", "N/A"), "device_event", trigger_desc, "start")
                        trace.variables.update(trigger_vars)
                        trace.add_step("Trigger Matched", "pass", trigger_desc)

                        configured_days = [d.strip().lower() for d in (sched.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                        if today_code not in configured_days:
                            trace.add_step("Days Filter", "fail", f"Today ({today_code}) not in {configured_days}")
                            trace.finish("skipped", f"Day {today_code} not enabled")
                            continue

                        if not is_within_date_range(sched, now_local):
                            trace.add_step("Date Range Filter", "fail", f"Date {today_str} outside {sched.get('start_date')} .. {sched.get('end_date')}")
                            trace.finish("skipped", "Outside configured date range")
                            continue

                        # When a trigger has a hold duration, branch conditions are evaluated AFTER the hold completes
                        def _evaluate_and_dispatch(schedule_id=sid, schedule_data=sched, default_entities=trigger_specific_entities, tr_run=trace):
                            target_now_local = datetime.now(timezone.utc).astimezone()
                            target_entities = default_entities
                            service_override = None

                            if schedule_data.get("use_choose_mode") and schedule_data.get("choose_options"):
                                matched_branch = None
                                for opt in schedule_data.get("choose_options", []):
                                    if not isinstance(opt, dict): continue
                                    if evaluate_workday_and_calendar_filters(schedule_data, cond_override=opt, target_dt=target_now_local, trace=tr_run, check_runtime_conditions=True):
                                        matched_branch = opt
                                        break
                                
                                if not matched_branch:
                                    tr_run.finish("skipped", "No Choose branch conditions matched")
                                    return

                                target_entities = matched_branch.get("entities") or target_entities
                                service_override = matched_branch.get("service")
                                tr_run.add_step("Choose Branch Matched", "pass", f"Branch '{matched_branch.get('name')}' selected")
                            else:
                                if not evaluate_workday_and_calendar_filters(schedule_data, target_dt=target_now_local, trace=tr_run, check_runtime_conditions=True):
                                    tr_run.finish("skipped", "Workday, Calendar, or Sensor Conditions not met")
                                    return

                            if not evaluate_cooldown_rate_limit(schedule_id, schedule_data, trace=tr_run):
                                tr_run.finish("skipped", "Skipped due to active cooldown throttle")
                                return

                            if not schedule_data.get("use_choose_mode") and schedule_data.get("condition") and not evaluate_ha_template(schedule_data["condition"], extra_vars=trigger_vars):
                                tr_run.add_step("Global Template Condition", "fail", schedule_data.get("condition"))
                                tr_run.finish("skipped", "Global template condition evaluated to False")
                                return

                            dispatch_scheduled_action_with_random_delay(schedule_id, schedule_data, "start", target_entities, trace=tr_run, service_override=service_override)

                        if hold_duration_sec > 0 and matched_rule_id:
                            t_key = (sid, matched_rule_id)
                            trace.add_step("Hold-For Debounce Timer", "info", f"Waiting {hold_duration_sec}s for continuous state before evaluating branches and actions")
                            
                            def _fire_after_hold(key=t_key, tr_run=trace):
                                with PENDING_TRIGGER_LOCK: PENDING_TRIGGER_TIMERS.pop(key, None)
                                tr_run.add_step("Hold-For Complete", "pass", f"State held continuously for {hold_duration_sec}s")
                                _evaluate_and_dispatch(tr_run=tr_run)

                            with PENDING_TRIGGER_LOCK:
                                if t_key in PENDING_TRIGGER_TIMERS: PENDING_TRIGGER_TIMERS[t_key].cancel()
                                t = threading.Timer(hold_duration_sec, _fire_after_hold)
                                PENDING_TRIGGER_TIMERS[t_key] = t
                                t.start()
                        else:
                            _evaluate_and_dispatch()

        except Exception as e: log.error(f"Error handling websocket message: {e}")

    def on_error(ws, error):
        nonlocal was_connected, reconnect_attempts
        err_str = str(error)
        if "502" in err_str or "ConnectionRefused" in err_str or "Broken pipe" in err_str or "Connection reset" in err_str:
            if reconnect_attempts == 0: log.warning("⚠️ Home Assistant is restarting or offline. Waiting for Event Bus to reconnect...")
        else: log.error(f"Event Bus error: {err_str}")

    def on_close(ws, close_status_code, close_msg):
        nonlocal was_connected
        if was_connected:
            log.info("🔌 Event Bus disconnected. Reconnecting...")
            was_connected = False

    def _do_subscribe(ws, event_type):
        global ha_ws_id
        sub_id = ha_ws_id
        ha_ws_id += 1
        ha_subscriptions[event_type] = sub_id
        ws.send(json.dumps({"id": sub_id, "type": "subscribe_events", "event_type": event_type}))

    while True:
        try:
            ha_ws = websocket.WebSocketApp(ws_url, on_message=on_message, on_error=on_error, on_close=on_close)
            ha_ws.run_forever()
        except Exception as e: log.debug(f"WebSocketApp loop exception: {e}")
        reconnect_attempts += 1
        sleep_duration = min(5 * reconnect_attempts, 15)
        time.sleep(sleep_duration)

def subscribe_to_event(event_type):
    if event_type not in event_buffers: event_buffers[event_type] = collections.deque(maxlen=100)
    if ha_ws and ha_ws.sock and ha_ws.sock.connected:
        if event_type not in ha_subscriptions:
            global ha_ws_id
            sub_id = ha_ws_id
            ha_ws_id += 1
            ha_subscriptions[event_type] = sub_id
            ha_ws.send(json.dumps({"id": sub_id, "type": "subscribe_events", "event_type": event_type}))


# -------------------------------------------------------------
# TIME SCHEDULER & REBOOT CATCH-UP
# -------------------------------------------------------------
def reload_schedules_cache():
    global SCHEDULES_CACHE
    try:
        schedules = load_schedules()
        with CACHE_LOCK: SCHEDULES_CACHE = schedules
        for sid, sched in schedules.items():
            if isinstance(sched, dict) and sched.get("enabled", True):
                has_device_trigger = sched.get("trigger_device_active") or sched.get("trigger_custom_active")
                has_guards = bool(sched.get("entity_guards"))
                has_solar = (
                    has_valid_solar_elevation(sched)
                    or has_valid_end_solar_elevation(sched)
                    or any(has_valid_solar_elevation(opt) or has_valid_end_solar_elevation(opt) for opt in (sched.get("choose_options") or []) if isinstance(opt, dict))
                )
                if has_device_trigger or has_guards or has_solar:
                    evt_type = sched.get("event_type", "state_changed") if sched.get("trigger_custom_active") else "state_changed"
                    if evt_type: subscribe_to_event(evt_type)
                    if has_guards or has_solar or sched.get("trigger_device_active"):
                        subscribe_to_event("state_changed")
    except Exception as e:
        log.exception(f"Error reloading schedules cache: {e}")

def get_current_sun_attrs():
    if not SUPERVISOR_TOKEN: return None
    try:
        resp = requests.get(f"{HA_BASE_URL}/states/sun.sun", headers=HA_HEADERS, timeout=10)
        resp.raise_for_status()
        return resp.json().get("attributes", {})
    except requests.RequestException: return None

def parse_offset(offset_str: str):
    if not offset_str: return timedelta()
    s = str(offset_str).strip()
    sign = -1 if s.startswith("-") else 1
    s = s.lstrip("+-")
    try:
        if ":" in s: h, m = map(int, s.split(":")); return sign * timedelta(hours=h, minutes=m)
        return sign * timedelta(minutes=int(s))
    except Exception: return timedelta()

def get_opposite_service(start_service: str, end_service_override: str = None):
    if end_service_override and "." in str(end_service_override).strip():
        return str(end_service_override).strip()
    if not start_service or "." not in start_service: 
        return None
    domain, svc = start_service.split(".", 1)

    if svc in ("turn_off", "close_cover", "lock"):
        return None

    opposites = {
        "turn_on": "turn_off",
        "open_cover": "close_cover",
        "set_cover_position": "close_cover",
        "lock": "unlock",
        "unlock": "lock"
    }
    if svc in opposites:
        opp = opposites[svc]
        return f"{domain}.{opp}" if opp else None
    if domain == "climate": 
        return "climate.turn_off"
    return None

def compute_today_sun_trigger(sun_attrs, sun_event, offset_td, target_dt_local):
    if not sun_attrs:
        return None
    key = "next_rising" if sun_event == "sunrise" else "next_setting"
    time_str = sun_attrs.get(key)
    if not time_str:
        return None
    try:
        base_event_dt = datetime.fromisoformat(time_str).astimezone()
        target_event_dt = target_dt_local.replace(
            hour=base_event_dt.hour,
            minute=base_event_dt.minute,
            second=base_event_dt.second,
            microsecond=0
        )
        return (target_event_dt + offset_td).astimezone(timezone.utc)
    except Exception:
        return None

def pretty_local_time(dt_utc):
    if not dt_utc: return "Time Unavailable"
    return dt_utc.astimezone().strftime("%H:%M %Z")

def _auto_off_callback(schedule_id, details, service_override=None):
    name = details.get("name", "N/A")
    log.info(f"⌛ Auto-off timer expired for '{name}'. Executing end action.")
    threading.Thread(
        target=run_scheduled_action,
        args=(schedule_id, details, "end", None, "auto_off_timer", f"Auto-off timer ({details.get('auto_off_delay')}s) expired", None, service_override),
        daemon=True
    ).start()
    with TIMER_LOCK: ACTIVE_AUTO_OFF_TIMERS.pop(schedule_id, None)

def sort_entities_by_master_order(entity_list, master_entities_str):
    if not entity_list or not master_entities_str:
        return entity_list
    master_order = [e.strip() for e in str(master_entities_str).split(",") if e.strip()]
    if not master_order:
        return entity_list
    order_map = {eid: idx for idx, eid in enumerate(master_order)}
    return sorted(entity_list, key=lambda x: order_map.get(x, 9999))

def determine_target_state(service_call, details_dict):
    if not service_call or "." not in service_call:
        return None
    domain, svc = service_call.split(".", 1)
    if domain == "cover":
        if svc == "open_cover": return "open"
        if svc == "close_cover": return "closed"
        if svc == "set_cover_position":
            pos = details_dict.get("position")
            try:
                pos_num = int(pos)
                if pos_num == 0: return "closed"
                if pos_num == 100: return "open"
                return f"pos:{pos_num}"
            except (ValueError, TypeError):
                return None
        return None
    if svc in ("turn_on", "press"):
        return "on"
    if svc == "turn_off":
        return "off"
    if svc == "lock":
        return "locked"
    if svc == "unlock":
        return "unlocked"
    return None

def entity_matches_target_state(state_obj, target_state):
    if not state_obj or not target_state:
        return False
    curr_state = str(state_obj.get("state", "")).lower()
    if target_state.startswith("pos:"):
        try:
            target_pos = int(target_state.split(":", 1)[1])
            curr_pos = state_obj.get("attributes", {}).get("current_position")
            if curr_pos is not None:
                return abs(int(curr_pos) - target_pos) <= 2
        except Exception:
            pass
        return False
    return curr_state == target_state.lower()

def execute_single_action(domain, service_call, entity_ids, details_dict, which="start", context_vars=None, trace=None, silent=False):
    data_base = {}
    if service_call == "set_cover_position" and details_dict.get("position") not in (None, ""):
        data_base["position"] = details_dict["position"]
    if service_call == "set_temperature" and details_dict.get("temperature") not in (None, ""):
        data_base["temperature"] = details_dict["temperature"]
    if service_call == "set_preset_mode" and details_dict.get("preset_mode") not in (None, ""):
        data_base["preset_mode"] = details_dict["preset_mode"]
    if service_call == "set_swing_mode" and details_dict.get("swing_mode") not in (None, ""):
        data_base["swing_mode"] = details_dict["swing_mode"]
    
    if which == "start" and details_dict.get("actions"):
        try:
            raw_actions_str = str(details_dict["actions"])
            if context_vars:
                for k, v in context_vars.items():
                    raw_actions_str = re.sub(r"\{\{\s*" + re.escape(k) + r"\s*\}\}", str(v), raw_actions_str)
            custom_actions = json.loads(raw_actions_str)
            if isinstance(custom_actions, dict): data_base.update(custom_actions)
        except json.JSONDecodeError: pass

    return_resp = bool(details_dict.get("return_response"))
    resp_var_name = (details_dict.get("response_variable") or "").strip()

    if not entity_ids:
        ok, svc_resp = call_home_assistant_service(domain, service_call, data_base, return_response=return_resp, trace=trace, silent=silent)
        if ok and svc_resp and resp_var_name and context_vars is not None:
            ai_txt, ai_ttl = extract_ai_text_and_title(svc_resp)
            context_vars[resp_var_name] = ai_txt
            context_vars[f"{resp_var_name}.response_text"] = ai_txt
            context_vars[f"{resp_var_name}.title"] = ai_ttl
            context_vars[f"{resp_var_name}.data"] = ai_txt
            context_vars["ai_response"] = ai_txt
        return

    for idx, entity_id in enumerate(entity_ids):
        if idx > 0:
            time.sleep(0.25)
        ok, svc_resp = call_home_assistant_service(domain, service_call, {**data_base, "entity_id": entity_id}, return_response=return_resp, trace=trace, silent=silent)
        if ok and svc_resp and resp_var_name and context_vars is not None:
            ai_txt, ai_ttl = extract_ai_text_and_title(svc_resp)
            context_vars[resp_var_name] = ai_txt
            context_vars[f"{resp_var_name}.response_text"] = ai_txt
            context_vars[f"{resp_var_name}.title"] = ai_ttl
            context_vars[f"{resp_var_name}.data"] = ai_txt
            context_vars["ai_response"] = ai_txt

def dispatch_scheduled_action_with_random_delay(schedule_id, details, which="start", custom_entities=None, trace=None, service_override=None, end_service_override=None):
    random_window_min = details.get("random_window")
    try: rw_float = float(random_window_min) if random_window_min not in (None, "") else 0.0
    except (ValueError, TypeError): rw_float = 0.0

    if which == "start" and rw_float > 0:
        delay_sec = random.uniform(0, rw_float * 60.0)
        log.info(f"🎲 Random delay window active for '{details.get('name', 'N/A')}': delaying {which} execution by {delay_sec:.1f}s (max {rw_float}m).")
        if trace: trace.add_step("Random Delay Window", "info", f"Delayed execution by {delay_sec:.1f}s (window: {rw_float}m)")
        t = threading.Timer(delay_sec, run_scheduled_action, args=(schedule_id, details, which, custom_entities, "random_delay", "", trace, service_override, end_service_override))
        t.daemon = True
        t.start()
    else:
        threading.Thread(target=run_scheduled_action, args=(schedule_id, details, which, custom_entities, "scheduled", "", trace, service_override, end_service_override), daemon=True).start()

def run_scheduled_action(schedule_id, details, which="start", custom_entities=None, trigger_type="scheduled", trigger_desc="", trace: TraceRun = None, service_override=None, end_service_override=None, is_deferred_execution=False):
    name = details.get("name", "N/A")
    silent_log = bool(details.get("silent_log", False))
    trigger_dt_utc = datetime.now(timezone.utc)

    if trace is None:
        trace = TraceRun(schedule_id, name, trigger_type, trigger_desc or f"Executing {which} action", which=which)

    if not silent_log:
        log.info(f"Executing {which} action for '{name}' (id={schedule_id}){' [Deferred Guard Cleared]' if is_deferred_execution else ''}")

    context_vars = dict(trace.variables)

    if which == "start" and not is_deferred_execution and details.get("ai_config") and details["ai_config"].get("enabled"):
        ai_vars = execute_ai_vision_analysis(details["ai_config"], trigger_dt_utc, trace=trace)
        context_vars.update(ai_vars)
        trace.variables.update(ai_vars)

    effective_start_service = service_override or details.get("service")
    service_call = effective_start_service if which == "start" else get_opposite_service(effective_start_service, end_service_override)
    
    if custom_entities and len(custom_entities) > 0:
        raw_ids = custom_entities if isinstance(custom_entities, list) else [e.strip() for e in str(custom_entities).split(",") if e.strip()]
        entity_ids = sort_entities_by_master_order(raw_ids, details.get("entities", ""))
    else:
        entities_str = details.get("entities")
        entity_ids = [e.strip() for e in str(entities_str).split(",") if e.strip()] if entities_str else []
        if details.get("use_choose_mode") and details.get("choose_options"):
            seen = set(entity_ids)
            for opt in details.get("choose_options", []):
                for eid in (opt.get("entities") or []):
                    if eid and eid not in seen:
                        seen.add(eid)
                        entity_ids.append(eid)

    # Per-Entity Safety Guards
    guards = details.get("entity_guards") or []
    safe_entity_ids = []
    deferred_count = 0
    
    for eid in entity_ids:
        matching_guard = next((g for g in guards if g.get("target_entity") == eid), None)
        if matching_guard:
            scope = matching_guard.get("scope", "end")
            if scope == "both" or scope == which:
                guard_sensor = matching_guard.get("guard_sensor")
                if guard_sensor:
                    curr_sensor_state = get_entity_state(guard_sensor)
                    op = matching_guard.get("operator", "==")
                    allowed_val = str(matching_guard.get("allowed_state", "off")).strip().lower()
                    
                    if not rule_eval(op, curr_sensor_state, allowed_val):
                        msg = f"Skipping '{eid}' for {which} action because '{guard_sensor}' is '{curr_sensor_state}' (Required: {op} '{allowed_val}'). Enrolled in Deferred Guard Queue."
                        log.info(f"🛡️ Safety Guard: {msg}")
                        trace.add_step(f"Safety Guard ({eid})", "warn", msg)
                        deferred_count += 1
                        with GUARD_QUEUE_LOCK:
                            DEFERRED_GUARD_QUEUE[eid] = {
                                "schedule_id": schedule_id,
                                "guard_sensor": guard_sensor,
                                "operator": op,
                                "allowed_state": allowed_val,
                                "which": which,
                                "details": details,
                                "service_override": service_override,
                                "enqueued_at": time.time()
                            }
                        continue
                    else:
                        trace.add_step(f"Safety Guard ({eid})", "pass", f"'{guard_sensor}' is '{curr_sensor_state}' ({op} '{allowed_val}')")

        with GUARD_QUEUE_LOCK:
            DEFERRED_GUARD_QUEUE.pop(eid, None)
        safe_entity_ids.append(eid)

    with GUARD_QUEUE_LOCK:
        for eid in entity_ids:
            if eid in DEFERRED_GUARD_QUEUE and DEFERRED_GUARD_QUEUE[eid]["which"] != which:
                DEFERRED_GUARD_QUEUE.pop(eid, None)

    # Primary Action Call
    if service_call and "." in service_call:
        if safe_entity_ids or not entity_ids:
            domain, svc = service_call.split(".", 1)
            execute_single_action(domain, svc, safe_entity_ids, details, which=which, context_vars=context_vars, trace=trace, silent=silent_log)

    # Additional Action Sequence
    additional = details.get("additional_actions") or []
    if not is_deferred_execution and isinstance(additional, list) and len(additional) > 0 and which == "start":
        for idx, act in enumerate(additional):
            delay_sec = float(act.get("delay") or 0)
            if delay_sec > 0:
                trace.add_step(f"Sequence Step {idx+2} Delay", "info", f"Paused {delay_sec}s")
                time.sleep(delay_sec)

            wait_tpl = (act.get("wait_template") or "").strip()
            if wait_tpl:
                wait_timeout = min(float(act.get("wait_timeout") or 5), 60.0)
                deadline = time.time() + wait_timeout
                tpl_ok = False
                while time.time() < deadline:
                    if evaluate_ha_template(wait_tpl, extra_vars=context_vars):
                        tpl_ok = True
                        break
                    time.sleep(0.4)
                trace.add_step(f"Sequence Step {idx+2} Wait Template", "pass" if tpl_ok else "warn", f"Template {'matched' if tpl_ok else f'timed out after {wait_timeout}s'}")
                if not tpl_ok and act.get("continue_on_timeout") is False:
                    break

            act_svc_full = act.get("service")
            act_entities = act.get("entities") if act.get("entities") is not None else safe_entity_ids
            if isinstance(act_entities, str): act_entities = [e.strip() for e in act_entities.split(",") if e.strip()]
            act_entities = sort_entities_by_master_order(act_entities, details.get("entities", ""))
            if not act_svc_full or "." not in act_svc_full: continue
            d, s = act_svc_full.split(".", 1)
            execute_single_action(d, s, act_entities, act, which=which, context_vars=context_vars, trace=trace, silent=silent_log)

    # Push Notification
    if not is_deferred_execution and which == "start" and details.get("notification_config") and details["notification_config"].get("enabled"):
        dispatch_notification(details["notification_config"], name, context_vars, trace=trace)

    # Auto-off Delay
    auto_off_delay = details.get("auto_off_delay")
    if not is_deferred_execution and which == "start" and auto_off_delay and isinstance(auto_off_delay, (int, float)) and auto_off_delay > 0:
        with TIMER_LOCK:
            if schedule_id in ACTIVE_AUTO_OFF_TIMERS:
                try: ACTIVE_AUTO_OFF_TIMERS[schedule_id].cancel()
                except Exception: pass
            t = threading.Timer(float(auto_off_delay), _auto_off_callback, args=[schedule_id, details, service_override])
            ACTIVE_AUTO_OFF_TIMERS[schedule_id] = t
            t.start()
            trace.add_step("Auto-Off Timer", "info", f"Started {auto_off_delay}s auto-off countdown")

    # --- STATE VERIFICATION & RETRY ENGINE ---
    enable_retry = bool(details.get("enable_retry"))
    if enable_retry and service_call and safe_entity_ids:
        target_state = determine_target_state(service_call, details)
        if target_state:
            retry_attempts = max(1, min(3, int(details.get("retry_attempts") or 1)))
            retry_delay_sec = max(5.0, min(120.0, float(details.get("retry_delay") or 30.0)))
            domain, svc = service_call.split(".", 1)

            pending_check_entities = list(safe_entity_ids)
            for attempt in range(1, retry_attempts + 1):
                if not silent_log:
                    log.info(f"⏳ Waiting {retry_delay_sec:.0f}s for '{name}' devices to finish travel before verifying state...")
                trace.add_step(
                    f"Verification Wait ({attempt}/{retry_attempts})",
                    "info",
                    f"Pausing {retry_delay_sec:.0f}s to allow physical travel before inspecting target state '{target_state}'"
                )
                time.sleep(retry_delay_sec)

                unreached_entities = []
                for eid in pending_check_entities:
                    state_obj = get_entity_state_obj(eid)
                    if not entity_matches_target_state(state_obj, target_state):
                        actual_val = state_obj.get("state") if state_obj else "unavailable"
                        unreached_entities.append((eid, actual_val))

                if not unreached_entities:
                    trace.add_step(
                        "State Verification Complete",
                        "pass",
                        f"All {len(safe_entity_ids)} entity(s) verified in target state '{target_state}'."
                    )
                    break
                else:
                    unreached_eids = [item[0] for item in unreached_entities]
                    unreached_details = ", ".join([f"{item[0]}='{item[1]}'" for item in unreached_entities])
                    log.warning(f"⚠️ Verification Failed (Attempt {attempt}/{retry_attempts}) for '{name}': {unreached_details}. Resending command to {unreached_eids}...")
                    trace.add_step(
                        f"Verification Retry Triggered ({attempt}/{retry_attempts})",
                        "warn",
                        f"Unreached devices ({unreached_details}) != '{target_state}'. Resending {domain}.{svc}...",
                        data={"unreached": unreached_eids, "target_state": target_state}
                    )
                    execute_single_action(domain, svc, unreached_eids, details, which=which, context_vars=context_vars, trace=trace, silent=silent_log)
                    pending_check_entities = unreached_eids

    final_status = "deferred" if (deferred_count > 0 and len(safe_entity_ids) == 0) else "success"
    final_summary = f"Deferred {deferred_count} guarded entity(s)" if final_status == "deferred" else f"Completed {which} action"
    trace.finish(final_status, final_summary, persist=not silent_log)

def find_triggers_for_schedule(details, target_date_local, sun_attrs):
    triggers = []

    def add_time_window(s_time, e_time, opt_name, entities, svc_override, end_svc_override=None, is_choose=False, is_otherwise=False):
        # Only register a clock start trigger if s_time is a valid, non-empty time string
        if s_time and str(s_time).strip():
            try:
                sh, sm = map(int, str(s_time)[:5].split(":"))
                start_dt = target_date_local.replace(hour=sh, minute=sm, second=0, microsecond=0)
                label = f"{opt_name} (Otherwise {s_time})" if is_otherwise else f"{opt_name} ({s_time})"
                triggers.append((start_dt.astimezone(timezone.utc), "start", label, entities, svc_override, end_svc_override, is_otherwise))
            except Exception:
                pass

        if e_time and str(e_time).strip():
            try:
                eh, em = map(int, str(e_time)[:5].split(":"))
                days_offset = 1 if (s_time and is_overnight_range(s_time, e_time)) else 0
                end_dt = (target_date_local + timedelta(days=days_offset)).replace(hour=eh, minute=em, second=0, microsecond=0)
                triggers.append((end_dt.astimezone(timezone.utc), "end", f"{opt_name} Close ({e_time})", entities, svc_override, end_svc_override, False))
            except Exception:
                pass

    # 1. Choose Mode Branches
    if details.get("use_choose_mode") and details.get("choose_options"):
        for opt in details.get("choose_options", []):
            if not isinstance(opt, dict): continue
            raw_opt_entities = opt.get("entities") or [e.strip() for e in str(details.get("entities", "")).split(",") if e.strip()]
            opt_entities = sort_entities_by_master_order(raw_opt_entities, details.get("entities", ""))
            opt_service = opt.get("service")
            opt_end_service = opt.get("end_service")
            opt_name = opt.get("name", "Option")

            opt_calendar_ok = evaluate_workday_and_calendar_filters(details, cond_override=opt, target_dt=target_date_local, check_runtime_conditions=False)
            
            s_time = None
            is_otherwise = False
            if opt_calendar_ok:
                if opt.get("sun_event") and not has_valid_solar_elevation(opt):
                    off_td = parse_offset(opt.get("sun_offset", ""))
                    trig = compute_today_sun_trigger(sun_attrs, opt.get("sun_event"), off_td, target_date_local)
                    if trig: triggers.append((trig, "start", f"{opt_name} ({opt['sun_event']})", opt_entities, opt_service, opt_end_service, False))
                elif opt.get("start_time") and str(opt.get("start_time")).strip():
                    s_time = str(opt["start_time"]).strip()
            elif opt.get("enable_otherwise") and opt.get("otherwise_time") and str(opt.get("otherwise_time")).strip():
                s_time = str(opt["otherwise_time"]).strip()
                is_otherwise = True

            e_time = opt.get("end_time") if (opt.get("enable_end_time") and opt.get("end_time_trigger") != "sun") else None

            if s_time or e_time:
                add_time_window(s_time, e_time, opt_name, opt_entities, opt_service, opt_end_service, is_choose=True, is_otherwise=is_otherwise)

            if opt.get("enable_end_time") and opt.get("end_time_trigger") == "sun" and opt.get("end_sun_event") and not has_valid_end_solar_elevation(opt):
                eo = parse_offset(opt.get("end_sun_offset", ""))
                trig = compute_today_sun_trigger(sun_attrs, opt.get("end_sun_event"), eo, target_date_local)
                if trig: triggers.append((trig, "end", f"{opt_name} Close ({opt['end_sun_event']})", opt_entities, opt_service, opt_end_service, False))

        return triggers

    # 2. Standard Mode Windows
    windows_to_evaluate = [{
        "start_time": details.get("start_time") if details.get("trigger_time_active", True) else None,
        "sun_event": details.get("sun_event") if details.get("trigger_sun_active") else None,
        "sun_offset": details.get("sun_offset"),
        "enable_end_time": details.get("enable_end_time"),
        "end_time": details.get("end_time") if details.get("end_time_trigger") != "sun" else None,
        "end_time_trigger": details.get("end_time_trigger"),
        "end_sun_event": details.get("end_sun_event"),
        "end_sun_offset": details.get("end_sun_offset"),
        "entities": None
    }]

    for extra_tr in (details.get("time_ranges") or []):
        if isinstance(extra_tr, dict):
            windows_to_evaluate.append(extra_tr)

    for tr in windows_to_evaluate:
        tr_entities = sort_entities_by_master_order(tr.get("entities"), details.get("entities", ""))
        s_time = tr.get("start_time")
        e_time = tr.get("end_time") if tr.get("enable_end_time") else None

        if tr.get("sun_event") and not has_valid_solar_elevation(tr):
            off_td = parse_offset(tr.get("sun_offset", ""))
            trig = compute_today_sun_trigger(sun_attrs, tr.get("sun_event"), off_td, target_date_local)
            if trig: triggers.append((trig, "start", f"{tr['sun_event'].capitalize()} {tr.get('sun_offset', '')}".strip(), tr_entities, None, None, False))
        
        if s_time or e_time:
            add_time_window(s_time, e_time, details.get("name", "Action"), tr_entities, None, None, is_choose=False, is_otherwise=False)

        if tr.get("enable_end_time") and tr.get("end_time_trigger") == "sun" and tr.get("end_sun_event") and not has_valid_end_solar_elevation(tr):
            eo = parse_offset(tr.get("end_sun_offset", ""))
            trig = compute_today_sun_trigger(sun_attrs, tr.get("end_sun_event"), eo, target_date_local)
            if trig: triggers.append((trig, "end", f"{tr['end_sun_event'].capitalize()} {tr.get('end_sun_offset', '')}".strip(), tr_entities, None, None, False))

    return triggers

def check_startup_catchup():
    try:
        schedules = load_schedules()
        now_utc = datetime.now(timezone.utc)
        now_local = now_utc.astimezone()
        with SUN_LOCK: sun = SUN_ATTRS.copy()

        log.info("Checking Boot Catch-Up state synchronization for active schedules...")
        for sid, details in schedules.items():
            if not isinstance(details, dict): continue
            if not details.get("enabled", True) or not details.get("boot_catchup_enabled", True): continue
            if not (details.get("trigger_time_active") or details.get("trigger_sun_active") or details.get("use_choose_mode")): continue
            if not is_within_date_range(details, now_local): continue
            
            configured_days = [d.strip().lower() for d in (details.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
            if now_local.strftime("%a").lower() not in configured_days: continue

            if details.get("condition") and not evaluate_ha_template(details["condition"]): continue

            triggers = find_triggers_for_schedule(details, now_local, sun)
            starts = [t for t in triggers if t[1] == "start"]
            ends = [t for t in triggers if t[1] == "end"]

            if starts and ends:
                start_utc = starts[0][0]
                end_utc = ends[0][0]
                custom_ents = starts[0][3] if len(starts[0]) > 3 else None
                service_ovr = starts[0][4] if len(starts[0]) > 4 else None
                if start_utc <= now_utc <= end_utc:
                    primary_entity = (custom_ents[0] if custom_ents and len(custom_ents) > 0 else (details.get("entities") or "").split(",")[0]).strip()
                    if primary_entity:
                        curr_state = get_entity_state(primary_entity)
                        if curr_state not in ("on", "heat", "cool", "open"):
                            log.info(f"🔄 Boot Catch-Up: Enforcing active schedule window for '{details.get('name')}'")
                            threading.Thread(
                                target=run_scheduled_action,
                                args=(sid, details, "start", custom_ents, "boot_catchup", "System startup inside active time window", None, service_ovr),
                                daemon=True
                            ).start()
    except Exception as e:
        log.warning(f"Boot catch-up check skipped due to error: {e}")

def check_interval_schedules():
    while True:
        try:
            now_mono = time.monotonic()
            now_utc = datetime.now(timezone.utc)
            now_local = now_utc.astimezone()
            today_code = now_local.strftime("%a").lower()

            with CACHE_LOCK:
                schedules_copy = SCHEDULES_CACHE.copy()

            for sid, details in schedules_copy.items():
                if not isinstance(details, dict): continue
                if not details.get("enabled", True): continue
                if not details.get("trigger_interval_active"): continue

                interval_sec = float(details.get("interval_seconds") or 0)
                if interval_sec < 5: continue

                with INTERVAL_LOCK:
                    last_run = LAST_INTERVAL_RUN.get(sid, 0.0)
                    if now_mono - last_run < interval_sec: continue
                    LAST_INTERVAL_RUN[sid] = now_mono

                configured_days = [d.strip().lower() for d in (details.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                if today_code not in configured_days: continue
                if not is_within_date_range(details, now_local): continue

                if details.get("trigger_time_active") and details.get("start_time") and details.get("end_time"):
                    if not is_time_within_window(now_local, details.get("start_time"), details.get("end_time")):
                        continue

                if not evaluate_workday_and_calendar_filters(details, target_dt=now_local): continue
                if details.get("condition") and not evaluate_ha_template(details["condition"]): continue

                threading.Thread(
                    target=run_scheduled_action,
                    args=(sid, details, "start", None, "interval", f"Every {int(interval_sec)}s interval"),
                    daemon=True
                ).start()
        except Exception as e:
            log.debug(f"Interval loop exception: {e}")
        time.sleep(1.0)

def check_schedule():
    global LAST_CHECK_UTC, LAST_EXECUTED_MINUTE, SUN_ATTRS, SUN_LAST_REFRESH_LOCAL_DATE, WARNED_TRIGGERS
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()

    current_minute_tuple = (now_utc.year, now_utc.month, now_utc.day, now_utc.hour, now_utc.minute)
    if LAST_EXECUTED_MINUTE == current_minute_tuple:
        return
    LAST_EXECUTED_MINUTE = current_minute_tuple

    with SUN_LOCK:
        if not SUN_ATTRS or SUN_LAST_REFRESH_LOCAL_DATE != now_local.date():
            fresh_sun = get_current_sun_attrs()
            if fresh_sun:
                SUN_ATTRS = fresh_sun
                SUN_LAST_REFRESH_LOCAL_DATE = now_local.date()
                WARNED_TRIGGERS.clear()
                with SOLAR_ELEVATION_LOCK:
                    SOLAR_ELEVATION_FIRED_TODAY.clear()
            
    with CACHE_LOCK: 
        schedules_copy = SCHEDULES_CACHE.copy()
        
    for sid, details in schedules_copy.items():
        if not isinstance(details, dict): continue
        is_choose = bool(details.get("use_choose_mode") and details.get("choose_options"))
        if not (details.get("trigger_time_active") or details.get("trigger_sun_active") or details.get("trigger_type") == "time" or is_choose): continue
        if not details.get("enabled", True): continue

        configured_days = [d.strip().lower() for d in (details.get("days") or "").split(",") if d.strip()]

        evaluation_dates = [
            (now_local, now_local.strftime("%a").lower()),
            (now_local - timedelta(days=1), (now_local - timedelta(days=1)).strftime("%a").lower())
        ]

        for eval_dt, eval_day_code in evaluation_dates:
            if eval_day_code not in configured_days:
                continue
            if not is_within_date_range(details, eval_dt):
                continue

            try:
                triggers = find_triggers_for_schedule(details, eval_dt, SUN_ATTRS)
                for trig_item in triggers:
                    trigger_utc = trig_item[0]
                    which = trig_item[1]
                    desc = trig_item[2]
                    custom_ents = trig_item[3] if len(trig_item) > 3 else None
                    service_ovr = trig_item[4] if len(trig_item) > 4 else None
                    end_service_ovr = trig_item[5] if len(trig_item) > 5 else None
                    is_otherwise = trig_item[6] if len(trig_item) > 6 else False

                    if not trigger_utc: continue

                    if eval_dt.date() < now_local.date() and which == "start":
                        continue

                    delta = trigger_utc - now_utc
                    warn_key = (sid, which, trigger_utc.date(), desc)
                    if timedelta(seconds=0) < delta <= timedelta(seconds=80) and warn_key not in WARNED_TRIGGERS:
                        log.debug("🕐 Upcoming: Schedule '%s' (%s) will run in ~1 minute at %s (%s)", details.get("name", "N/A"), which, pretty_local_time(trigger_utc), desc)
                        WARNED_TRIGGERS.add(warn_key)

                    if LAST_CHECK_UTC < trigger_utc <= now_utc:
                        trace = TraceRun(sid, details.get("name", "N/A"), "clock_or_sun", f"{which.upper()}: {desc} ({pretty_local_time(trigger_utc)})", which=which)
                        trace.add_step("Time / Sun Trigger Matched", "pass", f"Scheduled for {pretty_local_time(trigger_utc)} ({desc})")

                        if which == "start":
                            if is_choose:
                                matched_opt = next((o for o in (details.get("choose_options") or []) if o.get("name") in desc or o.get("id") in desc), None)
                                if matched_opt:
                                    if is_otherwise:
                                        trace.add_step("Otherwise Fallback Active", "pass", f"Today is a weekend/holiday/calendar event: executing Otherwise branch at {pretty_local_time(trigger_utc)}")
                                        cond_rules = matched_opt.get("condition_rules") or []
                                        cond_logic = matched_opt.get("condition_logic", "and")
                                        if cond_rules and not evaluate_condition_rules(cond_rules, cond_logic, trace=trace):
                                            trace.finish("skipped", "Sensor conditions not met")
                                            continue
                                        branch_tpl = matched_opt.get("condition_template")
                                        if branch_tpl and str(branch_tpl).strip() and not evaluate_ha_template(str(branch_tpl).strip()):
                                            trace.finish("skipped", "Branch template condition evaluated to False")
                                            continue
                                    else:
                                        if not evaluate_workday_and_calendar_filters(details, cond_override=matched_opt, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                            trace.finish("skipped", f"Branch '{matched_opt.get('name')}' conditions not met")
                                            continue
                            else:
                                if not evaluate_workday_and_calendar_filters(details, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                    trace.finish("skipped", "Workday, Calendar, or Sensor Conditions not met")
                                    continue

                            if not is_choose and details.get("condition") and not evaluate_ha_template(details["condition"]):
                                trace.add_step("Global Template Condition", "fail", details.get("condition"))
                                trace.finish("skipped", "Global template condition evaluated to False")
                                continue

                        log.info("✅ Triggering schedule '%s' (%s - %s) at %s", details.get("name", "N/A"), which, desc, pretty_local_time(trigger_utc))
                        dispatch_scheduled_action_with_random_delay(
                            sid, details, which, custom_ents, trace=trace,
                            service_override=service_ovr, end_service_override=end_service_ovr
                        )
            except Exception as sched_err:
                log.error(f"❌ Error processing schedule '{details.get('name', sid)}': {sched_err}", exc_info=True)
                
    LAST_CHECK_UTC = now_utc

def sleep_until_next_minute():
    now = datetime.now()
    sleep_seconds = 60.0 - now.second - (now.microsecond / 1_000_000.0)
    if sleep_seconds <= 0.05:
        sleep_seconds += 60.0
    time.sleep(sleep_seconds)

def run_pending_tasks():
    time.sleep(1)
    try:
        check_schedule()
    except Exception:
        log.exception("Error in initial scheduler check")

    while True:
        try:
            sleep_until_next_minute()
            check_schedule()
        except Exception:
            log.exception("Error in scheduler loop")
            time.sleep(1)


# -------------------------------------------------------------
# API ENDPOINTS
# -------------------------------------------------------------
@app.route("/api/logs", methods=["GET"])
def api_get_logs():
    return jsonify(list(log_memory_handler.buffer))

@app.route("/api/ha_services", methods=["GET"])
def api_get_ha_services():
    if not SUPERVISOR_TOKEN:
        return jsonify({"domains": {}, "notify_services": []})
    try:
        resp = requests.get(f"{HA_BASE_URL}/services", headers=HA_HEADERS, timeout=10)
        resp.raise_for_status()
        raw_list = resp.json()
        domains_map = {}
        notify_services = []
        for item in raw_list:
            dom = item.get("domain")
            svcs = item.get("services") or {}
            if not dom: continue
            svc_list = []
            for s_name, s_meta in sorted(svcs.items()):
                full_val = f"{dom}.{s_name}"
                label = s_meta.get("name") or s_name.replace("_", " ").title()
                svc_list.append({
                    "value": full_val,
                    "label": f"{label} ({full_val})",
                    "description": s_meta.get("description", "")
                })
                if dom == "notify":
                    notify_services.append({"value": full_val, "label": f"{label} ({full_val})"})
            domains_map[dom] = svc_list
        return jsonify({"domains": domains_map, "notify_services": notify_services})
    except Exception as e:
        log.warning(f"Could not fetch /api/services from Home Assistant: {e}")
        return jsonify({"domains": {}, "notify_services": []})

@app.route("/api/schedules/<string:schedule_id>/traces", methods=["GET"])
def api_get_schedule_traces(schedule_id):
    return jsonify(get_traces_for_schedule(schedule_id))

@app.route("/api/schedules/<string:schedule_id>/traces", methods=["DELETE"])
def api_clear_schedule_traces(schedule_id):
    clear_traces_for_schedule(schedule_id)
    return jsonify({"message": "Traces cleared."})

@app.route("/api/sun/<string:date_str>", methods=["GET"])
def api_get_sun(date_str):
    global SUN_ATTRS, LIVE_SOLAR_ELEVATION
    with SUN_LOCK:
        if not SUN_ATTRS or "next_rising" not in SUN_ATTRS:
            fresh_attrs = get_current_sun_attrs()
            if fresh_attrs: SUN_ATTRS = fresh_attrs
    if SUN_ATTRS:
        return jsonify({
            "sunrise_utc": SUN_ATTRS.get("next_rising"),
            "sunset_utc": SUN_ATTRS.get("next_setting"),
            "elevation": LIVE_SOLAR_ELEVATION if LIVE_SOLAR_ELEVATION is not None else SUN_ATTRS.get("elevation")
        })
    return jsonify({"message": "Could not fetch sun info"}), 502

@app.route("/api/events/available", methods=["GET"])
def api_get_available_events():
    if not SUPERVISOR_TOKEN: return jsonify([])
    try:
        resp = requests.get(f"{HA_BASE_URL}/events", headers=HA_HEADERS, timeout=10)
        resp.raise_for_status()
        events_data = resp.json()
        event_names = sorted([e.get("event") for e in events_data if "event" in e])
        return jsonify(event_names)
    except requests.RequestException:
        return jsonify([])

@app.route("/api/events/listen", methods=["POST"])
def api_listen_event():
    data = request.get_json() or {}
    evt_type = data.get("event_type")
    if not evt_type: return jsonify({"error": "event_type is required"}), 400
    subscribe_to_event(evt_type)
    return jsonify({"message": f"Subscribed to {evt_type}"})

@app.route("/api/events/poll/<string:event_type>", methods=["GET"])
def api_poll_events(event_type):
    last_id = request.args.get("last_id")
    if event_type not in event_buffers: return jsonify([])
    buffer = list(event_buffers[event_type])
    if not last_id: return jsonify(buffer[-20:])
    try:
        idx = next(i for i, e in enumerate(buffer) if e["id"] == last_id)
        return jsonify(buffer[idx+1:])
    except StopIteration:
        return jsonify(buffer)

@app.route("/api/schedules/order", methods=["POST"])
def api_save_order():
    ordered_ids = request.get_json()
    if not isinstance(ordered_ids, list): return jsonify({"message": "Invalid data"}), 400
    schedules_dir = get_schedules_dir()
    for i, sid in enumerate(ordered_ids):
        file_path = os.path.join(schedules_dir, f"{sid}.json")
        if os.path.exists(file_path):
            try:
                with open(file_path, "r", encoding="utf-8") as f:
                    sched = json.load(f)
                sched["order"] = i
                save_single_schedule(sched, reload_cache=False)
            except Exception: pass
    reload_schedules_cache()
    log.info(f"Updated order for {len(ordered_ids)} schedules.")
    return jsonify({"message": "Order saved."})

@app.route("/api/categories/toggle", methods=["POST"])
def api_toggle_category():
    data = request.get_json() or {}
    category = data.get("category")
    enabled = data.get("enabled", True)
    if not category: return jsonify({"error": "Category required"}), 400

    schedules = load_schedules()
    updated = 0
    for sid, sched in schedules.items():
        if isinstance(sched, dict) and sched.get("category") == category:
            sched["enabled"] = enabled
            save_single_schedule(sched, reload_cache=False)
            updated += 1
    reload_schedules_cache()
    log.info(f"Global Category Toggle: set '{category}' to enabled={enabled} across {updated} schedules.")
    return jsonify({"message": f"Updated {updated} schedules for category '{category}'."})

@app.route("/api/schedules/import", methods=["POST"])
def api_import_schedules():
    data = request.get_json()
    if data is None:
        return jsonify({"message": "Invalid or empty JSON payload."}), 400

    overwrite = request.args.get("overwrite", "false").lower() == "true"
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    
    if isinstance(data, dict):
        if "schedules" in data and isinstance(data["schedules"], (list, dict)):
            data = data["schedules"]
        elif "data" in data and isinstance(data["data"], (list, dict)):
            data = data["data"]

    schedules_to_import = []

    if isinstance(data, list):
        for item in data:
            if isinstance(item, dict):
                schedules_to_import.append(item)
    elif isinstance(data, dict):
        is_single_schedule = any(k in data for k in ("service", "domain", "choose_options", "device_triggers", "entities", "days")) or (
            "name" in data and not any(isinstance(v, dict) and ("service" in v or "domain" in v) for v in data.values())
        )

        if is_single_schedule:
            schedules_to_import.append(data)
        else:
            for sid, item in data.items():
                if isinstance(item, dict):
                    if not item.get("id"):
                        item["id"] = sid
                    schedules_to_import.append(item)

    if not schedules_to_import:
        log.warning("Import rejected: no valid schedule definitions found in the file.")
        return jsonify({"message": "No valid schedule objects found in the imported file."}), 400

    if overwrite:
        log.info(f"Overwriting existing schedules: removing existing .json files in '{schedules_dir}'")
        for old_file in glob.glob(os.path.join(schedules_dir, "*.json")):
            try:
                os.remove(old_file)
            except Exception as e:
                log.warning(f"Could not remove {old_file}: {e}")

    existing_ids = set() if overwrite else set(load_schedules().keys())

    saved_count = 0
    for sched in schedules_to_import:
        old_id = sched.get("id")
        name = sched.get("name") or old_id or "schedule"
        
        new_sid = generate_schedule_slug(
            name,
            existing_ids,
            current_id=old_id if (old_id and old_id == generate_schedule_slug(name)) else None
        )
        sched["id"] = new_sid
        existing_ids.add(new_sid)

        if old_id and old_id != new_sid:
            old_file_path = os.path.join(schedules_dir, f"{old_id}.json")
            if os.path.exists(old_file_path):
                try:
                    os.remove(old_file_path)
                    log.info(f"Cleaned up legacy GUID file '{old_id}.json' in favor of slug '{new_sid}.json'")
                except Exception:
                    pass

        file_path = os.path.join(schedules_dir, f"{new_sid}.json")
        temp_path = file_path + ".tmp"
        try:
            with open(temp_path, "w", encoding="utf-8") as f:
                json.dump(sched, f, indent=4, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())
            os.replace(temp_path, file_path)
            saved_count += 1
            log.info(f"💾 Saved schedule '{sched.get('name')}' with ID '{new_sid}' -> '{file_path}'")
        except Exception as e:
            log.error(f"❌ Failed to write schedule file '{file_path}': {e}")

    reload_schedules_cache()
    log.info(f"✅ Successfully imported {saved_count} schedule(s) into '{schedules_dir}'.")
    return jsonify({
        "message": f"Successfully imported {saved_count} schedule(s) into {schedules_dir}.",
        "count": saved_count
    })

@app.route("/api/schedules", methods=["GET"])
def api_get_schedules():
    schedules_dict = load_schedules()
    schedules_list = list(schedules_dict.values())
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()
    with SUN_LOCK:
        sun_attrs = SUN_ATTRS.copy()
        if not sun_attrs:
            sun_attrs = get_current_sun_attrs() or {}

    for schedule in schedules_list:
        next_trigger_utc = None
        is_choose = bool(schedule.get("use_choose_mode") and schedule.get("choose_options"))
        is_time = bool(schedule.get("trigger_time_active") or schedule.get("trigger_sun_active"))
        is_event_only = bool((schedule.get("trigger_device_active") or schedule.get("trigger_custom_active")) and not is_time and not is_choose)

        if schedule.get("enabled", True) and schedule.get("trigger_interval_active") and float(schedule.get("interval_seconds") or 0) >= 5:
            interval_sec = float(schedule.get("interval_seconds"))
            next_trigger_utc = (now_utc + timedelta(seconds=interval_sec)).isoformat()
        elif (is_choose or is_time) and not is_event_only:
            is_in_date_range = is_within_date_range(schedule, now_local)
            if schedule.get("enabled", True) and is_in_date_range:
                all_potential_triggers = []
                for i in range(8):
                    check_date_local = now_local + timedelta(days=i)
                    if not is_within_date_range(schedule, check_date_local): continue
                    day_name = check_date_local.strftime("%a").lower()
                    allowed_days = [d.strip().lower() for d in (schedule.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                    if day_name in allowed_days:
                        trigs = find_triggers_for_schedule(schedule, check_date_local, sun_attrs)
                        all_potential_triggers.extend([t[0] for t in trigs if t and t[0]])
                future = sorted([t for t in all_potential_triggers if t > now_utc])
                if future:
                    next_trigger_utc = future[0].isoformat()

        schedule["next_trigger_utc"] = next_trigger_utc
        traces = get_traces_for_schedule(schedule["id"])
        schedule["last_trace_status"] = traces[0]["status"] if traces else None
        schedule["last_trace_time"] = traces[0]["timestamp"] if traces else None

    schedules_list.sort(key=lambda s: s.get("order", 9999))
    return jsonify(schedules_list)

@app.route("/api/schedules", methods=["POST"])
def api_add_schedule():
    data = request.get_json() or {}
    schedules = load_schedules()
    sid = generate_schedule_slug(data.get("name"), set(schedules.keys()))
    new_schedule = {"id": sid, "enabled": True, "order": len(schedules), **data}
    new_schedule["id"] = sid
    if not data.get("category"):
        new_schedule.pop("category", None)
    save_single_schedule(new_schedule)
    return jsonify(new_schedule), 201

@app.route("/api/schedules/<string:schedule_id>", methods=["PUT"])
def api_update_schedule(schedule_id):
    data = request.get_json() or {}
    schedules = load_schedules()
    if schedule_id in schedules:
        existing_schedule = schedules[schedule_id]
        new_name = data.get("name") or existing_schedule.get("name") or schedule_id
        
        other_ids = {sid for sid in schedules.keys() if sid != schedule_id}
        new_sid = generate_schedule_slug(new_name, other_ids, current_id=schedule_id)

        updated_schedule = {
            "id": new_sid,
            "enabled": existing_schedule.get("enabled", True),
            "order": existing_schedule.get("order", 9999),
            **data
        }
        updated_schedule["id"] = new_sid

        for optional_key in (
            "category", "calendar_entity", "calendar_rules", "calendar_logic",
            "choose_options", "condition", "time_ranges", "entity_guards",
            "additional_actions", "device_triggers", "solar_elevation",
            "end_solar_elevation", "position", "temperature", "preset_mode",
            "swing_mode", "actions", "random_window", "interval_seconds",
            "ai_config", "notification_config", "workday_rule_workdays",
            "workday_rule_weekends", "workday_rule_holidays", "workday_sensor",
            "condition_domain", "condition_entity", "condition_state",
            "condition_time_start", "condition_time_end",
            "enable_retry", "retry_attempts", "retry_delay"
        ):
            if data.get(optional_key) in (None, "", []):
                updated_schedule.pop(optional_key, None)

        if new_sid != schedule_id:
            old_file_path = os.path.join(get_schedules_dir(), f"{schedule_id}.json")
            if os.path.exists(old_file_path):
                try: os.remove(old_file_path)
                except Exception: pass

            old_trace_path = os.path.join(get_traces_dir(), f"{schedule_id}.json")
            new_trace_path = os.path.join(get_traces_dir(), f"{new_sid}.json")
            if os.path.exists(old_trace_path):
                try: os.replace(old_trace_path, new_trace_path)
                except Exception: pass

            with TRACE_LOCK:
                if schedule_id in TRACE_HISTORY:
                    TRACE_HISTORY[new_sid] = TRACE_HISTORY.pop(schedule_id)

        save_single_schedule(updated_schedule)
        log.info("Updated schedule '%s' (id=%s)", updated_schedule.get("name"), new_sid)
        return jsonify(updated_schedule)
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>", methods=["DELETE"])
def api_delete_schedule(schedule_id):
    delete_single_schedule_file(schedule_id)
    return jsonify({"message": "Deleted"})

@app.route("/api/schedules/<string:schedule_id>/export", methods=["GET"])
def api_export_single_schedule(schedule_id):
    schedules = load_schedules()
    if schedule_id in schedules:
        sched = schedules[schedule_id]
        json_str = json.dumps(sched, indent=2, ensure_ascii=False)
        return Response(
            json_str,
            mimetype="application/json",
            headers={"Content-Disposition": f"attachment;filename={schedule_id}.json"}
        )
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>/toggle", methods=["POST"])
def api_toggle_schedule(schedule_id):
    schedules = load_schedules()
    if schedule_id in schedules:
        sched = schedules[schedule_id]
        sched["enabled"] = not sched.get("enabled", True)
        save_single_schedule(sched)
        return jsonify({"enabled": sched["enabled"]})
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>/run", methods=["POST"])
def api_run_schedule_now(schedule_id):
    schedules = load_schedules()
    if schedule_id in schedules:
        threading.Thread(
            target=run_scheduled_action,
            args=(schedule_id, schedules[schedule_id], "start", None, "manual", "Manual Run Start Action from UI"),
            daemon=True
        ).start()
        return jsonify({"message": "Triggered."})
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>/run_end", methods=["POST"])
def api_run_schedule_end_now(schedule_id):
    schedules = load_schedules()
    if schedule_id in schedules:
        threading.Thread(
            target=run_scheduled_action,
            args=(schedule_id, schedules[schedule_id], "end", None, "manual", "Manual Run End Action from UI"),
            daemon=True
        ).start()
        return jsonify({"message": "End action triggered."})
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>/run_branch/<string:branch_id>", methods=["POST"])
def api_run_schedule_branch_now(schedule_id, branch_id):
    schedules = load_schedules()
    if schedule_id in schedules:
        sched = schedules[schedule_id]
        branches = sched.get("choose_options") or []
        branch = next((b for b in branches if str(b.get("id")) == str(branch_id)), None)
        if not branch:
            return jsonify({"message": f"Branch '{branch_id}' not found"}), 404

        branch_name = branch.get("name", "Branch")
        branch_entities = branch.get("entities")
        branch_service = branch.get("service")

        threading.Thread(
            target=run_scheduled_action,
            args=(
                schedule_id, sched, "start", branch_entities,
                "manual_branch", f"Manual Run Branch '{branch_name}' from UI",
                None, branch_service
            ),
            daemon=True
        ).start()
        return jsonify({"message": f"Branch '{branch_name}' triggered."})
    return jsonify({"message": "Schedule not found"}), 404

@app.route("/api/entities", methods=["GET"])
def api_get_entities():
    if not SUPERVISOR_TOKEN: return jsonify({"message": "Backend config error"}), 500
    try:
        resp = requests.get(f"{HA_BASE_URL}/states", headers=HA_HEADERS, timeout=10)
        resp.raise_for_status()
        return jsonify(resp.json())
    except requests.RequestException:
        return jsonify({"message": "Could not fetch entities"}), 502

@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def serve_react(path):
    if path.startswith("api/"): abort(404)
    if path and os.path.exists(os.path.join(app.static_folder, path)):
        return send_from_directory(app.static_folder, path)
    return send_from_directory(app.static_folder, "index.html")

if __name__ == "__main__":
    print("🚀 [STARTUP] main.py entrypoint reached, starting initialization...", flush=True)
    try:
        log.info("Starting scheduler (main)...")
        configured_dir = get_schedules_dir()
        log.info(f"📂 Schedules directory active: '{configured_dir}'")
        migrate_legacy_storage_if_needed()
        try:
            with SUN_LOCK:
                SUN_ATTRS = get_current_sun_attrs() or {}
                SUN_LAST_REFRESH_LOCAL_DATE = datetime.now(timezone.utc).astimezone().date()
                LIVE_SOLAR_ELEVATION = SUN_ATTRS.get("elevation")
        except Exception as e:
            log.warning(f"Could not load initial sun attributes: {e}")
            
        reload_schedules_cache()
        check_startup_catchup()
        
        threading.Thread(target=run_pending_tasks, daemon=True).start()
        threading.Thread(target=check_interval_schedules, daemon=True).start()
        threading.Thread(target=start_ha_websocket, daemon=True).start()
        
        log.info("Starting Flask server on port 5000...")
        serve(app, host="0.0.0.0", port=5000)
    except Exception as err:
        print(f"❌ [CRITICAL STARTUP ERROR] Backend crashed: {err}", file=sys.stderr, flush=True)
        traceback.print_exc(file=sys.stderr)
        time.sleep(15)
        sys.exit(1)