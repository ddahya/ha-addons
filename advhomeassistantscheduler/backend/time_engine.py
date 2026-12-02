"""Time, astronomical sun, interval, and boot catch-up scheduler engine."""
import time
import threading
from datetime import datetime, timedelta, timezone

import state
from state import log
from storage import TraceRun, load_schedules
from ha_client import get_entity_state, get_current_sun_attrs, evaluate_ha_template
from evaluators import (
    is_within_date_range,
    is_time_within_window,
    is_overnight_range,
    has_valid_solar_elevation,
    has_valid_end_solar_elevation,
    evaluate_condition_rules,
    evaluate_workday_and_calendar_filters,
)
from actions import (
    sort_entities_by_master_order,
    run_scheduled_action,
    dispatch_scheduled_action_with_random_delay,
)

def parse_offset(offset_str: str):
    if not offset_str: return timedelta()
    s = str(offset_str).strip()
    sign = -1 if s.startswith("-") else 1
    s = s.lstrip("+-")
    try:
        if ":" in s: h, m = map(int, s.split(":")); return sign * timedelta(hours=h, minutes=m)
        return sign * timedelta(minutes=int(s))
    except Exception: return timedelta()


def compute_today_sun_trigger(sun_attrs, sun_event, offset_td, target_dt_local):
    if not sun_attrs: return None
    key = "next_rising" if sun_event == "sunrise" else "next_setting"
    time_str = sun_attrs.get(key)
    if not time_str: return None
    try:
        base_event_dt = datetime.fromisoformat(time_str).astimezone()
        target_event_dt = target_dt_local.replace(
            hour=base_event_dt.hour, minute=base_event_dt.minute,
            second=base_event_dt.second, microsecond=0
        )
        return (target_event_dt + offset_td).astimezone(timezone.utc)
    except Exception:
        return None

def pretty_local_time(dt_utc):
    if not dt_utc: return "Time Unavailable"
    return dt_utc.astimezone().strftime("%H:%M %Z")


def find_triggers_for_schedule(details, target_date_local, sun_attrs):
    triggers = []
    if details.get("use_dynamic_mode"):
        return triggers

    def add_time_window(s_time, e_time, opt_name, entities, svc_override, end_svc_override=None, is_choose=False, is_otherwise=False, opt_id=None):
        if s_time and str(s_time).strip():
            try:
                sh, sm = map(int, str(s_time)[:5].split(":"))
                start_dt = target_date_local.replace(hour=sh, minute=sm, second=0, microsecond=0)
                label = f"{opt_name} (Otherwise {s_time})" if is_otherwise else f"{opt_name} ({s_time})"
                triggers.append((start_dt.astimezone(timezone.utc), "start", label, entities, svc_override, end_svc_override, is_otherwise, opt_id))
            except Exception:
                pass
        if e_time and str(e_time).strip():
            try:
                eh, em = map(int, str(e_time)[:5].split(":"))
                days_offset = 1 if (s_time and is_overnight_range(s_time, e_time)) else 0
                end_dt = (target_date_local + timedelta(days=days_offset)).replace(hour=eh, minute=em, second=0, microsecond=0)
                triggers.append((end_dt.astimezone(timezone.utc), "end", f"{opt_name} Close ({e_time})", entities, svc_override, end_svc_override, False, opt_id))
            except Exception:
                pass

    if details.get("use_choose_mode") and details.get("choose_options"):
        for opt in details.get("choose_options", []):
            if not isinstance(opt, dict): continue
            raw_opt_entities = opt.get("entities") or [e.strip() for e in str(details.get("entities", "")).split(",") if e.strip()]
            opt_entities = sort_entities_by_master_order(raw_opt_entities, details.get("entities", ""))
            opt_service, opt_end_service = opt.get("service"), opt.get("end_service")
            opt_name = opt.get("name", "Option")
            opt_id = opt.get("id")
            opt_calendar_ok = evaluate_workday_and_calendar_filters(details, cond_override=opt, target_dt=target_date_local, check_runtime_conditions=False)
            
            s_time, is_otherwise = None, False
            if opt_calendar_ok:
                if opt.get("sun_event") and not has_valid_solar_elevation(opt):
                    off_td = parse_offset(opt.get("sun_offset", ""))
                    trig = compute_today_sun_trigger(sun_attrs, opt.get("sun_event"), off_td, target_date_local)
                    if trig: triggers.append((trig, "start", f"{opt_name} ({opt['sun_event']})", opt_entities, opt_service, opt_end_service, False, opt_id))
                elif opt.get("start_time") and str(opt.get("start_time")).strip():
                    s_time = str(opt["start_time"]).strip()
            elif opt.get("enable_otherwise") and opt.get("otherwise_time") and str(opt.get("otherwise_time")).strip():
                s_time = str(opt["otherwise_time"]).strip()
                is_otherwise = True

            e_time = opt.get("end_time") if (opt.get("enable_end_time") and opt.get("end_time_trigger") != "sun") else None
            if s_time or e_time:
                add_time_window(s_time, e_time, opt_name, opt_entities, opt_service, opt_end_service, is_choose=True, is_otherwise=is_otherwise, opt_id=opt_id)

            if opt.get("enable_end_time") and opt.get("end_time_trigger") == "sun" and opt.get("end_sun_event") and not has_valid_end_solar_elevation(opt):
                eo = parse_offset(opt.get("end_sun_offset", ""))
                trig = compute_today_sun_trigger(sun_attrs, opt.get("end_sun_event"), eo, target_date_local)
                if trig: triggers.append((trig, "end", f"{opt_name} Close ({opt['end_sun_event']})", opt_entities, opt_service, opt_end_service, False, opt_id))
        return triggers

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
        if isinstance(extra_tr, dict): windows_to_evaluate.append(extra_tr)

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
        with state.SUN_LOCK: sun = state.SUN_ATTRS.copy()
        log.info("Checking Boot Catch-Up state synchronization for active schedules...")
        for sid, details in schedules.items():
            if not isinstance(details, dict) or details.get("use_dynamic_mode"): continue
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
                start_utc, end_utc = starts[0][0], ends[0][0]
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
            with state.CACHE_LOCK: schedules_copy = state.SCHEDULES_CACHE.copy()
            for sid, details in schedules_copy.items():
                if not isinstance(details, dict) or details.get("use_dynamic_mode"): continue
                if not details.get("enabled", True) or not details.get("trigger_interval_active"): continue
                interval_sec = float(details.get("interval_seconds") or 0)
                if interval_sec < 5: continue
                with state.INTERVAL_LOCK:
                    last_run = state.LAST_INTERVAL_RUN.get(sid)
                    if last_run is not None and (now_mono - last_run < interval_sec): continue
                    state.LAST_INTERVAL_RUN[sid] = now_mono
                configured_days = [d.strip().lower() for d in (details.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
                if today_code not in configured_days: continue
                if not is_within_date_range(details, now_local): continue
                if details.get("trigger_time_active") and details.get("start_time") and details.get("end_time"):
                    if not is_time_within_window(now_local, details.get("start_time"), details.get("end_time")): continue
                if not evaluate_workday_and_calendar_filters(details, target_dt=now_local): continue
                if details.get("condition") and not evaluate_ha_template(details["condition"]): continue
                threading.Thread(target=run_scheduled_action, args=(sid, details, "start", None, "interval", f"Every {int(interval_sec)}s interval"), daemon=True).start()
        except Exception as e:
            log.debug(f"Interval loop exception: {e}")
        time.sleep(1.0)

def check_schedule():
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()
    current_minute_tuple = (now_utc.year, now_utc.month, now_utc.day, now_utc.hour, now_utc.minute)
    if state.LAST_EXECUTED_MINUTE == current_minute_tuple: return
    state.LAST_EXECUTED_MINUTE = current_minute_tuple

    with state.SUN_LOCK:
        if not state.SUN_ATTRS or state.SUN_LAST_REFRESH_LOCAL_DATE != now_local.date():
            fresh_sun = get_current_sun_attrs()
            if fresh_sun:
                state.SUN_ATTRS = fresh_sun
                state.SUN_LAST_REFRESH_LOCAL_DATE = now_local.date()
                state.WARNED_TRIGGERS.clear()
                with state.SOLAR_ELEVATION_LOCK: state.SOLAR_ELEVATION_FIRED_TODAY.clear()
            
    with state.CACHE_LOCK: schedules_copy = state.SCHEDULES_CACHE.copy()
        
    for sid, details in schedules_copy.items():
        if not isinstance(details, dict) or details.get("use_dynamic_mode"): continue
        is_choose = bool(details.get("use_choose_mode") and details.get("choose_options"))
        if not (details.get("trigger_time_active") or details.get("trigger_sun_active") or details.get("trigger_type") == "time" or is_choose): continue
        if not details.get("enabled", True): continue

        configured_days = [d.strip().lower() for d in (details.get("days") or "").split(",") if d.strip()]
        evaluation_dates = [
            (now_local, now_local.strftime("%a").lower()),
            (now_local - timedelta(days=1), (now_local - timedelta(days=1)).strftime("%a").lower())
        ]

        for eval_dt, eval_day_code in evaluation_dates:
            if eval_day_code not in configured_days: continue
            if not is_within_date_range(details, eval_dt): continue
            try:
                triggers = find_triggers_for_schedule(details, eval_dt, state.SUN_ATTRS)
                for trig_item in triggers:
                    trigger_utc, which, desc = trig_item[0], trig_item[1], trig_item[2]
                    custom_ents = trig_item[3] if len(trig_item) > 3 else None
                    service_ovr = trig_item[4] if len(trig_item) > 4 else None
                    end_service_ovr = trig_item[5] if len(trig_item) > 5 else None
                    is_otherwise = trig_item[6] if len(trig_item) > 6 else False
                    opt_id = trig_item[7] if len(trig_item) > 7 else None
                    if not trigger_utc: continue
                    if eval_dt.date() < now_local.date() and which == "start": continue

                    delta = trigger_utc - now_utc
                    warn_key = (sid, which, trigger_utc.date(), desc)
                    if timedelta(seconds=0) < delta <= timedelta(seconds=80) and warn_key not in state.WARNED_TRIGGERS:
                        state.WARNED_TRIGGERS.add(warn_key)

                    if state.LAST_CHECK_UTC < trigger_utc <= now_utc:
                        trace = TraceRun(sid, details.get("name", "N/A"), "clock_or_sun", f"{which.upper()}: {desc} ({pretty_local_time(trigger_utc)})", which=which)
                        trace.add_step("Time / Sun Trigger Matched", "pass", f"Scheduled for {pretty_local_time(trigger_utc)} ({desc})")

                        if which == "start":
                            if is_choose:
                                opts = details.get("choose_options") or []
                                matched_opt = next((o for o in opts if opt_id is not None and o.get("id") == opt_id), None)
                                if matched_opt is None:
                                    matched_opt = next((o for o in opts if o.get("name") in desc or (o.get("id") and o.get("id") in desc)), None)
                                if matched_opt:
                                    if is_otherwise:
                                        trace.add_step("Otherwise Fallback Active", "pass", f"Executing Otherwise branch at {pretty_local_time(trigger_utc)}")
                                        cond_rules = matched_opt.get("condition_rules") or []
                                        cond_logic = matched_opt.get("condition_logic", "and")
                                        if cond_rules and not evaluate_condition_rules(cond_rules, cond_logic, trace=trace):
                                            trace.finish("skipped", "Sensor conditions not met"); continue
                                        branch_tpl = matched_opt.get("condition_template")
                                        if branch_tpl and str(branch_tpl).strip() and not evaluate_ha_template(str(branch_tpl).strip()):
                                            trace.finish("skipped", "Branch template condition evaluated to False"); continue
                                    else:
                                        if not evaluate_workday_and_calendar_filters(details, cond_override=matched_opt, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                            trace.finish("skipped", f"Branch '{matched_opt.get('name')}' conditions not met"); continue
                            else:
                                if not evaluate_workday_and_calendar_filters(details, target_dt=now_local, trace=trace, check_runtime_conditions=True):
                                    trace.finish("skipped", "Workday, Calendar, or Sensor Conditions not met"); continue

                            if not is_choose and details.get("condition") and not evaluate_ha_template(details["condition"]):
                                trace.add_step("Global Template Condition", "fail", details.get("condition"))
                                trace.finish("skipped", "Global template condition evaluated to False"); continue

                        log.info("✅ Triggering schedule '%s' (%s - %s) at %s", details.get("name", "N/A"), which, desc, pretty_local_time(trigger_utc))
                        dispatch_scheduled_action_with_random_delay(
                            sid, details, which, custom_ents, trace=trace,
                            service_override=service_ovr, end_service_override=end_service_ovr
                        )
            except Exception as sched_err:
                log.error(f"❌ Error processing schedule '{details.get('name', sid)}': {sched_err}", exc_info=True)
    state.LAST_CHECK_UTC = now_utc

def sleep_until_next_minute():
    now = datetime.now()
    sleep_seconds = 60.0 - now.second - (now.microsecond / 1_000_000.0)
    if sleep_seconds <= 0.05: sleep_seconds += 60.0
    time.sleep(sleep_seconds)

def run_pending_tasks():
    time.sleep(1)
    try: check_schedule()
    except Exception: log.exception("Error in initial scheduler check")
    while True:
        try:
            sleep_until_next_minute()
            check_schedule()
        except Exception:
            log.exception("Error in scheduler loop")
            time.sleep(1)


