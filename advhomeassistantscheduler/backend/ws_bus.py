"""Home Assistant WebSocket event bus, live state cache sync, and reactive triggers."""
import json
import time
import uuid
import socket
import threading
import collections
from datetime import datetime, timezone
try:
    import websocket
except ImportError:
    websocket = None

import state
from state import log
from storage import (
    TraceRun,
    load_schedules,
    load_persisted_timers,
    upsert_persisted_hold_timer,
    remove_persisted_hold_timer,
    remove_persisted_deferred_guard,
)
from ha_client import get_entity_state, seed_entity_state_cache, evaluate_ha_template
from evaluators import (
    is_subset,
    rule_eval,
    is_rule_edge_trigger,
    is_within_date_range,
    is_time_within_window,
    has_valid_solar_elevation,
    has_valid_end_solar_elevation,
    check_solar_elevation_crossing,
    evaluate_workday_and_calendar_filters,
    evaluate_cooldown_rate_limit,
)
from notifications import clear_active_notification
from actions import run_scheduled_action, dispatch_scheduled_action_with_random_delay
from dynamic_engine import check_manual_override_event, evaluate_dynamic_schedule

TRANSIENT_UNAVAILABLE_STATES = ("unavailable", "unknown", "")


def _hold_timer_persist_key(sid, rule_id):
    return f"{sid}::{rule_id}"


def should_cancel_hold_timer(new_state_val, op, tgt_val):
    norm_new = str(new_state_val or "").strip().lower()
    norm_tgt = str(tgt_val or "").strip().lower()
    if norm_new in TRANSIENT_UNAVAILABLE_STATES and norm_tgt not in TRANSIENT_UNAVAILABLE_STATES:
        return False
    return not rule_eval(op, norm_new, norm_tgt)


def cancel_hold_timer(sid, rule_id):
    t_key = (sid, rule_id)
    with state.PENDING_TRIGGER_LOCK:
        t = state.PENDING_TRIGGER_TIMERS.pop(t_key, None)
        if t is not None:
            try: t.cancel()
            except Exception: pass
    remove_persisted_hold_timer(_hold_timer_persist_key(sid, rule_id))


def evaluate_and_dispatch_device_trigger(schedule_id, schedule_data, default_entities, tr_run, trigger_vars=None, retry_transient=False):
    target_now_local = datetime.now(timezone.utc).astimezone()
    target_entities = default_entities
    service_override = None
    t_vars = trigger_vars or {}

    if schedule_data.get("use_choose_mode") and schedule_data.get("choose_options"):
        matched_branch = None
        for opt in schedule_data.get("choose_options", []):
            if not isinstance(opt, dict): continue
            if evaluate_workday_and_calendar_filters(schedule_data, cond_override=opt, target_dt=target_now_local, trace=tr_run, check_runtime_conditions=True):
                matched_branch = opt
                break
        if not matched_branch:
            tr_run.finish("skipped", "No Choose branch conditions matched")
            return False
        target_entities = matched_branch.get("entities") or target_entities
        service_override = matched_branch.get("service")
        tr_run.add_step("Choose Branch Matched", "pass", f"Branch '{matched_branch.get('name')}' selected")
    else:
        if not evaluate_workday_and_calendar_filters(schedule_data, target_dt=target_now_local, trace=tr_run, check_runtime_conditions=True):
            tr_run.finish("skipped", "Workday, Calendar, or Sensor Conditions not met")
            return False

    if not evaluate_cooldown_rate_limit(schedule_id, schedule_data, trace=tr_run):
        tr_run.finish("skipped", "Skipped due to active cooldown throttle")
        return False

    if not schedule_data.get("use_choose_mode") and schedule_data.get("condition") and not evaluate_ha_template(schedule_data["condition"], extra_vars=t_vars):
        tr_run.add_step("Global Template Condition", "fail", schedule_data.get("condition"))
        tr_run.finish("skipped", "Global template condition evaluated to False")
        return False

    dispatch_scheduled_action_with_random_delay(
        schedule_id,
        schedule_data,
        "start",
        target_entities,
        trace=tr_run,
        service_override=service_override,
        retry_transient=retry_transient,
    )
    return True


def arm_hold_timer(sid, sched, rule_id, hold_duration_sec, entity_id, operator, to_state, trigger_desc, trigger_vars, trigger_specific_entities, trace=None, fire_at_ts=None, persist=True):
    now_ts = time.time()
    target_fire_at = float(fire_at_ts) if fire_at_ts is not None else (now_ts + float(hold_duration_sec))
    remaining = max(0.0, target_fire_at - now_ts)
    t_key = (sid, rule_id)
    p_key = _hold_timer_persist_key(sid, rule_id)

    if persist:
        upsert_persisted_hold_timer(p_key, {
            "schedule_id": sid,
            "rule_id": rule_id,
            "entity_id": entity_id,
            "operator": operator,
            "to_state": to_state,
            "duration_seconds": float(hold_duration_sec),
            "fire_at_ts": target_fire_at,
            "trigger_desc": trigger_desc,
            "trigger_vars": dict(trigger_vars or {}),
            "trigger_specific_entities": trigger_specific_entities,
        })

    if trace is None:
        trace = TraceRun(sid, sched.get("name", "N/A"), "restored_hold_timer", trigger_desc, "start")
        trace.variables.update(trigger_vars or {})

    def _fire_after_hold(key=t_key, persist_key=p_key, tr_run=trace, dur=hold_duration_sec, s_id=sid, s_data=sched, ents=trigger_specific_entities, t_vars=dict(trigger_vars or {})):
        with state.PENDING_TRIGGER_LOCK:
            state.PENDING_TRIGGER_TIMERS.pop(key, None)
        remove_persisted_hold_timer(persist_key)
        tr_run.add_step("Hold-For Complete", "pass", f"State held continuously for {dur:g}s")
        evaluate_and_dispatch_device_trigger(s_id, s_data, ents, tr_run, trigger_vars=t_vars, retry_transient=True)

    with state.PENDING_TRIGGER_LOCK:
        if t_key in state.PENDING_TRIGGER_TIMERS:
            try: state.PENDING_TRIGGER_TIMERS[t_key].cancel()
            except Exception: pass
        t = threading.Timer(remaining, _fire_after_hold)
        t.daemon = True
        state.PENDING_TRIGGER_TIMERS[t_key] = t
        t.start()
    return remaining


def restore_persisted_hold_timers(schedules_dict=None):
    persisted = load_persisted_timers().get("hold_timers", {})
    if not persisted:
        return 0
    if schedules_dict is None:
        schedules_dict = load_schedules()
    now_ts = time.time()
    restored = 0
    for p_key, entry in list(persisted.items()):
        if not isinstance(entry, dict):
            remove_persisted_hold_timer(p_key)
            continue
        sid = entry.get("schedule_id")
        rule_id = entry.get("rule_id")
        entity_id = entry.get("entity_id")
        sched = schedules_dict.get(sid)
        if not sched or not sched.get("enabled", True) or not rule_id or not entity_id:
            remove_persisted_hold_timer(p_key)
            continue
        fire_at_ts = float(entry.get("fire_at_ts") or 0)
        if fire_at_ts <= 0 or (now_ts - fire_at_ts) > state.PERSISTED_TIMER_MAX_AGE_SECONDS:
            remove_persisted_hold_timer(p_key)
            continue

        op = entry.get("operator", "==")
        to_state = str(entry.get("to_state", "")).strip().lower()
        curr_state = get_entity_state(entity_id)
        if not rule_eval(op, curr_state, to_state):
            log.info(f"🔄 Discarding persisted hold timer for '{sched.get('name', sid)}' ({entity_id} is now '{curr_state}', no longer {op} '{to_state}').")
            remove_persisted_hold_timer(p_key)
            continue

        dur = float(entry.get("duration_seconds") or 0)
        trigger_desc = entry.get("trigger_desc") or f"Restored hold timer for {entity_id} ({op} '{to_state}')"
        trigger_vars = entry.get("trigger_vars") or {"trigger_entity": entity_id, "trigger_state": curr_state}
        trigger_specific_entities = entry.get("trigger_specific_entities")
        remaining = max(0.0, fire_at_ts - now_ts)

        tr_run = TraceRun(sid, sched.get("name", "N/A"), "restored_hold_timer", trigger_desc, "start")
        tr_run.variables.update(trigger_vars)
        tr_run.add_step("Timer Restored After Reboot", "info", f"{entity_id} is still '{curr_state}' ({remaining:.0f}s remaining)")

        if remaining <= 0:
            log.info(f"🔄 Restored overdue hold timer for '{sched.get('name', sid)}' ({entity_id} still '{curr_state}') -> firing immediately.")
            remove_persisted_hold_timer(p_key)
            tr_run.add_step("Hold-For Complete", "pass", f"Overdue hold timer ({dur:g}s) fired after reboot")
            state.EVENT_EXECUTOR.submit(
                evaluate_and_dispatch_device_trigger,
                sid, sched, trigger_specific_entities, tr_run, trigger_vars, True
            )
        else:
            log.info(f"🔄 Restored hold timer for '{sched.get('name', sid)}' ({entity_id} still '{curr_state}') -> firing in {remaining:.0f}s.")
            arm_hold_timer(
                sid, sched, rule_id, dur, entity_id, op, to_state,
                trigger_desc, trigger_vars, trigger_specific_entities,
                trace=tr_run, fire_at_ts=fire_at_ts, persist=False
            )
        restored += 1
    return restored


def start_ha_websocket():
    if not state.SUPERVISOR_TOKEN or websocket is None: return

    ws_url = state.HA_BASE_URL.replace("http://", "ws://").replace("https://", "wss://").replace("/core/api", "/core/websocket")
    was_connected = False
    reconnect_attempts = 0

    def on_message(ws, message):
        nonlocal was_connected, reconnect_attempts
        try:
            data = json.loads(message)
            if data.get("type") == "auth_required":
                ws.send(json.dumps({"type": "auth", "access_token": state.SUPERVISOR_TOKEN}))
            elif data.get("type") == "auth_ok":
                was_connected = True
                reconnect_attempts = 0
                with state.WS_SEND_LOCK:
                    state.ha_subscriptions.clear()
                log.info("✅ Event Bus connected successfully.")
                _do_subscribe(ws, "state_changed")
                for evt_type in list(state.event_buffers.keys()):
                    if evt_type != "state_changed":
                        _do_subscribe(ws, evt_type)
                state.EVENT_EXECUTOR.submit(seed_entity_state_cache)
            elif data.get("type") == "event":
                event_data_full = data.get("event", {})
                evt_type = event_data_full.get("event_type")
                evt_data_payload = event_data_full.get("data", {})

                if evt_type in state.event_buffers:
                    state.event_buffers[evt_type].append({ "id": str(uuid.uuid4()), "time": datetime.now().isoformat(), "data": event_data_full })

                now_utc = datetime.now(timezone.utc)
                now_local = now_utc.astimezone()
                today_code = now_local.strftime("%a").lower()
                today_str = now_local.date().isoformat()

                if evt_type == "state_changed":
                    evt_entity = evt_data_payload.get("entity_id")
                    new_state_obj = evt_data_payload.get("new_state")
                    old_state_obj = evt_data_payload.get("old_state")

                    if evt_entity:
                        with state.ENTITY_CACHE_LOCK:
                            if new_state_obj is not None:
                                state.ENTITY_STATE_CACHE[evt_entity] = new_state_obj
                            else:
                                state.ENTITY_STATE_CACHE.pop(evt_entity, None)

                    # v2.0 Manual Override Detection for Dynamic Schedules
                    if new_state_obj:
                        check_manual_override_event(evt_entity, old_state_obj, new_state_obj)

                        # Instant Re-evaluation if a Dynamic Force Pause / Resident / Guard entity changes
                        with state.CACHE_LOCK:
                            dyn_copy = state.SCHEDULES_CACHE.copy()
                        for d_sid, d_sched in dyn_copy.items():
                            if not isinstance(d_sched, dict) or not d_sched.get("enabled", True) or not d_sched.get("use_dynamic_mode"):
                                continue
                            dyn_c = d_sched.get("dynamic_config") or {}
                            watch_eids = set()
                            if dyn_c.get("pause_entity"): watch_eids.add(dyn_c["pause_entity"])
                            if dyn_c.get("resident_sensor"): watch_eids.add(dyn_c["resident_sensor"])
                            if dyn_c.get("alarm_entity") and dyn_c.get("enable_alarm_control"): watch_eids.add(dyn_c["alarm_entity"])
                            for p in (dyn_c.get("presence_entities") or []): watch_eids.add(p)
                            for g in (d_sched.get("entity_guards") or []):
                                if g.get("guard_sensor"): watch_eids.add(g["guard_sensor"])
                            if evt_entity in watch_eids:
                                threading.Thread(
                                    target=evaluate_dynamic_schedule,
                                    args=(d_sid, d_sched, False, f"Reactive Update ({evt_entity})"),
                                    daemon=True
                                ).start()

                    # Deferred Safety Guard Resolution
                    if new_state_obj:
                        new_state_val = str(new_state_obj.get("state", "")).lower() if isinstance(new_state_obj, dict) else str(new_state_obj).lower()
                        now_ts = time.time()

                        with state.GUARD_QUEUE_LOCK:
                            expired_targets = [
                                tid for tid, item in state.DEFERRED_GUARD_QUEUE.items()
                                if now_ts - item.get("enqueued_at", now_ts) > state.DEFERRED_GUARD_TTL_SECONDS
                            ]
                            for tid in expired_targets:
                                state.DEFERRED_GUARD_QUEUE.pop(tid, None)

                            matching_deferred = [
                                (target_eid, item) for target_eid, item in list(state.DEFERRED_GUARD_QUEUE.items())
                                if item.get("guard_sensor") == evt_entity
                            ]

                        for tid in expired_targets:
                            remove_persisted_deferred_guard(tid)

                        for target_eid, item in matching_deferred:
                            op = item.get("operator", "==")
                            allowed_val = item.get("allowed_state", "off")
                            if rule_eval(op, new_state_val, allowed_val):
                                log.info(f"🛡️ Safety Guard Cleared: '{evt_entity}' is now '{new_state_val}'. Executing deferred {item['which']} action for '{target_eid}'.")
                                with state.GUARD_QUEUE_LOCK:
                                    state.DEFERRED_GUARD_QUEUE.pop(target_eid, None)
                                remove_persisted_deferred_guard(target_eid)
                                threading.Thread(
                                    target=run_scheduled_action,
                                    args=(
                                        item["schedule_id"], item["details"], item["which"], [target_eid],
                                        "safety_guard_cleared", f"Guard sensor {evt_entity} became '{new_state_val}'",
                                        None, item.get("service_override"), None, True
                                    ),
                                    daemon=True
                                ).start()

                    # Reactive Solar Elevation Evaluation
                    if evt_entity == "sun.sun" and isinstance(new_state_obj, dict) and isinstance(old_state_obj, dict):
                        new_attrs = new_state_obj.get("attributes") or {}
                        old_attrs = old_state_obj.get("attributes") or {}
                        old_elev, new_elev = old_attrs.get("elevation"), new_attrs.get("elevation")
                        old_rising, new_rising = old_attrs.get("rising"), new_attrs.get("rising")

                        with state.SUN_LOCK:
                            state.LIVE_SOLAR_ELEVATION = new_elev
                            if "elevation" in state.SUN_ATTRS: state.SUN_ATTRS["elevation"] = new_elev

                        if old_elev is not None and new_elev is not None and old_elev != new_elev:
                            with state.CACHE_LOCK: schedules_for_sun = state.SCHEDULES_CACHE.copy()
                            for sid, sched in schedules_for_sun.items():
                                if not sched.get("enabled", True) or sched.get("use_dynamic_mode"): continue
                                if not is_within_date_range(sched, now_local): continue
                                configured_days = [d.strip().lower() for d in (sched.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                                if today_code not in configured_days: continue

                                if sched.get("use_choose_mode") and sched.get("choose_options"):
                                    for opt in sched.get("choose_options", []):
                                        if not isinstance(opt, dict): continue
                                        opt_id, opt_name = opt.get("id", "opt"), opt.get("name", "Option")
                                        opt_entities = opt.get("entities") or [e.strip() for e in str(sched.get("entities", "")).split(",") if e.strip()]
                                        opt_service = opt.get("service") or sched.get("service")

                                        if opt.get("sun_event") and has_valid_solar_elevation(opt):
                                            fire_key = (sid, f"choose_start_{opt_id}", today_str)
                                            with state.SOLAR_ELEVATION_LOCK: already_fired = fire_key in state.SOLAR_ELEVATION_FIRED_TODAY
                                            if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, opt.get("solar_elevation"), opt.get("sun_event", "sunset")):
                                                trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"{opt_name}: Sun elevation {new_elev}° crossed {opt.get('solar_elevation')}°", "start")
                                                if evaluate_workday_and_calendar_filters(sched, cond_override=opt, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                                    if not sched.get("condition") or evaluate_ha_template(sched["condition"]):
                                                        with state.SOLAR_ELEVATION_LOCK: state.SOLAR_ELEVATION_FIRED_TODAY.add(fire_key)
                                                        dispatch_scheduled_action_with_random_delay(sid, sched, "start", opt_entities, trace=trace, service_override=opt_service)
                                                    else:
                                                        trace.add_step("Global Template Condition", "fail", sched.get("condition"))
                                                        trace.finish("skipped", "Global template condition evaluated to False")
                                                else:
                                                    trace.finish("skipped", f"Choose option '{opt_name}' conditions not met")

                                        if opt.get("enable_end_time") and opt.get("end_time_trigger") == "sun" and has_valid_end_solar_elevation(opt):
                                            fire_key = (sid, f"choose_end_{opt_id}", today_str)
                                            with state.SOLAR_ELEVATION_LOCK: already_fired = fire_key in state.SOLAR_ELEVATION_FIRED_TODAY
                                            if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, opt.get("end_solar_elevation"), opt.get("end_sun_event", "sunset")):
                                                trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"{opt_name} End: Sun elevation {new_elev}° crossed {opt.get('end_solar_elevation')}°", "end")
                                                with state.SOLAR_ELEVATION_LOCK: state.SOLAR_ELEVATION_FIRED_TODAY.add(fire_key)
                                                dispatch_scheduled_action_with_random_delay(sid, sched, "end", opt_entities, trace=trace, service_override=opt_service)
                                    continue

                                if sched.get("trigger_sun_active") and has_valid_solar_elevation(sched):
                                    fire_key = (sid, "std_start", today_str)
                                    with state.SOLAR_ELEVATION_LOCK: already_fired = fire_key in state.SOLAR_ELEVATION_FIRED_TODAY
                                    if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, sched.get("solar_elevation"), sched.get("sun_event") or "sunset"):
                                        trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"Sun elevation {new_elev}° crossed {sched.get('solar_elevation')}°", "start")
                                        if evaluate_workday_and_calendar_filters(sched, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                            if not sched.get("condition") or evaluate_ha_template(sched["condition"]):
                                                with state.SOLAR_ELEVATION_LOCK: state.SOLAR_ELEVATION_FIRED_TODAY.add(fire_key)
                                                dispatch_scheduled_action_with_random_delay(sid, sched, "start", trace=trace)
                                            else:
                                                trace.add_step("Global Template Condition", "fail", sched.get("condition"))
                                                trace.finish("skipped", "Global template condition evaluated to False")
                                        else:
                                            trace.finish("skipped", "Workday or Calendar filter evaluated to False")

                                if sched.get("enable_end_time") and sched.get("end_time_trigger") == "sun" and has_valid_end_solar_elevation(sched):
                                    fire_key = (sid, "std_end", today_str)
                                    with state.SOLAR_ELEVATION_LOCK: already_fired = fire_key in state.SOLAR_ELEVATION_FIRED_TODAY
                                    if not already_fired and check_solar_elevation_crossing(old_elev, new_elev, old_rising, new_rising, sched.get("end_solar_elevation"), sched.get("end_sun_event") or "sunset"):
                                        trace = TraceRun(sid, sched.get("name", "N/A"), "solar_elevation", f"End: Sun elevation {new_elev}° crossed {sched.get('end_solar_elevation')}°", "end")
                                        with state.SOLAR_ELEVATION_LOCK: state.SOLAR_ELEVATION_FIRED_TODAY.add(fire_key)
                                        dispatch_scheduled_action_with_random_delay(sid, sched, "end", trace=trace)

                # Standard Event Evaluation & Choose Branch Resolution
                with state.CACHE_LOCK: schedules_copy = state.SCHEDULES_CACHE.copy()
                for sid, sched in schedules_copy.items():
                    if not sched.get("enabled", True): continue
                    if not (sched.get("trigger_device_active") or sched.get("trigger_custom_active")): continue
                    
                    target_event_type = sched.get("event_type") if sched.get("trigger_custom_active") else "state_changed"
                    if target_event_type != evt_type and not (sched.get("trigger_device_active") and evt_type == "state_changed"):
                        continue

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
                        
                        # Cancel pending hold timers & auto-clear Smart Notifications when exiting trigger state
                        exited_any_rule = False
                        for rule in [t for t in all_configured_dev_triggers if t.get("entity_id") == evt_entity]:
                            r_id = rule.get("id")
                            op = rule.get("operator", "==")
                            tgt_val = str(rule.get("to_state", "")).strip().lower()
                            if should_cancel_hold_timer(new_state_val, op, tgt_val):
                                exited_any_rule = True
                                cancel_hold_timer(sid, r_id)

                        if exited_any_rule:
                            # If all trigger rules are now clear, cancel repeat notifications & auto-clear alert banner
                            def _check_clear_notif(s_id=sid, s_data=sched, rules=list(all_configured_dev_triggers)):
                                any_still_matching = any(
                                    rule_eval(r.get("operator", "=="), get_entity_state(r.get("entity_id")), str(r.get("to_state", "")))
                                    for r in rules if r.get("entity_id")
                                )
                                if not any_still_matching:
                                    clear_active_notification(s_id, s_data)
                            state.EVENT_EXECUTOR.submit(_check_clear_notif)

                        matching_rules = [t for t in active_dev_triggers if t.get("entity_id") == evt_entity]
                        matched_rule_op = "=="
                        matched_rule_to_state = ""
                        if matching_rules:
                            has_edge_transition = any(is_rule_edge_trigger(rule, old_state_val, new_state_val) for rule in matching_rules)
                            if has_edge_transition:
                                matched_rule = next((r for r in matching_rules if is_rule_edge_trigger(r, old_state_val, new_state_val)), None)
                                if matched_rule:
                                    matched_rule_id = matched_rule.get("id")
                                    hold_duration_sec = float(matched_rule.get("duration_seconds") or 0)
                                    matched_rule_op = matched_rule.get("operator", "==")
                                    matched_rule_to_state = str(matched_rule.get("to_state", "")).strip().lower()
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

                    if not trigger_matched and sched.get("trigger_custom_active") and evt_type == sched.get("event_type"):
                        raw_filter = (sched.get("event_data_filter") or "").strip()
                        if raw_filter:
                            try:
                                filter_dict = json.loads(raw_filter)
                                if isinstance(filter_dict, dict) and is_subset(filter_dict, evt_data_payload):
                                    trigger_matched = True
                                    trigger_desc = f"Custom Event: {evt_type} (matched filter)"
                            except Exception:
                                pass
                        else:
                            trigger_matched = True
                            trigger_desc = f"Custom Event: {evt_type}"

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

                        if hold_duration_sec > 0 and matched_rule_id:
                            trace.add_step("Hold-For Debounce Timer", "info", f"Waiting {hold_duration_sec}s for continuous state before evaluating branches and actions")
                            arm_hold_timer(
                                sid,
                                sched,
                                matched_rule_id,
                                hold_duration_sec,
                                evt_entity,
                                matched_rule_op,
                                matched_rule_to_state,
                                trigger_desc,
                                trigger_vars,
                                trigger_specific_entities,
                                trace=trace,
                                persist=True,
                            )
                        else:
                            state.EVENT_EXECUTOR.submit(
                                evaluate_and_dispatch_device_trigger,
                                sid, sched, trigger_specific_entities, trace, trigger_vars, False
                            )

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
        with state.WS_SEND_LOCK:
            if event_type in state.ha_subscriptions:
                return
            sub_id = state.ha_ws_id
            state.ha_ws_id += 1
            state.ha_subscriptions[event_type] = sub_id
            ws.send(json.dumps({"id": sub_id, "type": "subscribe_events", "event_type": event_type}))

    while True:
        unix_sock = None
        try:
            ws_kwargs = {"on_message": on_message, "on_error": on_error, "on_close": on_close}
            if state.SUPERVISOR_SOCKET_PATH and hasattr(socket, "AF_UNIX"):
                try:
                    unix_sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                    unix_sock.settimeout(15)
                    unix_sock.connect(state.SUPERVISOR_SOCKET_PATH)
                    unix_sock.settimeout(None)
                    ws_kwargs["socket"] = unix_sock
                except Exception as sock_err:
                    log.warning(f"Unix socket WS connect failed ({sock_err}); falling back to TCP.")
                    if unix_sock:
                        try: unix_sock.close()
                        except Exception: pass
                    unix_sock = None
            state.ha_ws = websocket.WebSocketApp(ws_url, **ws_kwargs)
            state.ha_ws.run_forever(ping_interval=30, ping_timeout=10)
        except Exception as e: log.debug(f"WebSocketApp loop exception: {e}")
        finally:
            if unix_sock:
                try: unix_sock.close()
                except Exception: pass
        reconnect_attempts += 1
        sleep_duration = min(5 * reconnect_attempts, 15)
        time.sleep(sleep_duration)

def subscribe_to_event(event_type):
    if event_type not in state.event_buffers: state.event_buffers[event_type] = collections.deque(maxlen=100)
    with state.WS_SEND_LOCK:
        if state.ha_ws and state.ha_ws.sock and state.ha_ws.sock.connected:
            if event_type not in state.ha_subscriptions:
                sub_id = state.ha_ws_id
                state.ha_ws_id += 1
                state.ha_subscriptions[event_type] = sub_id
                state.ha_ws.send(json.dumps({"id": sub_id, "type": "subscribe_events", "event_type": event_type}))


# -------------------------------------------------------------
# TIME SCHEDULER & REBOOT CATCH-UP
# -------------------------------------------------------------
def reload_schedules_cache():
    try:
        schedules = load_schedules()
        with state.CACHE_LOCK: state.SCHEDULES_CACHE = schedules
        for sid, sched in schedules.items():
            if isinstance(sched, dict) and sched.get("enabled", True):
                has_device_trigger = sched.get("trigger_device_active") or sched.get("trigger_custom_active")
                has_guards = bool(sched.get("entity_guards"))
                has_dynamic = bool(sched.get("use_dynamic_mode"))
                has_solar = (
                    has_valid_solar_elevation(sched)
                    or has_valid_end_solar_elevation(sched)
                    or any(has_valid_solar_elevation(opt) or has_valid_end_solar_elevation(opt) for opt in (sched.get("choose_options") or []) if isinstance(opt, dict))
                )
                if has_device_trigger or has_guards or has_solar or has_dynamic:
                    evt_type = sched.get("event_type", "state_changed") if sched.get("trigger_custom_active") else "state_changed"
                    if evt_type: subscribe_to_event(evt_type)
                    if has_guards or has_solar or has_dynamic or sched.get("trigger_device_active"):
                        subscribe_to_event("state_changed")
    except Exception as e:
        log.exception(f"Error reloading schedules cache: {e}")

