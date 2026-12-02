"""AI Vision analysis and Smart Push Notifications (multi-target, repeat, auto-clear)."""
import json
import time
import threading
from datetime import datetime, timezone

import state
from state import log
from storage import TraceRun, get_runtime_entry, save_runtime_state
from ha_client import (
    get_entity_state,
    get_entity_state_obj,
    evaluate_ha_template_str,
    call_home_assistant_service,
)
from evaluators import rule_eval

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
            if not title and "title" in data_val: title = str(data_val["title"])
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
        "ai_response": "", "ai_title": "", "response.response_text": "",
        "response.title": "", "response.data": "", "ai_suppressed": False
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

    domain, service, payload = "ai_task", "generate_data", {}

    if provider_type == "ai_task":
        payload = {"task_name": ai_config.get("task_name") or "camera_motion_analysis", "instructions": prompt}
        if ai_config.get("ai_task_entity"): payload["entity_id"] = ai_config["ai_task_entity"].strip()
        if source_entity:
            ent_domain = source_entity.split(".")[0]
            payload["attachments"] = [{"media_content_id": f"media-source://{ent_domain}/{source_entity}", "media_content_type": "image/jpeg"}]
    elif provider_type == "llmvision":
        domain = "llmvision"
        service = ai_config.get("llmvision_service") or "image_analyzer"
        payload = {
            "message": prompt, "remember": bool(ai_config.get("remember", False)), "include_filename": False,
            "target_width": int(ai_config.get("target_width") or 1280), "max_tokens": int(ai_config.get("max_tokens") or 150),
            "generate_title": bool(ai_config.get("generate_title", True)), "expose_images": bool(ai_config.get("expose_images", False)),
        }
        if ai_config.get("provider"): payload["provider"] = ai_config["provider"].strip()
        if ai_config.get("model"): payload["model"] = ai_config["model"].strip()
        if source_entity: payload["image_entity"] = [source_entity]
    elif provider_type == "google_genai":
        domain, service, payload = "google_generative_ai_conversation", "generate_content", {"prompt": prompt}
        if ai_config.get("image_filename"): payload["filenames"] = [ai_config["image_filename"].strip()]
    elif provider_type == "custom":
        custom_svc = (ai_config.get("custom_service") or "ai_task.generate_data").strip()
        if "." in custom_svc: domain, service = custom_svc.split(".", 1)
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
        result_vars.update({
            "ai_response": ai_text, "ai_title": ai_title,
            "response.response_text": ai_text, "response.title": ai_title, "response.data": ai_text
        })
        suppress_phrase = (ai_config.get("suppress_if_contains") or "").strip()
        if suppress_phrase and suppress_phrase.lower() in ai_text.lower():
            result_vars["ai_suppressed"] = True
            if trace: trace.add_step("AI False-Alarm Filter", "warn", f"AI matched suppression '{suppress_phrase}'.", data={"ai_response": ai_text})
        elif trace:
            trace.add_step("AI Analysis Complete", "pass", ai_text, data={"title": ai_title, "response": ai_text})
    return result_vars

def parse_notify_services(notif_config: dict):
    raw_targets = []
    if notif_config.get("services") and isinstance(notif_config["services"], list):
        raw_targets.extend(notif_config["services"])
    if notif_config.get("service"):
        raw_targets.extend([s.strip() for s in str(notif_config["service"]).split(",") if s.strip()])
    seen = set()
    cleaned = []
    for svc in raw_targets:
        full = svc if "." in svc else f"notify.{svc}"
        if full not in seen:
            seen.add(full)
            cleaned.append(full)
    return cleaned or ["notify.notify"]

def cancel_repeat_notification(schedule_id):
    with state.REPEAT_NOTIF_LOCK:
        t = state.ACTIVE_REPEAT_NOTIF_TIMERS.pop(schedule_id, None)
        if t:
            try: t.cancel()
            except Exception: pass

def clear_active_notification(schedule_id, sched):
    cancel_repeat_notification(schedule_id)
    notif_config = sched.get("notification_config") or {}
    if not notif_config.get("enabled") or not notif_config.get("auto_clear_on_exit"):
        return
    rt = get_runtime_entry(schedule_id)
    tag = rt.get("active_notification_tag")
    if not tag:
        return
    rt["active_notification_tag"] = None
    save_runtime_state()
    targets = parse_notify_services(notif_config)
    log.info(f"🧹 Auto-clearing notification (tag='{tag}') for '{sched.get('name')}' across {targets}")
    for svc_full in targets:
        domain, svc = svc_full.split(".", 1)
        call_home_assistant_service(domain, svc, {"message": "clear_notification", "data": {"tag": tag}}, silent=True)

def dispatch_notification(notif_config: dict, schedule_name: str, context_vars: dict, trace: TraceRun = None, schedule_id: str = None, schedule_details: dict = None):
    if not notif_config or not notif_config.get("enabled"):
        return
    if context_vars.get("ai_suppressed"):
        log.info(f"🔕 Skipping notification for '{schedule_name}' because AI marked event as suppressed/false alarm.")
        return

    targets = parse_notify_services(notif_config)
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

    payload = {"title": rendered_title, "message": rendered_message}
    data_obj = {}

    image_entity = (notif_config.get("image_entity") or "").strip()
    if image_entity:
        if image_entity.startswith("camera."): data_obj["image"] = f"/api/camera_proxy/{image_entity}"
        elif image_entity.startswith("image."): data_obj["image"] = f"/api/image_proxy/{image_entity}"
        else: data_obj["image"] = image_entity

    if notif_config.get("click_url"):
        data_obj["url"] = notif_config["click_url"].strip()
        data_obj["clickAction"] = notif_config["click_url"].strip()

    # Smart Notification Visual Styling Fields (Malte-style)
    if notif_config.get("color"):
        data_obj["color"] = str(notif_config["color"]).strip()
    if notif_config.get("icon"):
        icon_val = str(notif_config["icon"]).strip()
        data_obj["notification_icon"] = icon_val if icon_val.startswith("mdi:") else f"mdi:{icon_val}"
    if notif_config.get("persistent"):
        data_obj["persistent"] = True
        data_obj["sticky"] = True
    if notif_config.get("interruption_level"):
        data_obj["push"] = {"interruption-level": str(notif_config["interruption_level"]).strip()}

    # Tag management (required for auto-clear & persistent replacement)
    tag_val = (notif_config.get("tag") or "").strip()
    if not tag_val and (notif_config.get("auto_clear_on_exit") or notif_config.get("persistent")):
        tag_val = f"adv_sched_{schedule_id or 'alert'}"
    if tag_val:
        data_obj["tag"] = tag_val

    if notif_config.get("custom_data_json"):
        try:
            rendered_custom = evaluate_ha_template_str(str(notif_config["custom_data_json"]), extra_vars=template_vars)
            extra_data = json.loads(rendered_custom)
            if isinstance(extra_data, dict): data_obj.update(extra_data)
        except Exception: pass

    if data_obj: payload["data"] = data_obj

    for svc_full in targets:
        domain, service = svc_full.split(".", 1)
        call_home_assistant_service(domain, service, payload, return_response=False, trace=trace)

    # Track tag for auto-clear & arm repeat/nagging alert timer if enabled
    if schedule_id:
        rt = get_runtime_entry(schedule_id)
        final_tag = data_obj.get("tag")
        if final_tag and notif_config.get("auto_clear_on_exit"):
            rt["active_notification_tag"] = final_tag
            save_runtime_state()

        repeat_sec = float(notif_config.get("repeat_interval_seconds") or 0)
        if notif_config.get("repeat_enabled") and repeat_sec >= 30 and schedule_details:
            cancel_repeat_notification(schedule_id)
            def _repeat_cb(sid=schedule_id, sdata=schedule_details, ncfg=notif_config, sname=schedule_name, cvars=context_vars):
                # Re-verify at least one device trigger is still in its issue state before nagging
                trigs = sdata.get("device_triggers") or []
                still_active = False
                for t in trigs:
                    eid = t.get("entity_id")
                    if eid and rule_eval(t.get("operator", "=="), get_entity_state(eid), str(t.get("to_state", ""))):
                        still_active = True
                        break
                if still_active and sdata.get("enabled", True):
                    log.info(f"🔁 Repeating alert notification for '{sname}' (issue state still active).")
                    dispatch_notification(ncfg, sname, cvars, trace=None, schedule_id=sid, schedule_details=sdata)
                else:
                    cancel_repeat_notification(sid)
            t = threading.Timer(repeat_sec, _repeat_cb)
            t.daemon = True
            with state.REPEAT_NOTIF_LOCK:
                state.ACTIVE_REPEAT_NOTIF_TIMERS[schedule_id] = t
            t.start()
            if trace:
                trace.add_step("Repeat Alert Timer", "info", f"Will re-notify every {int(repeat_sec)}s until resolved.")


# -------------------------------------------------------------
