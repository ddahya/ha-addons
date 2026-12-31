"""Flask HTTP API endpoints, Ingress network guard, and React UI serving."""
import os
import glob
import json
import time
import ipaddress
import threading
from datetime import datetime, timedelta, timezone

import requests
from flask import Flask, jsonify, request, send_from_directory, abort, Response

import state
from state import log
from storage import (
    is_valid_schedule_id,
    atomic_write_json,
    get_schedules_dir,
    get_traces_dir,
    load_schedules,
    generate_schedule_slug,
    save_single_schedule,
    delete_single_schedule_file,
    get_runtime_entry,
    save_runtime_state,
    get_traces_for_schedule,
    clear_traces_for_schedule,
    load_persisted_timers,
    remove_persisted_deferred_guard,
)
from home_settings import (
    get_home_settings,
    save_home_settings,
    reconcile_managed_sensors,
    get_managed_sensors_status,
    calibrate_pv_from_ha_history,
    get_house_image_path,
    save_house_image_bytes,
    delete_house_image,
    LIVE_SENSOR_SNAPSHOT,
)
from ha_client import get_entity_state, get_entity_state_obj, get_current_sun_attrs, seed_entity_state_cache
from evaluators import is_within_date_range, is_time_within_window
from notifications import cancel_repeat_notification
from actions import run_scheduled_action
from dynamic_engine import evaluate_dynamic_schedule
from time_engine import find_triggers_for_schedule
from ws_bus import subscribe_to_event, reload_schedules_cache

app = Flask(__name__, static_folder=state.UI_BUILD_DIR, static_url_path="")

@app.before_request
def _restrict_to_ingress_and_internal():
    remote = request.remote_addr
    if not remote:
        return None
    try:
        ip_obj = ipaddress.ip_address(remote)
        if any(ip_obj in net for net in state.ALLOWED_INTERNAL_NETS):
            return None
    except ValueError:
        pass
    log.warning(f"Blocked unauthorized direct request from external IP: {remote} ({request.method} {request.path})")
    return jsonify({"message": "Forbidden"}), 403



@app.route("/api/logs", methods=["GET"])
def api_get_logs():
    return jsonify(list(state.log_memory_handler.buffer))

@app.route("/api/ha_services", methods=["GET"])
def api_get_ha_services():
    if not state.SUPERVISOR_TOKEN: return jsonify({"domains": {}, "notify_services": []})
    try:
        resp = state.HA_SESSION.get(f"{state.HA_BASE_URL}/services", timeout=10)
        resp.raise_for_status()
        raw_list = resp.json()
        domains_map, notify_services = {}, []
        for item in raw_list:
            dom = item.get("domain")
            svcs = item.get("services") or {}
            if not dom: continue
            svc_list = []
            for s_name, s_meta in sorted(svcs.items()):
                full_val = f"{dom}.{s_name}"
                label = s_meta.get("name") or s_name.replace("_", " ").title()
                svc_list.append({"value": full_val, "label": f"{label} ({full_val})", "description": s_meta.get("description", "")})
                if dom == "notify": notify_services.append({"value": full_val, "label": f"{label} ({full_val})"})
            domains_map[dom] = svc_list
        return jsonify({"domains": domains_map, "notify_services": notify_services})
    except Exception as e:
        log.warning(f"Could not fetch /api/services from Home Assistant: {e}")
        return jsonify({"domains": {}, "notify_services": []})

@app.route("/api/schedules/<string:schedule_id>/traces", methods=["GET"])
def api_get_schedule_traces(schedule_id):
    if not is_valid_schedule_id(schedule_id): return jsonify({"message": "Invalid schedule id"}), 400
    return jsonify(get_traces_for_schedule(schedule_id))

@app.route("/api/schedules/<string:schedule_id>/traces", methods=["DELETE"])
def api_clear_schedule_traces(schedule_id):
    if not is_valid_schedule_id(schedule_id): return jsonify({"message": "Invalid schedule id"}), 400
    clear_traces_for_schedule(schedule_id)
    return jsonify({"message": "Traces cleared."})

@app.route("/api/schedules/<string:schedule_id>/clear_override", methods=["POST"])
def api_clear_manual_override(schedule_id):
    if not is_valid_schedule_id(schedule_id): return jsonify({"message": "Invalid schedule id"}), 400
    schedules = load_schedules()
    if schedule_id not in schedules:
        return jsonify({"message": "Not found"}), 404
    rt = get_runtime_entry(schedule_id)
    with state.RUNTIME_STATE_LOCK:
        rt["manual_overrides"].clear()
        rt.get("manual_shade_ceilings", {}).clear()
        rt["override_expires_utc"] = None
        if rt.get("status") == "manual_override":
            rt["status"] = "idle"
            rt["detail"] = "Manual override cleared by user"
    save_runtime_state()
    sched = schedules[schedule_id]
    if sched.get("use_dynamic_mode") and sched.get("enabled", True):
        threading.Thread(target=evaluate_dynamic_schedule, args=(schedule_id, sched, True, "Manual Override Cleared"), daemon=True).start()
    return jsonify({"message": "Manual override cleared and schedule reconciled."})

@app.route("/api/sun/<string:date_str>", methods=["GET"])
def api_get_sun(date_str):
    with state.SUN_LOCK:
        if not state.SUN_ATTRS or "next_rising" not in state.SUN_ATTRS:
            fresh_attrs = get_current_sun_attrs()
            if fresh_attrs: state.SUN_ATTRS = fresh_attrs
    if state.SUN_ATTRS:
        return jsonify({
            "sunrise_utc": state.SUN_ATTRS.get("next_rising"),
            "sunset_utc": state.SUN_ATTRS.get("next_setting"),
            "elevation": state.LIVE_SOLAR_ELEVATION if state.LIVE_SOLAR_ELEVATION is not None else state.SUN_ATTRS.get("elevation")
        })
    return jsonify({"message": "Could not fetch sun info"}), 502

@app.route("/api/events/available", methods=["GET"])
def api_get_available_events():
    if not state.SUPERVISOR_TOKEN: return jsonify([])
    try:
        resp = state.HA_SESSION.get(f"{state.HA_BASE_URL}/events", timeout=10)
        resp.raise_for_status()
        return jsonify(sorted([e.get("event") for e in resp.json() if "event" in e]))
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
    if event_type not in state.event_buffers: return jsonify([])
    buffer = list(state.event_buffers[event_type])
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
        if not is_valid_schedule_id(sid): continue
        file_path = os.path.join(schedules_dir, f"{sid}.json")
        if os.path.exists(file_path):
            try:
                with open(file_path, "r", encoding="utf-8") as f: sched = json.load(f)
                sched["order"] = i
                save_single_schedule(sched, reload_cache=False)
            except Exception: pass
    reload_schedules_cache()
    return jsonify({"message": "Order saved."})

@app.route("/api/categories/toggle", methods=["POST"])
def api_toggle_category():
    data = request.get_json() or {}
    category, enabled = data.get("category"), data.get("enabled", True)
    if not category: return jsonify({"error": "Category required"}), 400
    schedules = load_schedules()
    updated = 0
    for sid, sched in schedules.items():
        if isinstance(sched, dict) and sched.get("category") == category:
            sched["enabled"] = enabled
            save_single_schedule(sched, reload_cache=False)
            updated += 1
    reload_schedules_cache()
    return jsonify({"message": f"Updated {updated} schedules for category '{category}'."})

@app.route("/api/schedules/import", methods=["POST"])
def api_import_schedules():
    data = request.get_json()
    if data is None: return jsonify({"message": "Invalid or empty JSON payload."}), 400
    overwrite = request.args.get("overwrite", "false").lower() == "true"
    schedules_dir = get_schedules_dir()
    os.makedirs(schedules_dir, exist_ok=True)
    if isinstance(data, dict):
        if "schedules" in data and isinstance(data["schedules"], (list, dict)): data = data["schedules"]
        elif "data" in data and isinstance(data["data"], (list, dict)): data = data["data"]

    schedules_to_import = []
    if isinstance(data, list):
        schedules_to_import = [item for item in data if isinstance(item, dict)]
    elif isinstance(data, dict):
        is_single = any(k in data for k in ("service", "domain", "choose_options", "device_triggers", "dynamic_config", "entities", "days")) or (
            "name" in data and not any(isinstance(v, dict) and ("service" in v or "domain" in v) for v in data.values())
        )
        if is_single: schedules_to_import.append(data)
        else:
            for sid, item in data.items():
                if isinstance(item, dict):
                    if not item.get("id"): item["id"] = sid
                    schedules_to_import.append(item)

    if not schedules_to_import:
        return jsonify({"message": "No valid schedule objects found in the imported file."}), 400

    if overwrite:
        for old_file in glob.glob(os.path.join(schedules_dir, "*.json")):
            try: os.remove(old_file)
            except Exception: pass

    existing_ids = set() if overwrite else set(load_schedules().keys())
    saved_count = 0
    for sched in schedules_to_import:
        old_id = sched.get("id")
        name = sched.get("name") or old_id or "schedule"
        new_sid = generate_schedule_slug(name, existing_ids, current_id=old_id if (old_id and old_id == generate_schedule_slug(name)) else None)
        sched["id"] = new_sid
        existing_ids.add(new_sid)
        if old_id and old_id != new_sid and is_valid_schedule_id(old_id):
            old_path = os.path.join(schedules_dir, f"{old_id}.json")
            if os.path.exists(old_path):
                try: os.remove(old_path)
                except Exception: pass
        file_path = os.path.join(schedules_dir, f"{new_sid}.json")
        try:
            atomic_write_json(file_path, sched, indent=4)
            saved_count += 1
        except Exception as e:
            log.error(f"❌ Failed to write schedule file '{file_path}': {e}")

    reload_schedules_cache()
    return jsonify({"message": f"Successfully imported {saved_count} schedule(s) into {schedules_dir}.", "count": saved_count})

@app.route("/api/schedules", methods=["GET"])
def api_get_schedules():
    schedules_dict = load_schedules()
    schedules_list = list(schedules_dict.values())
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()
    now_ts = time.time()
    persisted_timers = load_persisted_timers()
    active_timers_by_sid = {}
    for entry in (persisted_timers.get("hold_timers") or {}).values():
        if not isinstance(entry, dict):
            continue
        esid = entry.get("schedule_id")
        fire_at = float(entry.get("fire_at_ts") or 0)
        if esid and fire_at > now_ts:
            prev = active_timers_by_sid.get(esid)
            if prev is None or fire_at < prev["fire_at_ts"]:
                active_timers_by_sid[esid] = {
                    "type": "hold",
                    "fire_at_ts": fire_at,
                    "fire_at_utc": datetime.fromtimestamp(fire_at, tz=timezone.utc).isoformat(),
                    "detail": entry.get("trigger_desc") or f"Holding {entry.get('entity_id', '')}",
                }
    for esid, entry in (persisted_timers.get("auto_off_timers") or {}).items():
        if not isinstance(entry, dict):
            continue
        fire_at = float(entry.get("fire_at_ts") or 0)
        if esid and fire_at > now_ts:
            prev = active_timers_by_sid.get(esid)
            if prev is None or fire_at < prev["fire_at_ts"]:
                delay_s = entry.get("delay_seconds")
                active_timers_by_sid[esid] = {
                    "type": "auto_off",
                    "fire_at_ts": fire_at,
                    "fire_at_utc": datetime.fromtimestamp(fire_at, tz=timezone.utc).isoformat(),
                    "detail": f"Auto-off countdown ({int(delay_s)}s)" if delay_s else "Auto-off countdown",
                }
    with state.SUN_LOCK:
        sun_attrs = state.SUN_ATTRS.copy() or get_current_sun_attrs() or {}

    for schedule in schedules_list:
        sid = schedule["id"]
        next_trigger_utc = None
        is_dynamic = bool(schedule.get("use_dynamic_mode"))
        is_choose = bool(schedule.get("use_choose_mode") and schedule.get("choose_options"))
        is_time = bool(schedule.get("trigger_time_active") or schedule.get("trigger_sun_active"))
        is_event_only = bool((schedule.get("trigger_device_active") or schedule.get("trigger_custom_active")) and not is_time and not is_choose)

        if is_dynamic:
            rt = get_runtime_entry(sid)
            schedule["dynamic_status"] = {
                "status": rt.get("status", "idle"),
                "target_display": rt.get("target_display", ""),
                "detail": rt.get("detail", ""),
                "override_expires_utc": rt.get("override_expires_utc"),
                "override_count": len(rt.get("manual_overrides") or {})
            }
            if schedule.get("enabled", True):
                dyn_cfg = schedule.get("dynamic_config") or {}
                in_active_window = True
                if dyn_cfg.get("active_start_time") and dyn_cfg.get("active_end_time"):
                    if not is_time_within_window(now_local, dyn_cfg["active_start_time"], dyn_cfg["active_end_time"]):
                        in_active_window = False
                if in_active_window and dyn_cfg.get("active_only_daylight"):
                    if get_entity_state("sun.sun") == "below_horizon":
                        in_active_window = False

                if in_active_window:
                    poll_sec = max(15.0, float(dyn_cfg.get("poll_interval_seconds") or 300))
                    last_e = float(rt.get("last_eval_ts") or time.time())
                    next_ts = max(time.time() + 5, last_e + poll_sec)
                    next_trigger_utc = datetime.fromtimestamp(next_ts, tz=timezone.utc).isoformat()
                elif dyn_cfg.get("active_start_time") and ":" in str(dyn_cfg.get("active_start_time")):
                    try:
                        sh, sm = map(int, str(dyn_cfg["active_start_time"])[:5].split(":"))
                        next_start = now_local.replace(hour=sh, minute=sm, second=0, microsecond=0)
                        if next_start <= now_local:
                            next_start += timedelta(days=1)
                        next_trigger_utc = next_start.astimezone(timezone.utc).isoformat()
                    except Exception:
                        next_trigger_utc = None
        elif schedule.get("enabled", True) and schedule.get("trigger_interval_active") and float(schedule.get("interval_seconds") or 0) >= 5:
            next_trigger_utc = (now_utc + timedelta(seconds=float(schedule["interval_seconds"]))).isoformat()
        elif (is_choose or is_time) and not is_event_only:
            if schedule.get("enabled", True) and is_within_date_range(schedule, now_local):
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
                if future: next_trigger_utc = future[0].isoformat()

        active_timer_info = active_timers_by_sid.get(sid)
        if active_timer_info and schedule.get("enabled", True):
            schedule["active_timer"] = {
                "type": active_timer_info["type"],
                "fire_at_utc": active_timer_info["fire_at_utc"],
                "detail": active_timer_info["detail"],
            }
            if next_trigger_utc is None:
                next_trigger_utc = active_timer_info["fire_at_utc"]
        else:
            schedule["active_timer"] = None

        schedule["next_trigger_utc"] = next_trigger_utc
        traces = get_traces_for_schedule(sid)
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
    if not data.get("category"): new_schedule.pop("category", None)
    save_single_schedule(new_schedule)
    return jsonify(new_schedule), 201

@app.route("/api/schedules/<string:schedule_id>", methods=["PUT"])
def api_update_schedule(schedule_id):
    if not is_valid_schedule_id(schedule_id): return jsonify({"message": "Invalid schedule id"}), 400
    data = request.get_json() or {}
    schedules = load_schedules()
    if schedule_id in schedules:
        existing_schedule = schedules[schedule_id]
        new_name = data.get("name") or existing_schedule.get("name") or schedule_id
        other_ids = {sid for sid in schedules.keys() if sid != schedule_id}
        new_sid = generate_schedule_slug(new_name, other_ids, current_id=schedule_id)
        updated_schedule = {"id": new_sid, "enabled": existing_schedule.get("enabled", True), "order": existing_schedule.get("order", 9999), **data}
        updated_schedule["id"] = new_sid

        for optional_key in (
            "category", "calendar_entity", "calendar_rules", "calendar_logic",
            "choose_options", "dynamic_config", "condition", "time_ranges", "entity_guards",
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
            with state.TRACE_LOCK:
                if schedule_id in state.TRACE_HISTORY: state.TRACE_HISTORY[new_sid] = state.TRACE_HISTORY.pop(schedule_id)
            with state.RUNTIME_STATE_LOCK:
                if schedule_id in state.RUNTIME_STATE:
                    state.RUNTIME_STATE[new_sid] = state.RUNTIME_STATE.pop(schedule_id)
                    save_runtime_state()

        save_single_schedule(updated_schedule)
        log.info("Updated schedule '%s' (id=%s)", updated_schedule.get("name"), new_sid)
        return jsonify(updated_schedule)
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>", methods=["DELETE"])
def api_delete_schedule(schedule_id):
    if not is_valid_schedule_id(schedule_id): return jsonify({"message": "Invalid schedule id"}), 400
    delete_single_schedule_file(schedule_id)
    return jsonify({"message": "Deleted"})

@app.route("/api/schedules/<string:schedule_id>/export", methods=["GET"])
def api_export_single_schedule(schedule_id):
    if not is_valid_schedule_id(schedule_id): return jsonify({"message": "Invalid schedule id"}), 400
    schedules = load_schedules()
    if schedule_id in schedules:
        json_str = json.dumps(schedules[schedule_id], indent=2, ensure_ascii=False)
        return Response(json_str, mimetype="application/json", headers={"Content-Disposition": f"attachment;filename={schedule_id}.json"})
    return jsonify({"message": "Not found"}), 404

@app.route("/api/schedules/<string:schedule_id>/toggle", methods=["POST"])
def api_toggle_schedule(schedule_id):
    if not is_valid_schedule_id(schedule_id): return jsonify({"message": "Invalid schedule id"}), 400
    schedules = load_schedules()
    if schedule_id in schedules:
        sched = schedules[schedule_id]
        sched["enabled"] = not sched.get("enabled", True)
        if not sched["enabled"]:
            cancel_repeat_notification(schedule_id)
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
        branch = next((b for b in (sched.get("choose_options") or []) if str(b.get("id")) == str(branch_id)), None)
        if not branch: return jsonify({"message": f"Branch '{branch_id}' not found"}), 404
        branch_name = branch.get("name", "Branch")
        threading.Thread(
            target=run_scheduled_action,
            args=(schedule_id, sched, "start", branch.get("entities"), "manual_branch", f"Manual Run Branch '{branch_name}' from UI", None, branch.get("service")),
            daemon=True
        ).start()
        return jsonify({"message": f"Branch '{branch_name}' triggered."})
    return jsonify({"message": "Schedule not found"}), 404

@app.route("/api/entities", methods=["GET"])
def api_get_entities():
    if not state.SUPERVISOR_TOKEN: return jsonify({"message": "Backend config error"}), 500
    try:
        resp = state.HA_SESSION.get(f"{state.HA_BASE_URL}/states", timeout=10)
        resp.raise_for_status()
        items = resp.json()
        if isinstance(items, list):
            with state.ENTITY_CACHE_LOCK:
                for item in items:
                    eid = item.get("entity_id")
                    if eid:
                        state.ENTITY_STATE_CACHE[eid] = item
        return jsonify(items)
    except requests.RequestException:
        return jsonify({"message": "Could not fetch entities"}), 502

@app.route("/api/entities/<path:entity_id>", methods=["GET"])
def api_get_single_entity(entity_id):
    obj = get_entity_state_obj(entity_id)
    if obj is None:
        return jsonify({"message": "Entity not found"}), 404
    return jsonify(obj)

@app.route("/api/schedules/reload", methods=["POST"])
def api_reload_schedules():
    reload_schedules_cache()
    with state.CACHE_LOCK:
        count = len(state.SCHEDULES_CACHE)
    state.EVENT_EXECUTOR.submit(seed_entity_state_cache)
    log.info(f"🔄 Reloaded {count} schedule(s) from disk via UI.")
    return jsonify({"message": f"Reloaded {count} schedule(s) from disk.", "count": count})

@app.route("/api/home-settings", methods=["GET"])
def api_get_home_settings():
    settings = get_home_settings()
    try:
        reconcile_managed_sensors(settings, allow_delete=False)
    except Exception:
        pass
    return jsonify({
        "settings": settings,
        "managed_sensors": get_managed_sensors_status(settings),
        "live_summary": dict(LIVE_SENSOR_SNAPSHOT),
    })


@app.route("/api/home-settings", methods=["PUT"])
def api_save_home_settings():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"message": "Invalid settings payload"}), 400
    saved = save_home_settings(payload)
    try:
        reconcile_managed_sensors(saved, allow_delete=True)
    except Exception as e:
        log.warning(f"Error reconciling managed sensors after save: {e}")
    return jsonify({
        "message": "Home settings saved.",
        "settings": saved,
        "managed_sensors": get_managed_sensors_status(saved),
        "live_summary": dict(LIVE_SENSOR_SNAPSHOT),
    })


@app.route("/api/home-settings/house-image", methods=["GET"])
def api_get_house_image():
    path = get_house_image_path()
    if not path:
        return jsonify({"message": "No custom house image uploaded"}), 404
    directory = os.path.dirname(path)
    filename = os.path.basename(path)
    resp = send_from_directory(directory, filename)
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.route("/api/home-settings/house-image", methods=["POST"])
def api_upload_house_image():
    if "file" not in request.files:
        return jsonify({"message": "No file uploaded"}), 400
    f = request.files["file"]
    if not f or not f.filename:
        return jsonify({"message": "Empty filename"}), 400
    ext = os.path.splitext(f.filename)[1].lower().lstrip(".") or "png"
    raw = f.read()
    try:
        saved = save_house_image_bytes(raw, ext=ext)
    except ValueError as e:
        return jsonify({"message": str(e)}), 400
    return jsonify({
        "message": "House image uploaded.",
        "settings": saved,
        "managed_sensors": get_managed_sensors_status(saved),
        "live_summary": dict(LIVE_SENSOR_SNAPSHOT),
    })


@app.route("/api/home-settings/house-image", methods=["DELETE"])
def api_delete_house_image():
    saved = delete_house_image()
    return jsonify({
        "message": "Custom house image removed.",
        "settings": saved,
        "managed_sensors": get_managed_sensors_status(saved),
        "live_summary": dict(LIVE_SENSOR_SNAPSHOT),
    })


@app.route("/api/home-settings/pv-calibrate", methods=["POST"])
def api_calibrate_pv():
    payload = request.get_json(silent=True) or {}
    settings = get_home_settings()
    inv_entity = (payload.get("inverter_power_entity") or settings.get("solar_pv", {}).get("inverter_power_entity") or "").strip()
    days = payload.get("days", 7)
    min_elev = payload.get("min_elevation_deg", settings.get("solar_pv", {}).get("min_elevation_deg", 6))
    exponent = payload.get("elevation_exponent", settings.get("solar_pv", {}).get("elevation_exponent", 1.25))
    result = calibrate_pv_from_ha_history(inv_entity, days=days, min_elevation_deg=min_elev, elevation_exponent=exponent)
    status_code = 200 if result.get("ok") else 400
    return jsonify(result), status_code


@app.route("/api/safety/overview", methods=["GET"])
def api_safety_overview():
    persisted = load_persisted_timers()
    hold_timers = []
    for k, v in (persisted.get("hold_timers") or {}).items():
        if isinstance(v, dict):
            hold_timers.append({"key": k, **v})
    auto_off_timers = []
    for sid, v in (persisted.get("auto_off_timers") or {}).items():
        if isinstance(v, dict):
            auto_off_timers.append({"schedule_id": sid, **v})
    deferred_guards = []
    with state.GUARD_QUEUE_LOCK:
        for eid, item in state.DEFERRED_GUARD_QUEUE.items():
            deferred_guards.append({
                "target_entity": eid,
                "schedule_id": item.get("schedule_id"),
                "schedule_name": item.get("schedule_name") or (item.get("details") or {}).get("name") or item.get("schedule_id"),
                "guard_sensor": item.get("guard_sensor"),
                "operator": item.get("operator", "=="),
                "allowed_state": item.get("allowed_state", "off"),
                "which": item.get("which", "start"),
                "enqueued_at": item.get("enqueued_at"),
            })
    return jsonify({
        "hold_timers": hold_timers,
        "auto_off_timers": auto_off_timers,
        "deferred_guards": deferred_guards,
    })


@app.route("/api/safety/deferred-guard/<path:entity_id>", methods=["DELETE"])
def api_clear_deferred_guard(entity_id):
    with state.GUARD_QUEUE_LOCK:
        state.DEFERRED_GUARD_QUEUE.pop(entity_id, None)
    remove_persisted_deferred_guard(entity_id)
    return jsonify({"message": f"Cleared deferred guard for {entity_id}."})


@app.route("/api/app/restart", methods=["POST"])
def api_restart_app():
    if not state.SUPERVISOR_TOKEN:
        return jsonify({"message": "Supervisor API unavailable (missing SUPERVISOR_TOKEN)."}), 500
    log.info("🔄 App restart requested from UI. Signaling Supervisor...")

    def _trigger_restart():
        try:
            resp = state.HA_SESSION.post("http://supervisor/addons/self/restart", timeout=10)
            if resp.status_code >= 400:
                log.error(f"Supervisor restart request failed ({resp.status_code}): {resp.text}")
        except Exception as e:
            log.error(f"Error requesting Supervisor restart: {e}")

    t = threading.Timer(0.4, _trigger_restart)
    t.daemon = True
    t.start()
    return jsonify({"message": "Restarting Advance Scheduler add-on..."})

@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def serve_react(path):
    if path.startswith("api/"): abort(404)
    if path and os.path.exists(os.path.join(app.static_folder, path)):
        return send_from_directory(app.static_folder, path)
    return send_from_directory(app.static_folder, "index.html")

