"""Dynamic / Adaptive Control v2.0 engine (6-layer cascade, 4 profiles, manual overrides)."""
import time
from datetime import datetime, timedelta, timezone

import state
from state import log
from storage import TraceRun, get_runtime_entry, save_runtime_state
from ha_client import (
    get_entity_state,
    get_entity_state_obj,
    get_entity_float,
    evaluate_ha_template,
    call_home_assistant_service,
)
from evaluators import (
    rule_eval,
    is_within_date_range,
    is_time_within_window,
    evaluate_workday_and_calendar_filters,
)
from actions import get_opposite_service, determine_target_state

def record_commanded_entity(sid, eid, value):
    rt = get_runtime_entry(sid)
    with state.RUNTIME_STATE_LOCK:
        rt["last_commanded"][eid] = {"ts": time.time(), "value": value}
        if isinstance(value, (int, float)):
            rt["virtual_positions"][eid] = float(value)

def _is_evening_below_min_elevation(dyn):
    """Return True when sun is setting (not rising) and already below min_sun_elevation."""
    sun_obj = get_entity_state_obj("sun.sun")
    sun_attrs = (sun_obj.get("attributes") or {}) if sun_obj else state.SUN_ATTRS
    if not sun_attrs:
        return False
    rising = sun_attrs.get("rising")
    ele = sun_attrs.get("elevation")
    if rising is not False or ele is None:
        return False
    try:
        min_el = float(dyn.get("min_sun_elevation") if dyn.get("min_sun_elevation") not in (None, "") else 6)
        return float(ele) < min_el
    except (ValueError, TypeError):
        return False


def check_manual_override_event(evt_entity, old_state_obj, new_state_obj):
    """Detects human manual intervention on entities controlled by Dynamic schedules."""
    if not evt_entity or not isinstance(new_state_obj, dict):
        return
    old_raw = (old_state_obj.get("state") if isinstance(old_state_obj, dict) else None)
    new_raw = new_state_obj.get("state")
    # Ignore integration reloads / startup / reconnects (unavailable/unknown transitions)
    if old_raw in (None, "unavailable", "unknown") or new_raw in (None, "unavailable", "unknown"):
        return
    now_ts = time.time()
    now_local = datetime.now(timezone.utc).astimezone()
    with state.CACHE_LOCK:
        schedules_copy = state.SCHEDULES_CACHE.copy()

    for sid, sched in schedules_copy.items():
        if not isinstance(sched, dict) or not sched.get("enabled", True): continue
        if not sched.get("use_dynamic_mode"): continue
        dyn = sched.get("dynamic_config") or {}
        if not dyn.get("manual_override_enabled", True): continue

        ent_list = [e.strip() for e in str(sched.get("entities") or "").split(",") if e.strip()]
        if evt_entity not in ent_list: continue

        rt = get_runtime_entry(sid)

        # Ignore movements outside the schedule's active window/daylight (e.g. sunrise/07:30 morning opens)
        outside_window = False
        configured_days = [d.strip().lower() for d in (sched.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
        if now_local.strftime("%a").lower() not in configured_days:
            outside_window = True
        elif dyn.get("active_only_daylight"):
            sun_s = get_entity_state("sun.sun")
            if sun_s and sun_s != "above_horizon":
                outside_window = True
        if not outside_window and dyn.get("active_start_time") and dyn.get("active_end_time"):
            if not is_time_within_window(now_local, dyn["active_start_time"], dyn["active_end_time"]):
                outside_window = True
        if not outside_window and dyn.get("profile", "solar_cover") == "solar_cover":
            if rt.get("status") != "tracking" and _is_evening_below_min_elevation(dyn):
                outside_window = True

        if outside_window:
            if evt_entity.startswith("cover."):
                new_pos = (new_state_obj.get("attributes") or {}).get("current_position")
                if new_pos is not None:
                    with state.RUNTIME_STATE_LOCK:
                        rt["virtual_positions"][evt_entity] = float(new_pos)
            continue

        drive_time = float(dyn.get("drive_time_seconds") or 45)
        last_cmd = rt["last_commanded"].get(evt_entity)
        with state.SCHEDULER_CMD_LOCK:
            global_cmd_ts = state.SCHEDULER_LAST_COMMANDED.get(evt_entity, 0)
        in_local_drive = bool(last_cmd and (now_ts - last_cmd.get("ts", 0)) <= drive_time)
        in_global_drive = bool(global_cmd_ts and (now_ts - global_cmd_ts) <= drive_time)

        if in_local_drive or in_global_drive:
            # Check for a human direction reversal on covers during our own drive_time grace period
            # (e.g. scheduler opened to 100%, user immediately closed back down within 45s)
            reversed_by_user = False
            if in_local_drive and evt_entity.startswith("cover."):
                cmd_target = last_cmd.get("value")
                new_pos = (new_state_obj.get("attributes") or {}).get("current_position")
                old_pos = (old_state_obj.get("attributes") or {}).get("current_position") if isinstance(old_state_obj, dict) else None
                # Compare against HA's actual old_pos (NOT virtual_positions, which record_commanded_entity
                # already pre-set to cmd_target before the motor starts moving!)
                if cmd_target is not None and new_pos is not None and old_pos is not None:
                    try:
                        prev_dist = abs(float(old_pos) - float(cmd_target))
                        new_dist = abs(float(new_pos) - float(cmd_target))
                        if new_dist >= prev_dist + 5.0:
                            reversed_by_user = True
                    except (ValueError, TypeError):
                        pass

            if not reversed_by_user:
                # This change was caused by our own scheduler command (dynamic or standard schedule)
                if evt_entity.startswith("cover."):
                    new_pos = (new_state_obj.get("attributes") or {}).get("current_position")
                    if new_pos is not None:
                        with state.RUNTIME_STATE_LOCK:
                            rt["virtual_positions"][evt_entity] = float(new_pos)
                continue

        # Determine if meaningful physical value actually changed (ignore attribute noise)
        domain = evt_entity.split(".")[0]
        changed_meaningfully = False
        new_val = None
        old_val = None

        if domain == "cover":
            new_pos = (new_state_obj.get("attributes") or {}).get("current_position")
            old_pos = (old_state_obj.get("attributes") or {}).get("current_position") if isinstance(old_state_obj, dict) else None
            stored = rt["virtual_positions"].get(evt_entity)
            ref = stored if stored is not None else old_pos
            if new_pos is not None and ref is not None:
                if abs(float(new_pos) - float(ref)) >= 5:
                    changed_meaningfully = True
                    old_val, new_val = ref, float(new_pos)
            elif new_state_obj.get("state") != (old_state_obj.get("state") if isinstance(old_state_obj, dict) else None):
                if new_state_obj.get("state") in ("open", "closed"):
                    changed_meaningfully = True
                    old_val = old_state_obj.get("state") if isinstance(old_state_obj, dict) else "?"
                    new_val = new_state_obj.get("state")
        elif domain == "climate":
            new_t = (new_state_obj.get("attributes") or {}).get("temperature")
            old_t = (old_state_obj.get("attributes") or {}).get("temperature") if isinstance(old_state_obj, dict) else None
            if new_t is not None and old_t is not None and abs(float(new_t) - float(old_t)) >= 0.4:
                changed_meaningfully = True
                old_val, new_val = old_t, float(new_t)
            elif new_state_obj.get("state") != (old_state_obj.get("state") if isinstance(old_state_obj, dict) else None):
                changed_meaningfully = True
                old_val = old_state_obj.get("state") if isinstance(old_state_obj, dict) else "?"
                new_val = new_state_obj.get("state")
        elif domain in ("light", "fan"):
            new_s = new_state_obj.get("state")
            old_s = old_state_obj.get("state") if isinstance(old_state_obj, dict) else None
            if new_s != old_s:
                changed_meaningfully = True
                old_val, new_val = old_s, new_s
        else:
            new_s = new_state_obj.get("state")
            old_s = old_state_obj.get("state") if isinstance(old_state_obj, dict) else None
            if new_s != old_s:
                changed_meaningfully = True
                old_val, new_val = old_s, new_s

        if changed_meaningfully:
            # Optional Manual Shading Ceiling mode for covers:
            # Only applies when sun tracking is CURRENTLY actively shading (status == "tracking").
            # If the schedule is idle (e.g. blinds were open because cloud cover > 55%), a manual close
            # must trigger a normal Manual Override so the next poll does not immediately reopen them.
            if (
                domain == "cover"
                and dyn.get("manual_close_acts_as_ceiling")
                and isinstance(new_val, (int, float))
                and isinstance(old_val, (int, float))
            ):
                if float(new_val) < float(old_val) and rt.get("status") == "tracking":
                    with state.RUNTIME_STATE_LOCK:
                        ceilings = rt.setdefault("manual_shade_ceilings", {})
                        prev_c = ceilings.get(evt_entity)
                        already_set = bool(prev_c and (now_ts - prev_c.get("since", 0)) < 60.0)
                        ceilings[evt_entity] = {
                            "ceiling": float(new_val),
                            "since": prev_c.get("since", now_ts) if already_set else now_ts,
                        }
                        rt["virtual_positions"][evt_entity] = float(new_val)
                        rt["detail"] = f"Manual shading ceiling {int(round(float(new_val)))}% on {evt_entity}"
                    if not already_set:
                        save_runtime_state()
                        log.info(f"🎚️ Manual Shading Ceiling set for '{evt_entity}' on '{sched.get('name')}': capping active shading at {int(round(float(new_val)))}% (will still open when sun clears).")
                    v_helper = (dyn.get("virtual_position_helper") or "").strip()
                    if v_helper:
                        call_home_assistant_service("input_number", "set_value", {"entity_id": v_helper, "value": new_val}, silent=True)
                    continue
                else:
                    with state.RUNTIME_STATE_LOCK:
                        rt.setdefault("manual_shade_ceilings", {}).pop(evt_entity, None)

            raw_timeout = dyn.get("manual_override_minutes")
            timeout_min = float(raw_timeout) if raw_timeout not in (None, "") else 60.0
            until_ts = (now_ts + timeout_min * 60.0) if timeout_min > 0 else None
            expires_iso = datetime.fromtimestamp(until_ts, tz=timezone.utc).isoformat() if until_ts else None
            with state.RUNTIME_STATE_LOCK:
                prev_ov = rt["manual_overrides"].get(evt_entity)
                already_active = bool(prev_ov and (now_ts - prev_ov.get("since", 0)) < 60.0)
                rt["manual_overrides"][evt_entity] = {
                    "since": prev_ov.get("since", now_ts) if already_active else now_ts,
                    "until": until_ts,
                    "reason": f"Manual move ({old_val} -> {new_val})"
                }
                if isinstance(new_val, (int, float)):
                    rt["virtual_positions"][evt_entity] = float(new_val)
                rt["status"] = "manual_override"
                rt["detail"] = f"Manual change on {evt_entity} ({old_val} -> {new_val})"
                rt["override_expires_utc"] = expires_iso
            if not already_active:
                save_runtime_state()
                pause_desc = f"for {int(timeout_min)}m" if timeout_min > 0 else f"until daily reset ({dyn.get('manual_override_reset_time') or '00:01'})"
                log.info(f"🖐️ Manual Override detected for '{evt_entity}' on '{sched.get('name')}': pausing automatic control {pause_desc}.")

            # Optionally sync virtual_position_helper if configured
            v_helper = (dyn.get("virtual_position_helper") or "").strip()
            if v_helper and isinstance(new_val, (int, float)):
                call_home_assistant_service("input_number", "set_value", {"entity_id": v_helper, "value": new_val}, silent=True)

def resolve_forecast_boost(dyn, trace=None):
    """Return (offset, target_entity_id) when Forecast Pre-Emptive Boost is active."""
    if not dyn.get("forecast_boost_enabled"):
        return 0.0, ""
    f_eid = (dyn.get("forecast_entity_id") or "").strip()
    if not f_eid:
        return 0.0, ""
    try:
        f_thresh = float(dyn.get("forecast_threshold") if dyn.get("forecast_threshold") not in (None, "") else 0)
        f_offset = float(dyn.get("forecast_threshold_offset") if dyn.get("forecast_threshold_offset") not in (None, "") else 0)
    except (ValueError, TypeError):
        return 0.0, ""
    f_val = get_entity_float(f_eid)
    target_eid = (dyn.get("forecast_target_entity_id") or "").strip()
    if f_val is None:
        if trace:
            trace.add_step("Layer 5: Forecast Pre-Emptive Boost", "info", f"{f_eid}=unavailable (boost inactive)")
        return 0.0, target_eid
    if f_val >= f_thresh:
        if trace:
            trace.add_step(
                "Layer 5: Forecast Pre-Emptive Boost",
                "pass",
                f"ACTIVE: {f_eid}={f_val:.1f} >= {f_thresh:g} -> shifting start threshold by {f_offset:+g}"
                + (f" on {target_eid}" if target_eid else " on temperature rules"),
            )
        return f_offset, target_eid
    if trace:
        trace.add_step("Layer 5: Forecast Pre-Emptive Boost", "info", f"Inactive: {f_eid}={f_val:.1f} < {f_thresh:g}")
    return 0.0, target_eid


def resolve_guard_ventilation(matching_guard, eid, gs, curr_gs, op, allowed):
    """Evaluate a triggered entity guard, including optional wind-aware ventilation."""
    vent_pos = matching_guard.get("ventilation_position")
    if vent_pos in (None, ""):
        return {
            "mode": "block",
            "position": None,
            "detail": f"Blocked because '{gs}' is '{curr_gs}' (required {op} '{allowed}')",
        }

    vent_val = float(vent_pos)
    wind_sensor = (matching_guard.get("wind_sensor") or "").strip()
    is_cover = eid.startswith("cover.")

    if wind_sensor:
        wind_fallback = (matching_guard.get("wind_fallback_sensor") or "").strip()
        used_wind = wind_sensor
        wind_val = get_entity_float(wind_sensor)
        if wind_val is None and wind_fallback:
            wind_val = get_entity_float(wind_fallback)
            if wind_val is not None:
                used_wind = f"{wind_fallback} [fallback]"

        max_wind_raw = matching_guard.get("max_wind_speed")
        max_wind = float(max_wind_raw if max_wind_raw not in (None, "") else 20)

        if wind_val is not None and wind_val <= max_wind:
            if is_cover:
                return {
                    "mode": "floor",
                    "position": vent_val,
                    "detail": f"'{gs}' is '{curr_gs}' & wind {used_wind}={wind_val:.1f} <= {max_wind:g} -> ventilation floor {vent_val:g}%",
                }
            return {
                "mode": "hold",
                "position": vent_val,
                "detail": f"'{gs}' is '{curr_gs}' & wind {used_wind}={wind_val:.1f} <= {max_wind:g} -> holding {vent_val:g}",
            }

        # Gusty wind or wind sensor unavailable -> fail-safe
        wind_desc = (
            f"wind {used_wind}={wind_val:.1f} > {max_wind:g}"
            if wind_val is not None
            else f"wind {wind_sensor}=unavailable"
        )
        high_wind_pos = matching_guard.get("high_wind_position")
        if high_wind_pos not in (None, ""):
            hw_val = float(high_wind_pos)
            return {
                "mode": "hold",
                "position": hw_val,
                "detail": f"'{gs}' is '{curr_gs}' & {wind_desc} -> retracting to safe position {hw_val:g}%",
            }
        if is_cover:
            return {
                "mode": "hold",
                "position": 100.0,
                "detail": f"'{gs}' is '{curr_gs}' & {wind_desc} -> retracting cover to 100% open",
            }
        return {
            "mode": "block",
            "position": None,
            "detail": f"Blocked: '{gs}' is '{curr_gs}' & {wind_desc}",
        }

    if is_cover:
        return {
            "mode": "floor",
            "position": vent_val,
            "detail": f"'{gs}' is '{curr_gs}' -> ventilation floor {vent_val:g}%",
        }
    return {
        "mode": "hold",
        "position": vent_val,
        "detail": f"'{gs}' is '{curr_gs}' -> holding ventilation position {vent_val:g}%",
    }


def evaluate_dynamic_schedule(sid, sched, force_run=False, trigger_reason="Dynamic Evaluation"):
    """Executes the Universal 6-Layer Priority Cascade for Strategy 3 (Dynamic / Adaptive Control)."""
    dyn = sched.get("dynamic_config") or {}
    profile = dyn.get("profile", "solar_cover")
    name = sched.get("name", "N/A")
    silent_log = bool(sched.get("silent_log", False))
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc.astimezone()
    now_ts = time.time()

    rt = get_runtime_entry(sid)
    entity_ids = [e.strip() for e in str(sched.get("entities") or "").split(",") if e.strip()]
    if not entity_ids:
        return

    # Always expire stale manual overrides even outside active window so UI badges clear promptly
    reset_time_str = (dyn.get("manual_override_reset_time") or "").strip()
    override_just_expired = False
    expired_eids = []
    with state.RUNTIME_STATE_LOCK:
        for eid in list(rt["manual_overrides"].keys()):
            ov = rt["manual_overrides"][eid]
            expired = False
            if ov.get("until") and now_ts >= ov["until"]:
                expired = True
            elif reset_time_str and ":" in reset_time_str:
                try:
                    rh, rm = map(int, reset_time_str[:5].split(":"))
                    today_reset = now_local.replace(hour=rh, minute=rm, second=0, microsecond=0).timestamp()
                    if ov.get("since", 0) < today_reset <= now_ts:
                        expired = True
                except Exception:
                    pass
            if expired:
                rt["manual_overrides"].pop(eid, None)
                override_just_expired = True
                expired_eids.append(eid)
        if not rt["manual_overrides"]:
            rt["override_expires_utc"] = None
        if reset_time_str and ":" in reset_time_str and rt.get("manual_shade_ceilings"):
            try:
                rh, rm = map(int, reset_time_str[:5].split(":"))
                today_reset = now_local.replace(hour=rh, minute=rm, second=0, microsecond=0).timestamp()
                for eid in list(rt["manual_shade_ceilings"].keys()):
                    c_entry = rt["manual_shade_ceilings"].get(eid) or {}
                    if c_entry.get("since", 0) < today_reset <= now_ts:
                        rt["manual_shade_ceilings"].pop(eid, None)
            except Exception:
                pass
    if override_just_expired:
        for eid in expired_eids:
            log.info(f"🔓 Manual Override expired for '{eid}' on '{name}'. Resuming automatic control.")
        save_runtime_state()

    # Day & Date Range Filter
    configured_days = [d.strip().lower() for d in (sched.get("days") or "mon,tue,wed,thu,fri,sat,sun").split(",") if d.strip()]
    if not force_run and now_local.strftime("%a").lower() not in configured_days:
        rt["status"], rt["detail"] = "idle", "Day not enabled"
        return
    if not force_run and not is_within_date_range(sched, now_local):
        rt["status"], rt["detail"] = "idle", "Outside date range"
        return

    # Active Window & Daylight Filter
    if not force_run:
        if dyn.get("active_only_daylight"):
            sun_state = get_entity_state("sun.sun")
            if sun_state and sun_state != "above_horizon":
                rt["status"], rt["detail"] = "idle", "Waiting for daylight (sun below horizon)"
                return
        if dyn.get("active_start_time") and dyn.get("active_end_time"):
            if not is_time_within_window(now_local, dyn["active_start_time"], dyn["active_end_time"]):
                rt["status"], rt["detail"] = "idle", f"Outside active window ({dyn['active_start_time']}..{dyn['active_end_time']})"
                return

    trace = TraceRun(sid, name, "dynamic_control", f"{trigger_reason} [{profile}]", which="start")

    # ---------------------------------------------------------
    # LAYER 1: FORCE PAUSE (Party Mode / Maintenance Toggle)
    # ---------------------------------------------------------
    pause_ent = (dyn.get("pause_entity") or "").strip()
    pause_state = str(dyn.get("pause_state") or "on").strip().lower()
    if pause_ent:
        curr_pause = get_entity_state(pause_ent)
        if curr_pause == pause_state:
            rt["status"] = "paused"
            rt["detail"] = f"Paused by {pause_ent} == '{curr_pause}'"
            trace.add_step("Layer 1: Force Pause", "warn", rt["detail"])
            trace.finish("skipped", rt["detail"], persist=False)
            return

    # ---------------------------------------------------------
    # LAYER 3: MANUAL OVERRIDE FILTERING
    # ---------------------------------------------------------
    active_override_eids = []
    for eid in expired_eids:
        trace.add_step("Layer 3: Manual Override Reset", "info", f"Override expired for {eid}; resuming.")

    with state.RUNTIME_STATE_LOCK:
        for eid in entity_ids:
            if eid in rt["manual_overrides"]:
                active_override_eids.append(eid)

    if len(active_override_eids) == len(entity_ids) and not force_run:
        first_ov = rt["manual_overrides"][active_override_eids[0]]
        rt["status"] = "manual_override"
        rt["detail"] = first_ov.get("reason", "Manual override active")
        rt["override_expires_utc"] = datetime.fromtimestamp(first_ov["until"], tz=timezone.utc).isoformat() if first_ov.get("until") else None
        trace.add_step("Layer 3: Manual Override", "warn", f"All target entities paused due to manual override: {active_override_eids}")
        trace.finish("skipped", "Manual override active", persist=False)
        return
    elif not active_override_eids:
        rt["override_expires_utc"] = None

    eligible_entities = [eid for eid in entity_ids if eid not in active_override_eids] if not force_run else list(entity_ids)

    # ---------------------------------------------------------
    # LAYER 2: SAFETY GUARDS & VENTILATION INTERLOCKS (Phase 3)
    # ---------------------------------------------------------
    guards = sched.get("entity_guards") or []
    safe_entities = []
    ventilation_commands = []
    ventilation_floors = {}
    for eid in eligible_entities:
        matching_guard = next((g for g in guards if g.get("target_entity") == eid), None)
        if matching_guard and matching_guard.get("guard_sensor"):
            gs = matching_guard["guard_sensor"]
            curr_gs = get_entity_state(gs)
            op = matching_guard.get("operator", "==")
            allowed = str(matching_guard.get("allowed_state", "off")).strip().lower()
            if not rule_eval(op, curr_gs, allowed):
                vres = resolve_guard_ventilation(matching_guard, eid, gs, curr_gs, op, allowed)
                if vres["mode"] == "floor":
                    ventilation_floors[eid] = vres["position"]
                    trace.add_step(f"Layer 2: Wind/Ventilation Guard ({eid})", "info", vres["detail"])
                    safe_entities.append(eid)
                elif vres["mode"] == "hold":
                    ventilation_commands.append((eid, float(vres["position"]), gs, curr_gs))
                    trace.add_step(f"Layer 2: Ventilation Interlock ({eid})", "warn", vres["detail"])
                else:
                    trace.add_step(f"Layer 2: Safety Guard ({eid})", "warn", vres["detail"])
                continue
        safe_entities.append(eid)

    # Execute any ventilation hold commands (e.g. tilted window -> 30% cover or frost temp for climate)
    for eid, vent_val, gs, curr_gs in ventilation_commands:
        dom = eid.split(".")[0]
        if dom == "cover":
            cur_p = (get_entity_state_obj(eid) or {}).get("attributes", {}).get("current_position")
            if cur_p is None or abs(float(cur_p) - vent_val) >= 3:
                record_commanded_entity(sid, eid, vent_val)
                call_home_assistant_service("cover", "set_cover_position", {"entity_id": eid, "position": int(vent_val)}, trace=trace)
        elif dom == "climate":
            cur_t = (get_entity_state_obj(eid) or {}).get("attributes", {}).get("temperature")
            if cur_t is None or abs(float(cur_t) - vent_val) >= 0.4:
                record_commanded_entity(sid, eid, vent_val)
                call_home_assistant_service("climate", "set_temperature", {"entity_id": eid, "temperature": vent_val}, trace=trace)

    if not safe_entities:
        rt["status"] = "guard_blocked"
        rt["detail"] = "All entities held by Safety / Ventilation Guards"
        trace.finish("deferred", rt["detail"], persist=bool(ventilation_commands))
        return

    # ---------------------------------------------------------
    # LAYER 4: ALARM / PRESENCE / RESIDENT SLEEP LAYER (Phase 3)
    # ---------------------------------------------------------
    if dyn.get("enable_alarm_control") and dyn.get("alarm_entity"):
        req_alarm = str(dyn.get("alarm_required_state") or "Armed Away").strip().lower()
        curr_alarm = get_entity_state(dyn["alarm_entity"])
        if curr_alarm != req_alarm:
            rt["status"] = "idle"
            rt["detail"] = f"Alarm gate: {dyn['alarm_entity']} is '{curr_alarm}' (needs '{req_alarm}')"
            trace.add_step("Layer 4: Alarm Control Gate", "fail", rt["detail"])
            trace.finish("skipped", rt["detail"], persist=False)
            return

    resident_sensor = (dyn.get("resident_sensor") or "").strip()
    if resident_sensor:
        sleep_state = str(dyn.get("resident_sleep_state") or "on").strip().lower()
        curr_res = get_entity_state(resident_sensor)
        if curr_res == sleep_state:
            rt["status"] = "resident_asleep"
            res_pos = dyn.get("resident_sleep_position")
            rt["detail"] = f"Resident asleep ({resident_sensor} == '{curr_res}')"
            trace.add_step("Layer 4: Resident Sleep Mode", "info", rt["detail"])
            if res_pos not in (None, "") and profile == "solar_cover":
                target_r = int(float(res_pos))
                moved_any = False
                for eid in safe_entities:
                    cur_p = rt["virtual_positions"].get(eid)
                    if cur_p is None:
                        cur_p = (get_entity_state_obj(eid) or {}).get("attributes", {}).get("current_position")
                    if cur_p is None or abs(float(cur_p) - target_r) >= 3:
                        record_commanded_entity(sid, eid, target_r)
                        call_home_assistant_service("cover", "set_cover_position", {"entity_id": eid, "position": target_r}, trace=trace)
                        moved_any = True
                rt["target_display"] = f"{target_r}% (Sleep)"
                if moved_any:
                    save_runtime_state()
                    trace.finish("success", f"Held privacy sleep position {target_r}%", persist=not silent_log)
                    return
            trace.finish("skipped", rt["detail"], persist=False)
            return

    presence_entities = [p.strip() for p in (dyn.get("presence_entities") or []) if p and str(p).strip()]
    anyone_home = True
    if presence_entities:
        anyone_home = any(get_entity_state(p) in ("home", "on") for p in presence_entities)
        trace.add_step("Layer 4: Presence Check", "info", f"Anyone Home = {anyone_home} ({presence_entities})")

    # Standard Workday / Calendar / Condition Rules Gate
    if not evaluate_workday_and_calendar_filters(sched, target_dt=now_local, trace=trace, check_runtime_conditions=True):
        rt["status"] = "idle"
        rt["detail"] = "Schedule conditions not met"
        trace.finish("skipped", rt["detail"], persist=False)
        return
    if sched.get("condition") and not evaluate_ha_template(sched["condition"]):
        rt["status"] = "idle"
        rt["detail"] = "Global Jinja2 condition false"
        trace.add_step("Global Template Condition", "fail", sched.get("condition"))
        trace.finish("skipped", rt["detail"], persist=False)
        return

    # ---------------------------------------------------------
    # LAYER 5: UNIVERSAL HYSTERESIS + STABILITY DEBOUNCE
    # ---------------------------------------------------------
    hyst_rules = dyn.get("hysteresis_rules") or []
    # If resuming after a manual override, discard stale latched state from before the pause
    if override_just_expired:
        was_active = False
        rt["pending_start_since"] = None
        rt["pending_stop_since"] = None
    else:
        was_active = bool(rt.get("is_active", False))
    new_active = was_active

    if hyst_rules:
        forecast_offset, forecast_target_eid = resolve_forecast_boost(dyn, trace=trace)
        all_want_start = True
        any_wants_stop = False
        hyst_logs = []
        for hr in hyst_rules:
            h_eid = hr.get("entity_id")
            if not h_eid: continue
            used_eid = h_eid
            val = get_entity_float(h_eid)
            fallback_eid = (hr.get("fallback_entity_id") or "").strip()
            if val is None and fallback_eid:
                val = get_entity_float(fallback_eid)
                if val is not None:
                    used_eid = f"{fallback_eid} [fallback]"
            direction = hr.get("direction", "above")
            base_start_t = float(hr.get("start_threshold") or 0)
            start_t = base_start_t
            stop_t = float(hr.get("stop_threshold") or 0)
            boost_applied = False
            if forecast_offset != 0.0:
                if (forecast_target_eid and h_eid == forecast_target_eid) or (not forecast_target_eid and "temp" in h_eid.lower()):
                    start_t = round(base_start_t + forecast_offset, 2)
                    boost_applied = True
            if val is None:
                all_want_start = False
                hyst_logs.append(f"{h_eid}=unavailable" + (f" (fallback {fallback_eid}=unavailable)" if fallback_eid else ""))
                continue
            boost_note = f" [boosted from {base_start_t:g}]" if boost_applied else ""
            if direction == "below":
                w_start = val <= start_t
                w_stop = val >= stop_t
                hyst_logs.append(f"{used_eid}={val:.1f} (start<={start_t:g}{boost_note}, stop>={stop_t:g})")
            else:
                w_start = val >= start_t
                w_stop = val <= stop_t
                hyst_logs.append(f"{used_eid}={val:.1f} (start>={start_t:g}{boost_note}, stop<={stop_t:g})")
            if not w_start: all_want_start = False
            if w_stop: any_wants_stop = True

        start_wait = float(dyn.get("start_wait_seconds") or 0)
        stop_wait = float(dyn.get("stop_wait_seconds") or 0)

        if not was_active:
            rt["pending_stop_since"] = None
            if all_want_start:
                if start_wait <= 0 or force_run:
                    new_active = True
                    rt["pending_start_since"] = None
                else:
                    if not rt.get("pending_start_since"):
                        rt["pending_start_since"] = now_ts
                    elapsed_w = now_ts - rt["pending_start_since"]
                    if elapsed_w >= start_wait:
                        new_active = True
                        rt["pending_start_since"] = None
                    else:
                        trace.add_step("Layer 5: Start Stability Wait", "info", f"Conditions met; waiting {elapsed_w:.0f}s / {start_wait:.0f}s")
            else:
                rt["pending_start_since"] = None
        else:
            rt["pending_start_since"] = None
            if any_wants_stop:
                if stop_wait <= 0 or force_run:
                    new_active = False
                    rt["pending_stop_since"] = None
                else:
                    if not rt.get("pending_stop_since"):
                        rt["pending_stop_since"] = now_ts
                    elapsed_w = now_ts - rt["pending_stop_since"]
                    if elapsed_w >= stop_wait:
                        new_active = False
                        rt["pending_stop_since"] = None
                    else:
                        trace.add_step("Layer 5: Stop Stability Wait", "info", f"Stop condition met; waiting {elapsed_w:.0f}s / {stop_wait:.0f}s")
            else:
                rt["pending_stop_since"] = None

        trace.add_step("Layer 5: Hysteresis Evaluation", "pass" if new_active else "info", f"Active={new_active} (was {was_active}) | " + "; ".join(hyst_logs))
    else:
        new_active = True

    rt["is_active"] = new_active

    # ---------------------------------------------------------
    # LAYER 6: PLUGGABLE DYNAMIC PROFILES
    # ---------------------------------------------------------
    moved_any = False
    move_threshold = float(dyn.get("movement_threshold") or 5)

    # --- PROFILE 1: SOLAR COVER TRACKING / SHADING ---
    if profile == "solar_cover":
        sun_obj = get_entity_state_obj("sun.sun")
        sun_attrs = (sun_obj.get("attributes") or {}) if sun_obj else state.SUN_ATTRS
        sun_azi = float(sun_attrs.get("azimuth") or 0)
        sun_ele = float(sun_attrs.get("elevation") or 0)

        win_azi = float(dyn.get("window_azimuth") or 250)
        fov_l = float(dyn.get("fov_left") or 90)
        fov_r = float(dyn.get("fov_right") or 90)
        min_el = float(dyn.get("min_sun_elevation") if dyn.get("min_sun_elevation") not in (None, "") else 6)
        max_el = float(dyn.get("max_sun_elevation") if dyn.get("max_sun_elevation") not in (None, "") else 90)
        win_size = str(dyn.get("window_size") or "medium").lower()
        open_pos = int(float(dyn.get("open_position") if dyn.get("open_position") not in (None, "") else 100))
        min_shade_pos = int(float(dyn.get("min_shading_position") if dyn.get("min_shading_position") not in (None, "") else 0))

        # Safe 360-degree FOV check
        if fov_l + fov_r >= 360:
            is_in_fov = True
        else:
            start_deg = (win_azi - fov_l) % 360
            end_deg = (win_azi + fov_r) % 360
            if start_deg <= end_deg:
                is_in_fov = (start_deg <= sun_azi <= end_deg)
            else:
                is_in_fov = (sun_azi >= start_deg or sun_azi <= end_deg)

        ele_ok = (min_el <= sun_ele <= max_el)
        sun_rising = sun_attrs.get("rising")
        raw_hold_el = dyn.get("evening_hold_elevation")
        evening_hold_el = float(raw_hold_el) if raw_hold_el not in (None, "") else 15.0
        would_open = (not is_in_fov) or (not ele_ok) or (not new_active)

        evening_standby = (
            (sun_rising is False)
            and (not force_run)
            and (
                (sun_ele < min_el and rt.get("status") != "tracking")
                or (evening_hold_el > 0 and sun_ele < evening_hold_el and would_open)
            )
        )

        if evening_standby:
            hold_limit = evening_hold_el if (evening_hold_el > 0 and sun_ele < evening_hold_el and would_open) else min_el
            calc_detail = f"Evening standby: Sun setting ({sun_ele:.1f}° < {hold_limit:g}°), holding covers as-is"
            trace.add_step("Layer 6: Solar Cover Math", "info", calc_detail)
            rt["status"] = "idle"
            rt["detail"] = calc_detail
            rt["last_eval_ts"] = now_ts
            trace.finish("skipped", calc_detail, persist=False)
            return

        if not is_in_fov or not ele_ok or not new_active:
            target_pos = open_pos
            calc_detail = f"Open ({open_pos}%): InFOV={is_in_fov}, Elev={sun_ele:.1f}° ({min_el:g}°..{max_el:g}°), HysteresisActive={new_active}"
        else:
            if dyn.get("shading_mode") == "fixed":
                target_pos = int(float(dyn.get("fixed_shading_position") if dyn.get("fixed_shading_position") not in (None, "") else 25))
                calc_detail = f"Fixed Shading ({target_pos}%): Sun Az={sun_azi:.1f}°, Elev={sun_ele:.1f}°"
            else:
                diff = abs(sun_azi - win_azi)
                if diff > 180: diff = 360 - diff
                # Safe max_dev (fixes v8.4 zero-division bug!)
                max_dev = min(fov_l, fov_r) if min(fov_l, fov_r) > 0 else max(fov_l, fov_r, 1.0)
                raw = max(0.0, min(100.0, (diff / max_dev) * 100.0))
                scale = 0.7 if win_size == "large" else 0.8 if win_size == "medium" else 1.0
                target_pos = int(round(raw * scale))
                if min_shade_pos > 0 and target_pos < min_shade_pos:
                    target_pos = min_shade_pos
                calc_detail = f"Proportional ({target_pos}%): Sun Az={sun_azi:.1f}° (diff={diff:.1f}°/{max_dev:.0f}°), Elev={sun_ele:.1f}°, Size={win_size} ({scale}x)" + (f", Floor={min_shade_pos}%" if min_shade_pos > 0 else "")

        trace.add_step("Layer 6: Solar Cover Math", "pass", calc_detail)
        rt["target_display"] = f"{target_pos}%"
        rt["status"] = "tracking" if (new_active and is_in_fov and ele_ok) else "idle"
        rt["detail"] = calc_detail

        calib_min = float(dyn.get("calibration_interval_min") or 0)
        calib_timeout = max(5.0, min(90.0, float(dyn.get("calibration_timeout_sec") or 15)))
        needs_calib = (
            calib_min > 0
            and (now_ts - float(rt.get("last_calibration_ts") or 0)) >= calib_min * 60.0
            and is_in_fov and 5 < target_pos < 95
        )
        v_helper = (dyn.get("virtual_position_helper") or "").strip()

        is_actively_shading = bool(is_in_fov and ele_ok and new_active)
        for eid in safe_entities:
            eff_target = target_pos
            ceil_entry = (rt.get("manual_shade_ceilings") or {}).get(eid)
            if is_actively_shading and isinstance(ceil_entry, dict) and ceil_entry.get("ceiling") is not None:
                ceiling_pos = int(round(float(ceil_entry["ceiling"])))
                if eff_target > ceiling_pos:
                    trace.add_step(
                        f"Layer 6: Manual Shading Ceiling ({eid})",
                        "info",
                        f"Capped shading target {eff_target}% -> {ceiling_pos}% (user closed blind to {ceiling_pos}%)",
                    )
                    eff_target = ceiling_pos
                    rt["target_display"] = f"{eff_target}% (Cap)"
            elif not is_actively_shading and ceil_entry is not None:
                with state.RUNTIME_STATE_LOCK:
                    rt.setdefault("manual_shade_ceilings", {}).pop(eid, None)
                save_runtime_state()
                trace.add_step(
                    f"Layer 6: Manual Shading Ceiling Cleared ({eid})",
                    "info",
                    "Sun shading no longer active; reopening to open position and clearing manual ceiling",
                )

            if eid in ventilation_floors:
                v_floor = int(round(ventilation_floors[eid]))
                if eff_target < v_floor:
                    trace.add_step(
                        f"Layer 2/6: Ventilation Floor ({eid})",
                        "info",
                        f"Clamped target {eff_target}% -> {v_floor}% (window open, light wind)",
                    )
                    eff_target = v_floor
                    rt["target_display"] = f"{eff_target}% (Vent)"

            stored_p = rt["virtual_positions"].get(eid)
            if stored_p is None:
                obj = get_entity_state_obj(eid)
                stored_p = float((obj.get("attributes") or {}).get("current_position", open_pos)) if obj else float(open_pos)

            if abs(eff_target - stored_p) >= move_threshold or override_just_expired or force_run:
                if needs_calib:
                    edge_svc = "close_cover" if eff_target < 50 else "open_cover"
                    edge_state = "closed" if eff_target < 50 else "open"
                    edge_pos = 0 if edge_state == "closed" else 100
                    cov_obj = get_entity_state_obj(eid) or {}
                    is_assumed = bool((cov_obj.get("attributes") or {}).get("assumed_state", False))
                    trace.add_step("Safe Recalibration", "info", f"Driving {eid} to {edge_state} (wait up to {calib_timeout:.0f}s, assumed_state={is_assumed})")
                    record_commanded_entity(sid, eid, edge_pos)
                    call_home_assistant_service("cover", edge_svc, {"entity_id": eid}, trace=trace)
                    if is_assumed:
                        time.sleep(calib_timeout)
                    else:
                        deadline = time.time() + calib_timeout
                        while time.time() < deadline:
                            time.sleep(1.5)
                            cur_obj = get_entity_state_obj(eid) or {}
                            cur_pos = (cur_obj.get("attributes") or {}).get("current_position")
                            if cur_pos is not None:
                                if (edge_state == "open" and float(cur_pos) >= 99) or (edge_state == "closed" and float(cur_pos) <= 1):
                                    break
                            elif get_entity_state(eid) == edge_state and edge_state == "closed":
                                break
                    rt["last_calibration_ts"] = time.time()

                record_commanded_entity(sid, eid, eff_target)
                call_home_assistant_service("cover", "set_cover_position", {"entity_id": eid, "position": eff_target}, trace=trace)
                if v_helper:
                    call_home_assistant_service("input_number", "set_value", {"entity_id": v_helper, "value": eff_target}, silent=True)
                moved_any = True

    # --- PROFILE 2: ADAPTIVE CLIMATE (AHC V5 Style) ---
    elif profile == "climate_adaptive":
        comfort_t = float(dyn.get("comfort_temp") or 21.5)
        eco_t = float(dyn.get("eco_temp") or 17.5)
        away_offset = float(dyn.get("away_offset") or 2.0)
        hvac_mode = (dyn.get("hvac_mode") or "heat").strip()

        # Outside temp heating deactivation check
        outside_ok = True
        out_sensor = (dyn.get("outside_temp_sensor") or "").strip()
        out_limit = dyn.get("outside_temp_threshold")
        if out_sensor and out_limit not in (None, ""):
            out_val = get_entity_float(out_sensor)
            if out_val is not None:
                if hvac_mode == "heat" and out_val > float(out_limit):
                    outside_ok = False
                elif hvac_mode == "cool" and out_val < float(out_limit):
                    outside_ok = False

        if not outside_ok:
            target_t = eco_t
            target_mode = "off" if dyn.get("turn_off_outside_threshold") else hvac_mode
            c_detail = f"Outside temp threshold reached -> {target_mode} ({target_t}°C)"
            rt["status"] = "idle"
        elif not anyone_home:
            target_t = round(max(eco_t, comfort_t - away_offset), 1) if dyn.get("away_offset") not in (None, "") else eco_t
            target_mode = hvac_mode
            c_detail = f"Away Mode -> {target_t}°C"
            rt["status"] = "idle"
        elif new_active:
            target_t = comfort_t
            target_mode = hvac_mode
            c_detail = f"Comfort Mode -> {target_t}°C ({target_mode})"
            rt["status"] = "tracking"
        else:
            target_t = eco_t
            target_mode = hvac_mode
            c_detail = f"Eco Mode -> {target_t}°C"
            rt["status"] = "idle"

        trace.add_step("Layer 6: Adaptive Climate", "pass", c_detail)
        rt["target_display"] = f"{target_t}°C"
        rt["detail"] = c_detail
        temp_tol = max(0.3, float(dyn.get("movement_threshold") or 0.5))

        for eid in safe_entities:
            obj = get_entity_state_obj(eid)
            curr_mode = str(obj.get("state", "")).lower() if obj else ""
            curr_setpoint = (obj.get("attributes") or {}).get("temperature") if obj else None
            if target_mode == "off":
                if curr_mode != "off":
                    record_commanded_entity(sid, eid, "off")
                    call_home_assistant_service("climate", "turn_off", {"entity_id": eid}, trace=trace)
                    moved_any = True
            else:
                if curr_mode != target_mode:
                    record_commanded_entity(sid, eid, target_mode)
                    call_home_assistant_service("climate", "set_hvac_mode", {"entity_id": eid, "hvac_mode": target_mode}, trace=trace)
                    moved_any = True
                if curr_setpoint is None or abs(float(curr_setpoint) - target_t) >= temp_tol or force_run:
                    record_commanded_entity(sid, eid, target_t)
                    call_home_assistant_service("climate", "set_temperature", {"entity_id": eid, "temperature": target_t}, trace=trace)
                    moved_any = True

    # --- PROFILE 3: PROPORTIONAL SENSOR SCALING ---
    elif profile == "proportional":
        src_ent = (dyn.get("source_entity") or "").strip()
        src_val = get_entity_float(src_ent)
        in_min = float(dyn.get("input_min") or 0)
        in_max = float(dyn.get("input_max") or 100)
        out_min = float(dyn.get("output_min") or 0)
        out_max = float(dyn.get("output_max") or 100)
        invert = bool(dyn.get("invert_output", False))

        if src_val is None or not new_active:
            idle_val = dyn.get("idle_output_value")
            if idle_val in (None, ""):
                rt["status"], rt["detail"] = "idle", f"Inactive or source '{src_ent}' unavailable"
                trace.finish("skipped", rt["detail"], persist=False)
                return
            target_val = float(idle_val)
            p_detail = f"Idle Output -> {target_val}"
            rt["status"] = "idle"
        else:
            span = (in_max - in_min) if (in_max != in_min) else 1.0
            ratio = max(0.0, min(1.0, (src_val - in_min) / span))
            if invert: ratio = 1.0 - ratio
            target_val = round(out_min + ratio * (out_max - out_min), 1)
            p_detail = f"Scaled {src_ent}={src_val} [{in_min}..{in_max}] -> {target_val} [{out_min}..{out_max}]"
            rt["status"] = "tracking"

        trace.add_step("Layer 6: Proportional Scaling", "pass", p_detail)
        rt["target_display"] = f"{target_val}"
        rt["detail"] = p_detail

        for eid in safe_entities:
            prev_v = rt["virtual_positions"].get(eid)
            if prev_v is None or abs(target_val - prev_v) >= move_threshold or force_run:
                dom = eid.split(".")[0]
                record_commanded_entity(sid, eid, target_val)
                if dom == "light":
                    if target_val <= 0:
                        call_home_assistant_service("light", "turn_off", {"entity_id": eid}, trace=trace)
                    else:
                        call_home_assistant_service("light", "turn_on", {"entity_id": eid, "brightness_pct": int(round(target_val))}, trace=trace)
                elif dom == "fan":
                    if target_val <= 0:
                        call_home_assistant_service("fan", "turn_off", {"entity_id": eid}, trace=trace)
                    else:
                        call_home_assistant_service("fan", "set_percentage", {"entity_id": eid, "percentage": int(round(target_val))}, trace=trace)
                elif dom == "cover":
                    call_home_assistant_service("cover", "set_cover_position", {"entity_id": eid, "position": int(round(target_val))}, trace=trace)
                elif dom == "number":
                    call_home_assistant_service("number", "set_value", {"entity_id": eid, "value": target_val}, trace=trace)
                elif dom == "climate":
                    call_home_assistant_service("climate", "set_temperature", {"entity_id": eid, "temperature": target_val}, trace=trace)
                moved_any = True

    # --- PROFILE 4: BINARY HYSTERESIS (ON / OFF) ---
    elif profile == "binary_hysteresis":
        start_svc = sched.get("service") or ""
        end_svc = get_opposite_service(start_svc, sched.get("end_service"))
        desired_svc = start_svc if new_active else end_svc
        expected_state = determine_target_state(desired_svc, sched) if desired_svc else None

        rt["status"] = "tracking" if new_active else "idle"
        rt["target_display"] = "ACTIVE" if new_active else "IDLE"
        rt["detail"] = f"Hysteresis {'ACTIVE' if new_active else 'IDLE'} -> {desired_svc or 'none'}"

        if desired_svc and "." in desired_svc:
            dom, svc = desired_svc.split(".", 1)
            for eid in safe_entities:
                cur_s = get_entity_state(eid)
                if not expected_state or cur_s != expected_state or force_run:
                    record_commanded_entity(sid, eid, expected_state or desired_svc)
                    call_home_assistant_service(dom, svc, {"entity_id": eid}, trace=trace)
                    moved_any = True

    rt["last_eval_ts"] = now_ts
    if moved_any or (new_active != was_active) or override_just_expired:
        save_runtime_state()
        trace.finish("success", rt["detail"], persist=not silent_log)
    else:
        trace.finish("skipped", f"No adjustment needed ({rt['detail']})", persist=False)

def check_dynamic_schedules():
    """Dedicated background loop for Strategy 3 (Dynamic / Adaptive Control) schedules."""
    time.sleep(3)
    while True:
        try:
            now_ts = time.time()
            with state.CACHE_LOCK:
                schedules_copy = state.SCHEDULES_CACHE.copy()
            for sid, sched in schedules_copy.items():
                if not isinstance(sched, dict) or not sched.get("enabled", True): continue
                if not sched.get("use_dynamic_mode"): continue
                dyn = sched.get("dynamic_config") or {}
                poll_sec = max(15.0, float(dyn.get("poll_interval_seconds") or 300))
                rt = get_runtime_entry(sid)
                if (now_ts - float(rt.get("last_eval_ts") or 0)) < poll_sec:
                    continue
                rt["last_eval_ts"] = now_ts
                try:
                    evaluate_dynamic_schedule(sid, sched, force_run=False, trigger_reason=f"Periodic ({int(poll_sec)}s)")
                except Exception as dyn_err:
                    log.error(f"❌ Error in Dynamic Control '{sched.get('name', sid)}': {dyn_err}", exc_info=True)
        except Exception as e:
            log.debug(f"Dynamic loop exception: {e}")
        time.sleep(5.0)


# -------------------------------------------------------------
