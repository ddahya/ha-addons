# scheduler_unified/backend/main.py
import os
import json
import logging
import threading
import time
import uuid
import collections
import glob
import websocket
from datetime import datetime, timedelta, timezone

import requests
from flask import Flask, jsonify, request, send_from_directory, abort
from waitress import serve

# --- Logging Setup ---
LOG_LEVEL = logging.INFO
logging.basicConfig(level=LOG_LEVEL, format="%(asctime)s - %(levelname)s - %(message)s")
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

def get_configured_path():
    """ Reads the path setting from options.json or environment variables """
    if os.path.exists(OPTIONS_FILE):
        try:
            with open(OPTIONS_FILE, "r") as f:
                options = json.load(f)
                val = options.get("schedule_file_path") or options.get("schedule_file") or options.get("schedules_dir")
                if val and str(val).strip():
                    return str(val).strip()
        except Exception as e:
            log.warning(f"Could not read options.json: {e}")

    return os.environ.get("SCHEDULE_FILE", DEFAULT_LEGACY_FILE)

def get_schedules_dir():
    """ Determines the target directory for storing individual schedule JSON files """
    cfg = get_configured_path()
    
    if cfg.endswith(".json") or (os.path.exists(cfg) and os.path.isfile(cfg)):
        base_dir = os.path.dirname(cfg)
        if not base_dir or base_dir == "/":
            return DEFAULT_DATA_DIR
        return os.path.join(base_dir, "schedules")
    else:
        return cfg.rstrip("/\\")

def get_legacy_schedule_file_path():
    """ Finds the legacy single schedules.json file if it exists """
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
    legacy_file = get_legacy_schedule_file_path()
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    
    if os.path.exists(legacy_file) and os.path.isfile(legacy_file) and os.path.getsize(legacy_file) > 0:
        try:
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
            os.rename(legacy_file, backup_path)
            log.info(f"✅ Successfully migrated {count} schedules to '{schedules_dir}'. Archived legacy file to '{backup_path}'.")
        except Exception as e:
            log.exception(f"❌ Error during storage migration from '{legacy_file}': {e}")

def load_schedules():
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    schedules = {}
    
    json_files = [f for f in glob.glob(os.path.join(schedules_dir, "*.json")) if os.path.isfile(f) and not f.endswith("*.json")]
    
    if not json_files:
        legacy_file = get_legacy_schedule_file_path()
        backup_file = legacy_file + ".migrated_bak"
        file_to_read = legacy_file if (os.path.exists(legacy_file) and os.path.isfile(legacy_file)) else backup_file if (os.path.exists(backup_file) and os.path.isfile(backup_file)) else None
        
        if file_to_read and os.path.exists(file_to_read) and os.path.isfile(file_to_read) and os.path.getsize(file_to_read) > 0:
            try:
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
                log.error(f"Error in fail-safe legacy read from '{file_to_read}': {e}")

    for file_path in json_files:
        try:
            with open(file_path, "r", encoding="utf-8") as f:
                item = json.load(f)
                if isinstance(item, dict) and "id" in item:
                    schedules[item["id"]] = item
        except Exception as e:
            log.error(f"❌ Failed to parse schedule file '{file_path}': {e}. Skipping this file.")
            
    return schedules

def save_single_schedule(schedule_data):
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    sid = schedule_data["id"]
    file_path = os.path.join(schedules_dir, f"{sid}.json")
    temp_path = file_path + ".tmp"
    
    with open(temp_path, "w", encoding="utf-8") as f:
        json.dump(schedule_data, f, indent=4, ensure_ascii=False)
    os.rename(temp_path, file_path)
    reload_schedules_cache()

def delete_single_schedule_file(sid):
    schedules_dir = get_schedules_dir()
    file_path = os.path.join(schedules_dir, f"{sid}.json")
    if os.path.exists(file_path):
        os.remove(file_path)
    reload_schedules_cache()

def save_schedules(schedules_dict):
    for sid, data in schedules_dict.items():
        data["id"] = sid
        save_single_schedule(data)


# -------------------------------------------------------------
# HA UTILITIES & EVENT BUS
# -------------------------------------------------------------
SUPERVISOR_TOKEN = os.environ.get("SUPERVISOR_TOKEN")
HA_BASE_URL = "http://supervisor/core/api"
HA_HEADERS = {"Authorization": f"Bearer {SUPERVISOR_TOKEN}" if SUPERVISOR_TOKEN else "", "content-type": "application/json"}

LAST_CHECK_UTC = datetime.now(timezone.utc) - timedelta(minutes=1)
SUN_ATTRS = {}
SUN_LOCK = threading.Lock()
SUN_LAST_REFRESH_LOCAL_DATE = None
WARNED_TRIGGERS = set()

ha_ws = None
ha_ws_id = 1
ha_subscriptions = {}
event_buffers = {}

SCHEDULES_CACHE = {}
CACHE_LOCK = threading.Lock()

LAST_TRIGGERED_TIMESTAMPS = {}
COOLDOWN_LOCK = threading.Lock()

ACTIVE_AUTO_OFF_TIMERS = {}
TIMER_LOCK = threading.Lock()

UI_BUILD_DIR = "/app/frontend"
app = Flask(__name__, static_folder=UI_BUILD_DIR, static_url_path="")


def get_entity_state(entity_id):
    if not SUPERVISOR_TOKEN or not entity_id: return ""
    try:
        resp = requests.get(f"{HA_BASE_URL}/states/{entity_id}", headers=HA_HEADERS, timeout=5)
        if resp.status_code == 200:
            return str(resp.json().get("state", "")).lower()
    except Exception: pass
    return ""

def is_subset(sub, superset):
    if isinstance(sub, dict) and isinstance(superset, dict):
        return all(k in superset and is_subset(sub[k], superset[k]) for k in sub)
    if isinstance(sub, list) and isinstance(superset, list): return sub == superset
    return sub == superset

def evaluate_numeric_operator(operator, current_state_str, target_state_str):
    try:
        cur_f = float(current_state_str)
        tgt_f = float(target_state_str)
        if operator == "<": return cur_f < tgt_f
        if operator == ">": return cur_f > tgt_f
    except (ValueError, TypeError):
        pass
    return str(current_state_str).strip().lower() == str(target_state_str).strip().lower()

def rule_eval(operator, val_str, target_str):
    if operator == "==":
        return str(val_str).strip().lower() == str(target_str).strip().lower()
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

def evaluate_workday_and_calendar_filters(sched):
    workdays_allowed = sched.get("workday_rule_workdays", True)
    weekends_allowed = sched.get("workday_rule_weekends", True)
    holidays_allowed = sched.get("workday_rule_holidays", True)
    workday_sensor = sched.get("workday_sensor") or "binary_sensor.workday"
    
    current_workday_state = get_entity_state(workday_sensor)
    if current_workday_state:
        if not workdays_allowed and current_workday_state == "on": return False
        if not weekends_allowed and current_workday_state == "off": return False

    calendar_entity = sched.get("calendar_entity")
    if calendar_entity:
        cal_state = get_entity_state(calendar_entity)
        if cal_state != "on": return False

    return True

def evaluate_cooldown_rate_limit(schedule_id, sched):
    cooldown_sec = sched.get("cooldown_seconds")
    if not cooldown_sec or not isinstance(cooldown_sec, (int, float)) or cooldown_sec <= 0:
        return True

    now_time = time.time()
    with COOLDOWN_LOCK:
        last_time = LAST_TRIGGERED_TIMESTAMPS.get(schedule_id, 0)
        if now_time - last_time < cooldown_sec:
            return False
        LAST_TRIGGERED_TIMESTAMPS[schedule_id] = now_time

    return True


def start_ha_websocket():
    global ha_ws, ha_ws_id, ha_subscriptions
    if not SUPERVISOR_TOKEN: return

    ws_url = HA_BASE_URL.replace("http://", "ws://").replace("https://", "wss://").replace("/core/api", "/core/websocket")

    def on_message(ws, message):
        try:
            data = json.loads(message)
            if data.get("type") == "auth_required": ws.send(json.dumps({"type": "auth", "access_token": SUPERVISOR_TOKEN}))
            elif data.get("type") == "auth_ok":
                log.info("Event Bus connected successfully.")
                for evt_type in list(event_buffers.keys()): _do_subscribe(ws, evt_type)
            elif data.get("type") == "event":
                event_data_full = data.get("event", {})
                evt_type = event_data_full.get("event_type")
                evt_data_payload = event_data_full.get("data", {})

                if evt_type in event_buffers:
                    event_buffers[evt_type].append({ "id": str(uuid.uuid4()), "time": datetime.now().isoformat(), "data": event_data_full })

                with CACHE_LOCK: schedules_copy = SCHEDULES_CACHE.copy()

                for sid, sched in schedules_copy.items():
                    if not sched.get("enabled", True): continue
                    if not (sched.get("trigger_device_active") or sched.get("trigger_custom_active")): continue
                    
                    target_event_type = sched.get("event_type") if sched.get("trigger_custom_active") else "state_changed"
                    if target_event_type != evt_type: continue

                    trigger_matched = False
                    trigger_specific_entities = None
                    
                    all_dev_triggers = list(sched.get("device_triggers") or [])
                    for tr in (sched.get("time_ranges") or []):
                        if tr.get("device_triggers"):
                            all_dev_triggers.extend(tr.get("device_triggers"))

                    if evt_type == "state_changed" and sched.get("trigger_device_active"):
                        evt_entity = evt_data_payload.get("entity_id")
                        new_state_obj = evt_data_payload.get("new_state")
                        old_state_obj = evt_data_payload.get("old_state")

                        if not new_state_obj: continue

                        new_state_val = str(new_state_obj.get("state", "")).lower() if isinstance(new_state_obj, dict) else str(new_state_obj).lower()
                        old_state_val = str(old_state_obj.get("state", "")).lower() if isinstance(old_state_obj, dict) else str(old_state_obj).lower()
                        
                        matching_rules = [t for t in all_dev_triggers if t.get("entity_id") == evt_entity]
                        if not matching_rules: continue

                        has_edge_transition = any(is_rule_edge_trigger(rule, old_state_val, new_state_val) for rule in matching_rules)
                        
                        if has_edge_transition:
                            matched_rule = next((r for r in matching_rules if is_rule_edge_trigger(r, old_state_val, new_state_val)), None)
                            if matched_rule and matched_rule.get("entities"):
                                trigger_specific_entities = matched_rule.get("entities")

                            logic = sched.get("device_trigger_logic", "or")
                            if logic == "or":
                                trigger_matched = True
                            elif logic == "and":
                                all_others_ok = True
                                for other in all_dev_triggers:
                                    if other.get("entity_id") == evt_entity: continue
                                    curr_state = get_entity_state(other.get("entity_id"))
                                    op = other.get("operator", "==")
                                    t_val = str(other.get("to_state", "")).strip().lower()
                                    if not rule_eval(op, curr_state, t_val):
                                        all_others_ok = False
                                        break
                                if all_others_ok:
                                    trigger_matched = True
                    else:
                        filter_str = sched.get("event_data_filter", "").strip()
                        if not filter_str: trigger_matched = True
                        else:
                            try:
                                filter_dict = json.loads(filter_str)
                                if is_subset(filter_dict, evt_data_payload): trigger_matched = True
                            except json.JSONDecodeError: pass

                    if trigger_matched:
                        now_local = datetime.now(timezone.utc).astimezone()
                        today_code = now_local.strftime("%a").lower()
                        configured_days = [d.strip().lower() for d in (sched.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                        
                        if today_code not in configured_days: continue
                        if not evaluate_workday_and_calendar_filters(sched): continue
                        if not evaluate_cooldown_rate_limit(sid, sched): continue
                        if sched.get("condition") and not evaluate_ha_template(sched["condition"]): continue

                        log.info(f"⚡ Event matched! Triggering '{sched.get('name')}'")
                        threading.Thread(target=run_scheduled_action, args=(sid, sched, "start", trigger_specific_entities), daemon=True).start()
        except Exception as e: log.error(f"Error handling websocket message: {e}")

    def on_error(ws, error): log.error(f"Event Bus error: {error}")
    def on_close(ws, close_status_code, close_msg): log.info("Event Bus disconnected. Reconnecting...")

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
        except: pass
        time.sleep(5)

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
    schedules = load_schedules()
    with CACHE_LOCK: SCHEDULES_CACHE = schedules
    for sid, sched in schedules.items():
        if sched.get("enabled", True) and (sched.get("trigger_device_active") or sched.get("trigger_custom_active")):
            evt_type = sched.get("event_type", "state_changed") if sched.get("trigger_custom_active") else "state_changed"
            if evt_type: subscribe_to_event(evt_type)

def evaluate_ha_template(template_string: str) -> bool:
    if not SUPERVISOR_TOKEN: return False
    try:
        resp = requests.post(f"{HA_BASE_URL}/template", headers=HA_HEADERS, json={"template": template_string}, timeout=10)
        resp.raise_for_status()
        return resp.text.strip().lower() in ("true", "on", "1", "yes")
    except requests.RequestException:
        return False

def call_home_assistant_service(domain, service, data=None):
    if not SUPERVISOR_TOKEN: return False
    url = f"{HA_BASE_URL}/services/{domain}/{service}"
    payload = data.copy() if data else {}
    log.debug(f"Sending service call {domain}.{service} with payload: {json.dumps(payload)}")

    try:
        resp = requests.post(url, headers=HA_HEADERS, json=payload, timeout=15)
        resp.raise_for_status()
        log.debug(f"Called service {domain}.{service} (entity_id={payload.get('entity_id')}) successfully")
        return True
    except requests.RequestException as e:
        log.error(f"Error calling service {domain}.{service}: {e}")
        return False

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

def get_opposite_service(start_service: str):
    if not start_service or "." not in start_service: return None
    domain, svc = start_service.split(".", 1)
    opposites = { "turn_on": "turn_off", "turn_off": "turn_on", "open_cover": "close_cover", "close_cover": "open_cover", "lock": "unlock", "unlock": "lock" }
    if svc in opposites: return f"{domain}.{opposites[svc]}"
    if domain == "climate": return "climate.turn_off"
    return None

def compute_today_sun_trigger(sun_attrs, sun_event, offset_td, now_local):
    if not sun_attrs: return None
    key = "next_rising" if sun_event == "sunrise" else "next_setting"
    time_str = sun_attrs.get(key)
    if not time_str: return None
    try:
        base_dt = datetime.fromisoformat(time_str).astimezone()
        if base_dt.date() > now_local.date(): base_dt -= timedelta(days=1)
        return (base_dt + offset_td).astimezone(timezone.utc)
    except Exception: return None

def pretty_local_time(dt_utc):
    if not dt_utc: return "Time Unavailable"
    return dt_utc.astimezone().strftime("%H:%M %Z")

def _auto_off_callback(schedule_id, details):
    name = details.get("name", "N/A")
    log.info(f"⌛ Auto-off timer expired for '{name}'. Executing end action.")
    threading.Thread(target=run_scheduled_action, args=(schedule_id, details, "end"), daemon=True).start()
    with TIMER_LOCK: ACTIVE_AUTO_OFF_TIMERS.pop(schedule_id, None)

def execute_single_action(domain, service_call, entity_ids, details_dict, which="start"):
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
            custom_actions = json.loads(details_dict["actions"])
            if isinstance(custom_actions, dict): data_base.update(custom_actions)
        except json.JSONDecodeError: pass
            
    for entity_id in entity_ids:
        call_home_assistant_service(domain, service_call, {**data_base, "entity_id": entity_id})

def run_scheduled_action(schedule_id, details, which="start", custom_entities=None):
    name = details.get("name", "N/A")
    log.info(f"Executing {which} action for '{name}' (id={schedule_id})") 
    
    if which == "end" and not details.get("enable_end_time", False) and not details.get("auto_off_delay"): return

    service_call = details.get("service") if which == "start" else get_opposite_service(details.get("service"))
    
    if custom_entities and len(custom_entities) > 0:
        entity_ids = custom_entities if isinstance(custom_entities, list) else [e.strip() for e in str(custom_entities).split(",") if e.strip()]
    else:
        entities_str = details.get("entities")
        entity_ids = [e.strip() for e in str(entities_str).split(",") if e.strip()] if entities_str else []

    if service_call and entity_ids and "." in service_call:
        domain, svc = service_call.split(".", 1)
        execute_single_action(domain, svc, entity_ids, details, which=which)

    additional = details.get("additional_actions") or []
    if isinstance(additional, list) and len(additional) > 0 and which == "start":
        for idx, act in enumerate(additional):
            delay_sec = float(act.get("delay", 2))
            log.debug(f"Pausing {delay_sec}s before sequence step {idx+2}...")
            time.sleep(delay_sec)
            act_svc_full = act.get("service")
            act_entities = act.get("entities") or entity_ids
            if isinstance(act_entities, str): act_entities = [e.strip() for e in act_entities.split(",") if e.strip()]
            if not act_svc_full or not act_entities or "." not in act_svc_full: continue
            d, s = act_svc_full.split(".", 1)
            execute_single_action(d, s, act_entities, act, which=which)

    auto_off_delay = details.get("auto_off_delay")
    if which == "start" and auto_off_delay and isinstance(auto_off_delay, (int, float)) and auto_off_delay > 0:
        with TIMER_LOCK:
            if schedule_id in ACTIVE_AUTO_OFF_TIMERS:
                try: 
                    ACTIVE_AUTO_OFF_TIMERS[schedule_id].cancel()
                    log.debug(f"Resetting existing auto-off timer for '{name}' ({auto_off_delay}s)")
                except Exception: pass
            t = threading.Timer(float(auto_off_delay), _auto_off_callback, args=[schedule_id, details])
            ACTIVE_AUTO_OFF_TIMERS[schedule_id] = t
            t.start()
            log.debug(f"Started auto-off timer for '{name}' ({auto_off_delay}s)")

def find_triggers_for_schedule(details, now_local, sun_attrs):
    triggers = []
    
    time_ranges = details.get("time_ranges") or []
    if not time_ranges:
        time_ranges = [{
            "start_time": details.get("start_time"),
            "sun_event": details.get("sun_event"),
            "sun_offset": details.get("sun_offset"),
            "enable_end_time": details.get("enable_end_time"),
            "end_time": details.get("end_time"),
            "end_time_trigger": details.get("end_time_trigger"),
            "end_sun_event": details.get("end_sun_event"),
            "end_sun_offset": details.get("end_sun_offset"),
            "entities": None
        }]

    for tr in time_ranges:
        tr_entities = tr.get("entities")
        if tr.get("sun_event"):
            off_td = parse_offset(tr.get("sun_offset", ""))
            trig = compute_today_sun_trigger(sun_attrs, tr.get("sun_event"), off_td, now_local)
            if trig: triggers.append((trig, "start", f"{tr['sun_event'].capitalize()} {tr.get('sun_offset', '')}".strip(), tr_entities))
        elif tr.get("start_time"):
            try:
                h, m = map(int, tr["start_time"].split(":"))
                triggers.append((now_local.replace(hour=h, minute=m, second=0, microsecond=0).astimezone(timezone.utc), "start", tr["start_time"], tr_entities))
            except Exception: pass
            
        if tr.get("enable_end_time", False):
            if tr.get("end_time_trigger") == "sun" and tr.get("end_sun_event"):
                eo = parse_offset(tr.get("end_sun_offset", ""))
                trig = compute_today_sun_trigger(sun_attrs, tr.get("end_sun_event"), eo, now_local)
                if trig: triggers.append((trig, "end", f"{tr['end_sun_event'].capitalize()} {tr.get('end_sun_offset', '')}".strip(), tr_entities))
            elif tr.get("end_time"):
                try:
                    h, m = map(int, tr["end_time"].split(":"))
                    triggers.append((now_local.replace(hour=h, minute=m, second=0, microsecond=0).astimezone(timezone.utc), "end", tr["end_time"], tr_entities))
                except Exception: pass

    return triggers

def check_startup_catchup():
    schedules = load_schedules()
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()
    with SUN_LOCK: sun = SUN_ATTRS.copy()

    log.info("Checking Boot Catch-Up state synchronization for active schedules...")
    for sid, details in schedules.items():
        if not details.get("enabled", True) or not details.get("boot_catchup_enabled", True): continue
        if not (details.get("trigger_time_active") or details.get("trigger_sun_active")): continue
        
        triggers = find_triggers_for_schedule(details, now_local, sun)
        starts = [t for t in triggers if t[1] == "start"]
        ends = [t for t in triggers if t[1] == "end"]

        if starts and ends:
            start_utc = starts[0][0]
            end_utc = ends[0][0]
            custom_ents = starts[0][3]
            if start_utc <= now_utc <= end_utc:
                primary_entity = (custom_ents[0] if custom_ents and len(custom_ents) > 0 else (details.get("entities") or "").split(",")[0]).strip()
                curr_state = get_entity_state(primary_entity)
                if curr_state != "on" and curr_state != "heat":
                    log.info(f"🔄 Boot Catch-Up: Enforcing active schedule window for '{details.get('name')}'")
                    threading.Thread(target=run_scheduled_action, args=(sid, details, "start", custom_ents), daemon=True).start()


def check_schedule():
    global LAST_CHECK_UTC, SUN_ATTRS, SUN_LAST_REFRESH_LOCAL_DATE, WARNED_TRIGGERS
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()
    with SUN_LOCK:
        if not SUN_ATTRS or SUN_LAST_REFRESH_LOCAL_DATE != now_local.date():
            SUN_ATTRS = get_current_sun_attrs() or {}
            SUN_LAST_REFRESH_LOCAL_DATE = now_local.date()
            WARNED_TRIGGERS.clear()
            
    with CACHE_LOCK: schedules_copy = SCHEDULES_CACHE.copy()
        
    for sid, details in schedules_copy.items():
        if not (details.get("trigger_time_active") or details.get("trigger_sun_active") or details.get("trigger_type") == "time"): continue
        if not details.get("enabled", True) or now_local.strftime("%a").lower() not in (details.get("days", "") or ""): continue
        if not evaluate_workday_and_calendar_filters(details): continue

        triggers = find_triggers_for_schedule(details, now_local, SUN_ATTRS)
        for trig_item in triggers:
            trigger_utc = trig_item[0]
            which = trig_item[1]
            desc = trig_item[2]
            custom_ents = trig_item[3] if len(trig_item) > 3 else None
            
            if not trigger_utc: continue
            
            delta = trigger_utc - now_utc
            warn_key = (sid, which, trigger_utc.date())
            if timedelta(seconds=0) < delta <= timedelta(seconds=80) and warn_key not in WARNED_TRIGGERS:
                log.debug("🕐 Upcoming: Schedule '%s' (%s) will run in ~1 minute at %s (%s)", details.get("name", "N/A"), which, pretty_local_time(trigger_utc), desc)
                WARNED_TRIGGERS.add(warn_key)

            if LAST_CHECK_UTC < trigger_utc <= now_utc:
                if which == "start" and details.get("condition") and not evaluate_ha_template(details["condition"]): continue
                log.info("✅ Triggering schedule '%s' (%s) at %s", details.get("name", "N/A"), which, pretty_local_time(trigger_utc))
                threading.Thread(target=run_scheduled_action, args=(sid, details, which, custom_ents), daemon=True).start()
                
    LAST_CHECK_UTC = now_utc

def sleep_until_next_minute():
    """ Calculates exact remaining microseconds and sleeps until the top of the next minute (:00.000) """
    now = datetime.now()
    sleep_seconds = 60.0 - now.second - (now.microsecond / 1_000_000.0)
    if sleep_seconds <= 0.05:
        sleep_seconds += 60.0
    time.sleep(sleep_seconds)

def run_pending_tasks():
    # Initial startup check after 1 second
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

@app.route("/api/sun/<string:date_str>", methods=["GET"])
def api_get_sun(date_str):
    global SUN_ATTRS
    with SUN_LOCK:
        if not SUN_ATTRS or "next_rising" not in SUN_ATTRS:
            fresh_attrs = get_current_sun_attrs()
            if fresh_attrs: SUN_ATTRS = fresh_attrs
    if SUN_ATTRS:
        return jsonify({"sunrise_utc": SUN_ATTRS.get("next_rising"), "sunset_utc": SUN_ATTRS.get("next_setting")})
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
                save_single_schedule(sched)
            except Exception: pass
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
        if sched.get("category") == category:
            sched["enabled"] = enabled
            save_single_schedule(sched)
            updated += 1

    log.info(f"Global Category Toggle: set '{category}' to enabled={enabled} across {updated} schedules.")
    return jsonify({"message": f"Updated {updated} schedules for category '{category}'."})

@app.route("/api/schedules/import", methods=["POST"])
def api_import_schedules():
    data = request.get_json()
    overwrite = request.args.get("overwrite", "false").lower() == "true"
    
    if overwrite:
        for old_file in glob.glob(os.path.join(get_schedules_dir(), "*.json")):
            os.remove(old_file)

    if isinstance(data, list):
        for item in data:
            if isinstance(item, dict):
                sid = item.get("id") or str(uuid.uuid4())
                item["id"] = sid
                save_single_schedule(item)
    elif isinstance(data, dict):
        for sid, item in data.items():
            if isinstance(item, dict):
                item["id"] = sid
                save_single_schedule(item)

    log.info("Imported schedules successfully into directory storage.")
    return jsonify({"message": "Schedules imported successfully."})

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
        if schedule.get("trigger_time_active") or schedule.get("trigger_sun_active") or schedule.get("trigger_type", "time") == "time":
            is_in_date_range = True
            if schedule.get("enable_date_range"):
                try:
                    sd = datetime.strptime(schedule["start_date"], "%Y-%m-%d").date()
                    ed = datetime.strptime(schedule["end_date"], "%Y-%m-%d").date()
                    if not (sd <= now_local.date() <= ed):
                        is_in_date_range = False
                except Exception:
                    is_in_date_range = False

            if schedule.get("enabled", True) and is_in_date_range:
                all_potential_triggers = []
                for i in range(3):
                    check_date_local = now_local + timedelta(days=i)
                    day_name = check_date_local.strftime("%a").lower()
                    allowed_days = [d.strip().lower() for d in (schedule.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                    if day_name in allowed_days:
                        trigs = find_triggers_for_schedule(schedule, check_date_local, sun_attrs)
                        all_potential_triggers.extend([t[0] for t in trigs if t and t[0]])
                
                future = sorted([t for t in all_potential_triggers if t > now_utc])
                if future:
                    next_trigger_utc = future[0].isoformat()

        schedule["next_trigger_utc"] = next_trigger_utc

    schedules_list.sort(key=lambda s: s.get("order", 9999))
    return jsonify(schedules_list)

@app.route("/api/schedules", methods=["POST"])
def api_add_schedule():
    data = request.get_json() or {}
    sid = str(uuid.uuid4())
    new_schedule = {"id": sid, "enabled": True, "order": len(load_schedules()), **data}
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
        updated_schedule = {
            "id": schedule_id,
            "enabled": existing_schedule.get("enabled", True),
            "order": existing_schedule.get("order", 9999),
            **data
        }
        
        if not data.get("category"):
            updated_schedule.pop("category", None)
        if not data.get("calendar_entity"):
            updated_schedule.pop("calendar_entity", None)
        if not data.get("condition"):
            updated_schedule.pop("condition", None)
        if not data.get("time_ranges"):
            updated_schedule.pop("time_ranges", None)
        if not data.get("additional_actions"):
            updated_schedule.pop("additional_actions", None)
        if not data.get("device_triggers"):
            updated_schedule.pop("device_triggers", None)

        save_single_schedule(updated_schedule)
        log.info("Updated schedule '%s'", updated_schedule.get("name"))
        return jsonify(updated_schedule)
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>", methods=["DELETE"])
def api_delete_schedule(schedule_id):
    delete_single_schedule_file(schedule_id)
    return jsonify({"message": "Deleted"})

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
        run_scheduled_action(schedule_id, schedules[schedule_id], which="start")
        return jsonify({"message": "Triggered."})
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>/run_end", methods=["POST"])
def api_run_schedule_end_now(schedule_id):
    schedules = load_schedules()
    if schedule_id in schedules:
        run_scheduled_action(schedule_id, schedules[schedule_id], which="end")
        return jsonify({"message": "End action triggered."})
    return jsonify({"message": "Not found"}), 404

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
    log.info("Starting scheduler (main)...")
    migrate_legacy_storage_if_needed()
    
    try:
        with SUN_LOCK:
            SUN_ATTRS = get_current_sun_attrs() or {}
            SUN_LAST_REFRESH_LOCAL_DATE = datetime.now(timezone.utc).astimezone().date()
    except Exception: pass
        
    reload_schedules_cache()
    check_startup_catchup()
    
    threading.Thread(target=run_pending_tasks, daemon=True).start()
    threading.Thread(target=start_ha_websocket, daemon=True).start()
    
    log.info("Starting Flask server...")
    serve(app, host="0.0.0.0", port=5000)