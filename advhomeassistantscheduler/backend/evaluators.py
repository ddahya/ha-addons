"""Rule, numeric, edge-trigger, date/time, solar, calendar, workday, and cooldown evaluators."""
import re
import time
from datetime import datetime, timezone

import state
from state import log
from ha_client import get_entity_state, get_entity_state_obj, evaluate_ha_template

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
    return False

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
    if val is None or val == "": return False
    try:
        float(val)
        return True
    except (ValueError, TypeError):
        return False

def has_valid_end_solar_elevation(obj):
    if not isinstance(obj, dict): return False
    val = obj.get("end_solar_elevation")
    if val is None or val == "": return False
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
        if new_rising is False and old_rising is False: return False
        return old_f < tgt_f <= new_f
    else:
        if new_rising is True and old_rising is True: return False
        return old_f > tgt_f >= new_f

def evaluate_calendar_rules(calendar_rules, calendar_logic="or", fallback_calendar=None, trace=None):
    if calendar_rules and len(calendar_rules) > 0:
        results = []
        details_log = []
        for rule in calendar_rules:
            eid = rule.get("entity_id")
            tgt = str(rule.get("target_state", "on")).strip().lower()
            if not eid: continue
            curr = get_entity_state(eid)
            matched = (curr == tgt)
            results.append(matched)
            details_log.append(f"{eid}=='{tgt}' (actual: '{curr}') -> {'PASS' if matched else 'FAIL'}")
        if not results: return True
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
        if cond_type == "time_window" or ("start_time" in rule and "end_time" in rule and not rule.get("entity_id")):
            s_time = rule.get("start_time", "00:00")
            e_time = rule.get("end_time", "23:59")
            matched = is_time_within_window(now_local, s_time, e_time)
            results.append(matched)
            curr_str = now_local.strftime("%H:%M")
            details_log.append(f"Time Window {s_time}..{e_time} (now: {curr_str}) -> {'PASS' if matched else 'FAIL'}")
            continue

        eid = rule.get("entity_id")
        if not eid: continue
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
        rule_key = (eid, op, target_val)
        if matched:
            with state.CONDITION_MET_LOCK:
                if rule_key not in state.CONDITION_MET_SINCE:
                    # For non-numeric exact states, bootstrap from HA's last_changed so it works immediately
                    init_ts = now_ts
                    if op in ("==", "!=") and state_obj.get("last_changed"):
                        try:
                            lc_dt = datetime.fromisoformat(state_obj["last_changed"].replace("Z", "+00:00"))
                            init_ts = lc_dt.timestamp()
                        except Exception:
                            pass
                    state.CONDITION_MET_SINCE[rule_key] = init_ts
                first_true_ts = state.CONDITION_MET_SINCE[rule_key]

            if dur_sec > 0:
                elapsed = max(0.0, now_ts - first_true_ts)
                elapsed_info = f" [held {elapsed:.0f}s / {dur_sec:.0f}s]"
                if elapsed < dur_sec:
                    matched = False
        else:
            with state.CONDITION_MET_LOCK:
                state.CONDITION_MET_SINCE.pop(rule_key, None)

        results.append(matched)
        details_log.append(f"{eid} {op} '{target_val}' (actual: '{curr_val}'{elapsed_info}) -> {'PASS' if matched else 'FAIL'}")

    if not results: return True
    final_ok = all(results) if condition_logic == "and" else any(results)
    if trace:
        trace.add_step(f"Execution Conditions ({condition_logic.upper()})", "pass" if final_ok else "fail", "; ".join(details_log))
    return final_ok

def resolve_workday_sensor(configured_sensor=None):
    key = configured_sensor or "__default__"
    if key in state.RESOLVED_WORKDAY_CACHE:
        return state.RESOLVED_WORKDAY_CACHE[key]
    candidates = []
    if configured_sensor: candidates.append(configured_sensor)
    candidates.extend(["binary_sensor.workday_sensor", "binary_sensor.workday"])
    for cand in candidates:
        sensor_state = get_entity_state(cand)
        if sensor_state:
            if configured_sensor and cand != configured_sensor and configured_sensor not in state.WARNED_WORKDAY_SENSORS:
                log.info(f"ℹ️ Workday sensor '{configured_sensor}' auto-resolved to '{cand}'.")
                state.WARNED_WORKDAY_SENSORS.add(configured_sensor)
            state.RESOLVED_WORKDAY_CACHE[key] = cand
            return cand
    if state.SUPERVISOR_TOKEN:
        try:
            resp = state.HA_SESSION.get(f"{state.HA_BASE_URL}/states", timeout=5)
            if resp.status_code == 200:
                for item in resp.json():
                    eid = item.get("entity_id", "")
                    if eid.startswith("binary_sensor.") and "workday" in eid:
                        state.RESOLVED_WORKDAY_CACHE[key] = eid
                        return eid
        except Exception:
            pass
    resolved = configured_sensor or "binary_sensor.workday"
    state.RESOLVED_WORKDAY_CACHE[key] = resolved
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
    with state.COOLDOWN_LOCK:
        last_time = state.LAST_TRIGGERED_TIMESTAMPS.get(schedule_id, 0)
        elapsed = now_time - last_time
        if elapsed < cooldown_sec:
            if trace:
                trace.add_step("Cooldown Throttle", "fail", f"Triggered {elapsed:.1f}s ago (cooldown is {cooldown_sec}s).")
            return False
        state.LAST_TRIGGERED_TIMESTAMPS[schedule_id] = now_time
    if trace:
        trace.add_step("Cooldown Throttle", "pass", f"Cooldown ({cooldown_sec}s) clear.")
    return True


