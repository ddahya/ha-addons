"""Action execution, safety guards, sequence delays, auto-off timers, and state retry."""
import json
import time
import random
import threading
from datetime import datetime, timezone

import state
from state import log
from storage import (
    TraceRun,
    load_schedules,
    load_persisted_timers,
    upsert_persisted_auto_off_timer,
    remove_persisted_auto_off_timer,
    upsert_persisted_deferred_guard,
    remove_persisted_deferred_guard,
)
from ha_client import (
    get_entity_state,
    get_entity_state_obj,
    evaluate_ha_template,
    evaluate_ha_template_str,
    call_home_assistant_service,
)
from evaluators import rule_eval
from notifications import extract_ai_text_and_title, execute_ai_vision_analysis, dispatch_notification

def get_opposite_service(start_service: str, end_service_override: str = None):
    if end_service_override and "." in str(end_service_override).strip():
        return str(end_service_override).strip()
    if not start_service or "." not in start_service: return None
    domain, svc = start_service.split(".", 1)
    if svc in ("turn_off", "close_cover", "lock"): return None
    opposites = {
        "turn_on": "turn_off", "open_cover": "close_cover",
        "set_cover_position": "close_cover", "lock": "unlock", "unlock": "lock"
    }
    if svc in opposites:
        opp = opposites[svc]
        return f"{domain}.{opp}" if opp else None
    if domain == "climate": return "climate.turn_off"
    return None


def _auto_off_callback(schedule_id, details, service_override=None, trigger_desc=None):
    name = details.get("name", "N/A")
    log.info(f"⌛ Auto-off timer expired for '{name}'. Executing end action.")
    remove_persisted_auto_off_timer(schedule_id)
    with state.TIMER_LOCK:
        state.ACTIVE_AUTO_OFF_TIMERS.pop(schedule_id, None)
    desc = trigger_desc or f"Auto-off timer ({details.get('auto_off_delay')}s) expired"
    threading.Thread(
        target=run_scheduled_action,
        args=(schedule_id, details, "end", None, "auto_off_timer", desc, None, service_override),
        kwargs={"retry_transient": True},
        daemon=True
    ).start()


def arm_auto_off_timer(schedule_id, details, delay_seconds, service_override=None, fire_at_ts=None, persist=True, trigger_desc=None):
    now_ts = time.time()
    target_fire_at = float(fire_at_ts) if fire_at_ts is not None else (now_ts + float(delay_seconds))
    remaining = max(0.0, target_fire_at - now_ts)
    if persist:
        upsert_persisted_auto_off_timer(schedule_id, {
            "schedule_id": schedule_id,
            "delay_seconds": float(delay_seconds),
            "fire_at_ts": target_fire_at,
            "service_override": service_override,
        })
    with state.TIMER_LOCK:
        if schedule_id in state.ACTIVE_AUTO_OFF_TIMERS:
            try: state.ACTIVE_AUTO_OFF_TIMERS[schedule_id].cancel()
            except Exception: pass
        t = threading.Timer(remaining, _auto_off_callback, args=[schedule_id, details, service_override, trigger_desc])
        t.daemon = True
        state.ACTIVE_AUTO_OFF_TIMERS[schedule_id] = t
        t.start()
    return remaining


def restore_persisted_auto_off_timers(schedules_dict=None):
    persisted = load_persisted_timers().get("auto_off_timers", {})
    if not persisted:
        return 0
    if schedules_dict is None:
        schedules_dict = load_schedules()
    now_ts = time.time()
    restored = 0
    for sid, entry in list(persisted.items()):
        if not isinstance(entry, dict):
            remove_persisted_auto_off_timer(sid)
            continue
        sched = schedules_dict.get(sid)
        if not sched or not sched.get("enabled", True):
            remove_persisted_auto_off_timer(sid)
            continue
        fire_at_ts = float(entry.get("fire_at_ts") or 0)
        if fire_at_ts <= 0 or (now_ts - fire_at_ts) > state.PERSISTED_TIMER_MAX_AGE_SECONDS:
            remove_persisted_auto_off_timer(sid)
            continue
        delay_sec = float(entry.get("delay_seconds") or sched.get("auto_off_delay") or 0)
        service_ovr = entry.get("service_override")
        remaining = max(0.0, fire_at_ts - now_ts)
        if remaining <= 0:
            log.info(f"🔄 Restored overdue auto-off timer for '{sched.get('name', sid)}' -> firing immediately.")
            _auto_off_callback(sid, sched, service_override=service_ovr, trigger_desc="Restored overdue auto-off timer after reboot")
        else:
            log.info(f"🔄 Restored auto-off timer for '{sched.get('name', sid)}' -> firing in {remaining:.0f}s.")
            arm_auto_off_timer(sid, sched, delay_sec, service_override=service_ovr, fire_at_ts=fire_at_ts, persist=False, trigger_desc=f"Restored auto-off timer ({delay_sec:g}s) expired")
        restored += 1
    return restored

def sort_entities_by_master_order(entity_list, master_entities_str):
    if not entity_list or not master_entities_str: return entity_list
    master_order = [e.strip() for e in str(master_entities_str).split(",") if e.strip()]
    if not master_order: return entity_list
    order_map = {eid: idx for idx, eid in enumerate(master_order)}
    return sorted(entity_list, key=lambda x: order_map.get(x, 9999))

def determine_target_state(service_call, details_dict):
    if not service_call or "." not in service_call: return None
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
    if svc in ("turn_on", "press"): return "on"
    if svc == "turn_off": return "off"
    if svc == "lock": return "locked"
    if svc == "unlock": return "unlocked"
    return None

def entity_matches_target_state(state_obj, target_state):
    if not state_obj or not target_state: return False
    curr_state = str(state_obj.get("state", "")).lower()
    if target_state.startswith("pos:"):
        try:
            target_pos = int(target_state.split(":", 1)[1])
            curr_pos = state_obj.get("attributes", {}).get("current_position")
            if curr_pos is not None: return abs(int(curr_pos) - target_pos) <= 2
        except Exception:
            pass
        return False
    return curr_state == target_state.lower()

def execute_single_action(domain, service_call, entity_ids, details_dict, which="start", context_vars=None, trace=None, silent=False, retry_transient=False):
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
            raw_actions_str = evaluate_ha_template_str(str(details_dict["actions"]), extra_vars=context_vars)
            custom_actions = json.loads(raw_actions_str)
            if isinstance(custom_actions, dict): data_base.update(custom_actions)
        except json.JSONDecodeError: pass

    return_resp = bool(details_dict.get("return_response"))
    resp_var_name = (details_dict.get("response_variable") or "").strip()

    if not entity_ids:
        ok, svc_resp = call_home_assistant_service(domain, service_call, data_base, return_response=return_resp, trace=trace, silent=silent, retry_transient=retry_transient)
        if ok and svc_resp and resp_var_name and context_vars is not None:
            ai_txt, ai_ttl = extract_ai_text_and_title(svc_resp)
            context_vars[resp_var_name] = ai_txt
            context_vars[f"{resp_var_name}.response_text"] = ai_txt
            context_vars[f"{resp_var_name}.title"] = ai_ttl
            context_vars[f"{resp_var_name}.data"] = ai_txt
            context_vars["ai_response"] = ai_txt
        return

    for idx, entity_id in enumerate(entity_ids):
        if idx > 0: time.sleep(0.25)
        with state.SCHEDULER_CMD_LOCK:
            state.SCHEDULER_LAST_COMMANDED[entity_id] = time.time()
        ok, svc_resp = call_home_assistant_service(domain, service_call, {**data_base, "entity_id": entity_id}, return_response=return_resp, trace=trace, silent=silent, retry_transient=retry_transient)
        if ok and svc_resp and resp_var_name and context_vars is not None:
            ai_txt, ai_ttl = extract_ai_text_and_title(svc_resp)
            context_vars[resp_var_name] = ai_txt
            context_vars[f"{resp_var_name}.response_text"] = ai_txt
            context_vars[f"{resp_var_name}.title"] = ai_ttl
            context_vars[f"{resp_var_name}.data"] = ai_txt
            context_vars["ai_response"] = ai_txt

def dispatch_scheduled_action_with_random_delay(schedule_id, details, which="start", custom_entities=None, trace=None, service_override=None, end_service_override=None, retry_transient=False):
    random_window_min = details.get("random_window")
    try: rw_float = float(random_window_min) if random_window_min not in (None, "") else 0.0
    except (ValueError, TypeError): rw_float = 0.0

    if which == "start" and rw_float > 0:
        delay_sec = random.uniform(0, rw_float * 60.0)
        log.info(f"🎲 Random delay window active for '{details.get('name', 'N/A')}': delaying {which} execution by {delay_sec:.1f}s (max {rw_float}m).")
        if trace: trace.add_step("Random Delay Window", "info", f"Delayed execution by {delay_sec:.1f}s (window: {rw_float}m)")
        t = threading.Timer(delay_sec, run_scheduled_action, args=(schedule_id, details, which, custom_entities, "random_delay", "", trace, service_override, end_service_override), kwargs={"retry_transient": retry_transient})
        t.daemon = True
        t.start()
    else:
        threading.Thread(target=run_scheduled_action, args=(schedule_id, details, which, custom_entities, "scheduled", "", trace, service_override, end_service_override), kwargs={"retry_transient": retry_transient}, daemon=True).start()

def run_scheduled_action(schedule_id, details, which="start", custom_entities=None, trigger_type="scheduled", trigger_desc="", trace: TraceRun = None, service_override=None, end_service_override=None, is_deferred_execution=False, retry_transient=False):
    name = details.get("name", "N/A")
    silent_log = bool(details.get("silent_log", False))
    trigger_dt_utc = datetime.now(timezone.utc)

    # If manually running a Dynamic schedule from the UI, invoke the Dynamic Control evaluator
    if details.get("use_dynamic_mode") and which == "start" and trigger_type == "manual":
        from dynamic_engine import evaluate_dynamic_schedule
        evaluate_dynamic_schedule(schedule_id, details, force_run=True, trigger_reason="Manual Run from UI")
        return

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

    # Per-Entity Safety Guards (Phase 3: supports optional Ventilation Position!)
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
                        vent_pos = matching_guard.get("ventilation_position")
                        if vent_pos not in (None, "") and eid.startswith("cover."):
                            msg = f"'{guard_sensor}' is '{curr_sensor_state}' -> Moving '{eid}' to Ventilation Position {vent_pos}% and enrolling in Deferred Guard Queue."
                            log.info(f"🛡️ Ventilation Guard: {msg}")
                            trace.add_step(f"Ventilation Guard ({eid})", "warn", msg)
                            with state.SCHEDULER_CMD_LOCK:
                                state.SCHEDULER_LAST_COMMANDED[eid] = time.time()
                            call_home_assistant_service("cover", "set_cover_position", {"entity_id": eid, "position": int(float(vent_pos))}, trace=trace)
                        else:
                            msg = f"Skipping '{eid}' for {which} action because '{guard_sensor}' is '{curr_sensor_state}' (Required: {op} '{allowed_val}'). Enrolled in Deferred Guard Queue."
                            log.info(f"🛡️ Safety Guard: {msg}")
                            trace.add_step(f"Safety Guard ({eid})", "warn", msg)
                        deferred_count += 1
                        guard_entry = {
                            "schedule_id": schedule_id,
                            "schedule_name": details.get("name", schedule_id),
                            "guard_sensor": guard_sensor,
                            "operator": op,
                            "allowed_state": allowed_val,
                            "which": which,
                            "details": details,
                            "service_override": service_override,
                            "enqueued_at": time.time()
                        }
                        with state.GUARD_QUEUE_LOCK:
                            state.DEFERRED_GUARD_QUEUE[eid] = guard_entry
                        upsert_persisted_deferred_guard(eid, guard_entry)
                        continue
                    else:
                        trace.add_step(f"Safety Guard ({eid})", "pass", f"'{guard_sensor}' is '{curr_sensor_state}' ({op} '{allowed_val}')")

        with state.GUARD_QUEUE_LOCK:
            popped_existing = state.DEFERRED_GUARD_QUEUE.pop(eid, None)
        if popped_existing is not None:
            remove_persisted_deferred_guard(eid)
        safe_entity_ids.append(eid)

    with state.GUARD_QUEUE_LOCK:
        cleared_opposite = []
        for eid in entity_ids:
            if eid in state.DEFERRED_GUARD_QUEUE and state.DEFERRED_GUARD_QUEUE[eid]["which"] != which:
                state.DEFERRED_GUARD_QUEUE.pop(eid, None)
                cleared_opposite.append(eid)
    for eid in cleared_opposite:
        remove_persisted_deferred_guard(eid)

    # Primary Action Call (Skip placeholder notify.notify when dedicated notification_config handles delivery)
    is_dummy_notify = (
        service_call == "notify.notify"
        and not details.get("actions")
        and bool((details.get("notification_config") or {}).get("enabled"))
    )
    if service_call and "." in service_call and not is_dummy_notify:
        if safe_entity_ids or not entity_ids:
            domain, svc = service_call.split(".", 1)
            execute_single_action(domain, svc, safe_entity_ids, details, which=which, context_vars=context_vars, trace=trace, silent=silent_log, retry_transient=retry_transient)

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

    # Push Notification (v2.0 Smart Notifications: Multi-target + Repeat + Auto-Clear)
    if not is_deferred_execution and which == "start" and details.get("notification_config") and details["notification_config"].get("enabled"):
        dispatch_notification(details["notification_config"], name, context_vars, trace=trace, schedule_id=schedule_id, schedule_details=details)

    # Auto-off Delay
    auto_off_delay = details.get("auto_off_delay")
    if not is_deferred_execution and which == "start" and auto_off_delay and isinstance(auto_off_delay, (int, float)) and auto_off_delay > 0:
        arm_auto_off_timer(schedule_id, details, float(auto_off_delay), service_override=service_override, persist=True)
        trace.add_step("Auto-Off Timer", "info", f"Started {auto_off_delay}s auto-off countdown")

    # State Verification & Retry Engine
    enable_retry = bool(details.get("enable_retry"))
    if enable_retry and service_call and safe_entity_ids and not is_dummy_notify:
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
                    f"Verification Wait ({attempt}/{retry_attempts})", "info",
                    f"Pausing {retry_delay_sec:.0f}s to allow physical travel before inspecting target state '{target_state}'"
                )
                time.sleep(retry_delay_sec)

                unreached_entities = []
                for eid in pending_check_entities:
                    state_obj = get_entity_state_obj(eid, force_refresh=True)
                    if not entity_matches_target_state(state_obj, target_state):
                        actual_val = state_obj.get("state") if state_obj else "unavailable"
                        unreached_entities.append((eid, actual_val))

                if not unreached_entities:
                    trace.add_step("State Verification Complete", "pass", f"All {len(safe_entity_ids)} entity(s) verified in target state '{target_state}'.")
                    break
                else:
                    unreached_eids = [item[0] for item in unreached_entities]
                    unreached_details = ", ".join([f"{item[0]}='{item[1]}'" for item in unreached_entities])
                    log.warning(f"⚠️ Verification Failed (Attempt {attempt}/{retry_attempts}) for '{name}': {unreached_details}. Resending command to {unreached_eids}...")
                    trace.add_step(
                        f"Verification Retry Triggered ({attempt}/{retry_attempts})", "warn",
                        f"Unreached devices ({unreached_details}) != '{target_state}'. Resending {domain}.{svc}...",
                        data={"unreached": unreached_eids, "target_state": target_state}
                    )
                    execute_single_action(domain, svc, unreached_eids, details, which=which, context_vars=context_vars, trace=trace, silent=silent_log)
                    pending_check_entities = unreached_eids

    final_status = "deferred" if (deferred_count > 0 and len(safe_entity_ids) == 0) else "success"
    final_summary = f"Deferred {deferred_count} guarded entity(s)" if final_status == "deferred" else f"Completed {which} action"
    trace.finish(final_status, final_summary, persist=not silent_log)

