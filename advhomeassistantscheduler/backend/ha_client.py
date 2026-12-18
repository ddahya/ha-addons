"""Home Assistant REST API client, entity state cache, templates, and service calls."""
import re
import json
import time
import requests

import state
from state import log

def seed_entity_state_cache():
    if not state.SUPERVISOR_TOKEN:
        return
    try:
        resp = state.HA_SESSION.get(f"{state.HA_BASE_URL}/states", timeout=10)
        if resp.status_code == 200:
            items = resp.json()
            if isinstance(items, list):
                with state.ENTITY_CACHE_LOCK:
                    state.ENTITY_STATE_CACHE.clear()
                    for item in items:
                        eid = item.get("entity_id")
                        if eid:
                            state.ENTITY_STATE_CACHE[eid] = item
                    state.ENTITY_CACHE_READY = True
                log.info(f"⚡ Seeded in-memory entity state cache with {len(state.ENTITY_STATE_CACHE)} entities.")
    except Exception as e:
        log.debug(f"Could not seed entity state cache: {e}")


def get_entity_state_obj(entity_id, force_refresh=False):
    if not entity_id:
        return None
    if not force_refresh and state.ENTITY_CACHE_READY:
        with state.ENTITY_CACHE_LOCK:
            cached = state.ENTITY_STATE_CACHE.get(entity_id)
            if cached is not None:
                return cached
    if not state.SUPERVISOR_TOKEN:
        return None
    try:
        resp = state.HA_SESSION.get(f"{state.HA_BASE_URL}/states/{entity_id}", timeout=5)
        if resp.status_code == 200:
            obj = resp.json()
            if isinstance(obj, dict):
                with state.ENTITY_CACHE_LOCK:
                    state.ENTITY_STATE_CACHE[entity_id] = obj
            return obj
    except Exception:
        pass
    return None

def get_entity_state(entity_id):
    obj = get_entity_state_obj(entity_id)
    if obj:
        return str(obj.get("state", "")).lower()
    return ""

def get_entity_float(entity_id, default=None):
    obj = get_entity_state_obj(entity_id)
    if not obj: return default
    raw = str(obj.get("state", ""))
    try:
        return float(raw)
    except (ValueError, TypeError):
        m = re.search(r"[-+]?(?:\d*\.\d+|\d+)", raw)
        if m:
            try: return float(m.group())
            except Exception: pass
    return default


def evaluate_ha_template_str(template_string: str, extra_vars: dict = None) -> str:
    if not state.SUPERVISOR_TOKEN or not template_string:
        return str(template_string or "")
    rendered_input = str(template_string)
    if extra_vars:
        for k, v in extra_vars.items():
            rendered_input = re.sub(r"\{\{\s*" + re.escape(k) + r"\s*\}\}", str(v), rendered_input)
    if "{{" not in rendered_input and "{%" not in rendered_input:
        return rendered_input
    try:
        resp = state.HA_SESSION.post(f"{state.HA_BASE_URL}/template", json={"template": rendered_input}, timeout=10)
        if resp.status_code == 200:
            return resp.text.strip()
    except Exception:
        pass
    return rendered_input

def evaluate_ha_template(template_string: str, extra_vars: dict = None) -> bool:
    rendered = evaluate_ha_template_str(template_string, extra_vars=extra_vars)
    return rendered.strip().lower() in ("true", "on", "1", "yes")

def _is_transient_ha_error(exc):
    if isinstance(exc, (requests.ConnectionError, requests.Timeout)):
        return True
    if isinstance(exc, requests.HTTPError) and exc.response is not None:
        return exc.response.status_code in (502, 503, 504)
    return False


def call_home_assistant_service(domain, service, data=None, return_response=False, trace=None, silent=False, retry_transient=False, max_wait_seconds=180.0, retry_interval=15.0):
    if not state.SUPERVISOR_TOKEN:
        if trace: trace.add_step(f"Service {domain}.{service}", "error", "Missing SUPERVISOR_TOKEN")
        return False, None

    url = f"{state.HA_BASE_URL}/services/{domain}/{service}"
    if return_response:
        url += "?return_response"

    payload = data.copy() if data else {}
    if not silent:
        log.debug(f"Sending service call {domain}.{service} (return_response={return_response}) with payload: {json.dumps(payload)}")

    deadline = (time.monotonic() + float(max_wait_seconds)) if retry_transient else 0.0
    attempt = 0

    req_timeout = 45 if return_response else (25 if (domain == "homeassistant" and service == "update_entity") else 15)

    while True:
        attempt += 1
        try:
            resp = state.HA_SESSION.post(url, json=payload, timeout=req_timeout)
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
                detail = f"Target: {payload.get('entity_id', 'service-level')}"
                if attempt > 1:
                    detail += f" (succeeded on retry #{attempt})"
                trace.add_step(
                    f"Service Call: {domain}.{service}",
                    "pass",
                    detail,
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
            if retry_transient and _is_transient_ha_error(e) and time.monotonic() < deadline:
                sleep_for = min(float(retry_interval), max(0.0, deadline - time.monotonic()))
                log.warning(f"⏳ Transient HA error calling {domain}.{service} (attempt {attempt}): {err_detail}. Retrying in {sleep_for:.0f}s...")
                if sleep_for > 0:
                    time.sleep(sleep_for)
                continue
            if silent and isinstance(e, requests.Timeout):
                log.debug(f"Silent timeout calling service {domain}.{service}: {err_detail}")
            else:
                log.error(f"Error calling service {domain}.{service}: {err_detail}")
            if trace:
                trace.add_step(f"Service Call: {domain}.{service}", "error", err_detail, data={"payload": payload})
            return False, None


def get_current_sun_attrs():
    if not state.SUPERVISOR_TOKEN: return None
    try:
        resp = state.HA_SESSION.get(f"{state.HA_BASE_URL}/states/sun.sun", timeout=10)
        resp.raise_for_status()
        return resp.json().get("attributes", {})
    except requests.RequestException: return None

