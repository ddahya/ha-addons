"""House-wide settings, managed HA virtual sensors, PV clear-sky model, and auto-calibration."""
import os
import math
import json
import copy
import time
import threading
from datetime import datetime, timedelta, timezone

import state
from state import log
from storage import atomic_write_json, get_schedules_dir
from ha_client import get_entity_state_obj, get_entity_float, get_current_sun_attrs

HOME_SETTINGS_LOCK = threading.RLock()
MANAGED_SENSORS_LOCK = threading.RLock()

# Tracks previous hysteresis state for managed sunshine sensors
_SUNNY_LATCH_STATE = {
    "pv": False,
    "lux": False,
    "weather": False,
    "unified": False,
}

# Last computed live values for UI status pills & Managed Sensors tab
LIVE_SENSOR_SNAPSHOT = {
    "pv_clear_sky": None,
    "pv_utilization": None,
    "pv_actual_w": None,
    "sunny": None,
    "sunny_source": None,
    "outdoor_temp": None,
    "weather_condition": None,
    "cloud_coverage": None,
    "sun_azimuth": None,
    "sun_elevation": None,
    "updated_utc": None,
}

MANAGED_SENSOR_SPECS = {
    "pv_clear_sky": {
        "entity_id": "sensor.adv_scheduler_pv_clear_sky",
        "name": "Adv Scheduler PV Clear Sky Estimate",
        "unit": "W",
        "device_class": "power",
        "state_class": "measurement",
        "icon": "mdi:solar-power-variant",
        "feature": "solar_pv",
        "description": "Expected clear-sky solar generation based on sun angle and roof orientation.",
    },
    "pv_utilization": {
        "entity_id": "sensor.adv_scheduler_pv_utilization",
        "name": "Adv Scheduler PV Utilization",
        "unit": "%",
        "device_class": None,
        "state_class": "measurement",
        "icon": "mdi:weather-sunny",
        "feature": "solar_pv",
        "description": "Actual PV power as a percentage of clear-sky expectation (0–100%).",
    },
    "sunny": {
        "entity_id": "binary_sensor.adv_scheduler_sunny",
        "name": "Adv Scheduler Sunny",
        "unit": None,
        "device_class": "light",
        "state_class": None,
        "icon": "mdi:white-balance-sunny",
        "feature": "sunshine",
        "description": "Unified sunshine detector using your primary source (PV, Weather, or Lux) with automatic fallback.",
    },
}

DEFAULT_SHAPE_POINTS = [
    [35.0, 0.95],
    [75.0, 0.89],
    [105.0, 0.55],
    [250.0, 1.45],
    [278.0, 1.20],
    [314.0, 1.04],
    [350.0, 1.01],
]


def default_home_settings():
    return {
        "setup_completed": False,
        "enabled_features": {
            "cover_sun_tracking": True,
            "weather": False,
            "solar_pv": False,
            "solar_forecast": False,
            "global_pause": False,
        },
        "house": {
            "rotation_degrees": 0,
            "default_movement_threshold": 10,
            "default_evening_hold_elevation": 15,
            "default_manual_override_minutes": 60,
            "default_drive_time_seconds": 45,
            "default_manual_close_acts_as_ceiling": True,
            "use_custom_image": False,
            "custom_image_filename": "",
        },
        "weather": {
            "weather_entity": "",
            "outdoor_temp_entity": "",
            "lux_entity": "",
            "cloud_cover_threshold": 60,
            "sunny_conditions": ["sunny", "partlycloudy"],
        },
        "solar_pv": {
            "sensor_mode": "managed",  # "managed" | "existing"
            "inverter_power_entity": "",
            "existing_utilization_entity": "",
            "existing_sunny_entity": "",
            "peak_power_w": 3800,
            "elevation_exponent": 1.25,
            "min_elevation_deg": 6,
            "min_power_w": 300,
            "sunny_start_pct": 65,
            "sunny_stop_pct": 40,
            "shape_points": copy.deepcopy(DEFAULT_SHAPE_POINTS),
            "last_calibrated_utc": None,
        },
        "sunshine": {
            "primary_source": "pv",  # "pv" | "weather" | "lux"
            "fallback_to_weather": True,
            "create_unified_sunny_sensor": True,
            "lux_start_threshold": 20000,
            "lux_stop_threshold": 10000,
        },
        "solar_forecast": {
            "forecast_entity": "",
            "default_threshold": 20,
        },
        "global_pause": {
            "pause_entity": "",
            "pause_state": "on",
        },
        "managed_sensors": {
            "pv_clear_sky": True,
            "pv_utilization": True,
            "sunny": True,
        },
    }


def _deep_merge(base, override):
    result = copy.deepcopy(base)
    if not isinstance(override, dict):
        return result
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(result.get(k), dict):
            result[k] = _deep_merge(result[k], v)
        else:
            result[k] = copy.deepcopy(v)
    return result


def get_home_settings_path():
    schedules_dir = get_schedules_dir()
    parent_dir = os.path.dirname(schedules_dir) or "/data"
    state_dir = os.path.join(parent_dir, "state")
    try:
        os.makedirs(state_dir, exist_ok=True)
        return os.path.join(state_dir, "house_settings.json")
    except Exception:
        fallback = "/data/state"
        os.makedirs(fallback, exist_ok=True)
        return os.path.join(fallback, "house_settings.json")


def get_house_image_path(settings=None):
    if settings is None:
        settings = get_home_settings()
    fname = (settings.get("house") or {}).get("custom_image_filename") or ""
    if not fname or "/" in fname or "\\" in fname or ".." in fname:
        return None
    state_dir = os.path.dirname(get_home_settings_path())
    full = os.path.join(state_dir, fname)
    return full if os.path.isfile(full) else None


def save_house_image_bytes(raw_bytes, ext="png"):
    ext_clean = str(ext or "png").lower().lstrip(".")
    if ext_clean not in ("png", "jpg", "jpeg", "webp"):
        raise ValueError("Unsupported image format. Please use PNG, JPG, or WebP.")
    if not raw_bytes or len(raw_bytes) > 5 * 1024 * 1024:
        raise ValueError("Image must be non-empty and under 5 MB.")
    state_dir = os.path.dirname(get_home_settings_path())
    os.makedirs(state_dir, exist_ok=True)
    # Remove any old house_image.* files
    for old_ext in ("png", "jpg", "jpeg", "webp"):
        old_p = os.path.join(state_dir, f"house_image.{old_ext}")
        if os.path.exists(old_p):
            try:
                os.remove(old_p)
            except Exception:
                pass
    fname = f"house_image.{ext_clean}"
    target = os.path.join(state_dir, fname)
    with open(target, "wb") as f:
        f.write(raw_bytes)
    settings = get_home_settings()
    settings["house"]["use_custom_image"] = True
    settings["house"]["custom_image_filename"] = fname
    return save_home_settings(settings)


def delete_house_image():
    state_dir = os.path.dirname(get_home_settings_path())
    for old_ext in ("png", "jpg", "jpeg", "webp"):
        old_p = os.path.join(state_dir, f"house_image.{old_ext}")
        if os.path.exists(old_p):
            try:
                os.remove(old_p)
            except Exception:
                pass
    settings = get_home_settings()
    settings["house"]["use_custom_image"] = False
    settings["house"]["custom_image_filename"] = ""
    return save_home_settings(settings)


def load_home_settings():
    with HOME_SETTINGS_LOCK:
        path = get_home_settings_path()
        defaults = default_home_settings()
        if not os.path.exists(path):
            state.HOME_SETTINGS = defaults
            return copy.deepcopy(defaults)
        try:
            with open(path, "r", encoding="utf-8") as f:
                raw = json.load(f)
            merged = _deep_merge(defaults, raw if isinstance(raw, dict) else {})
            state.HOME_SETTINGS = merged
            return copy.deepcopy(merged)
        except Exception as e:
            log.warning(f"Could not load house_settings.json: {e}")
            state.HOME_SETTINGS = defaults
            return copy.deepcopy(defaults)


def get_home_settings():
    with HOME_SETTINGS_LOCK:
        if not getattr(state, "HOME_SETTINGS", None):
            return load_home_settings()
        return copy.deepcopy(state.HOME_SETTINGS)


def save_home_settings(new_settings):
    with HOME_SETTINGS_LOCK:
        merged = _deep_merge(default_home_settings(), new_settings if isinstance(new_settings, dict) else {})
        # Clamp sensible numeric ranges
        house = merged["house"]
        try:
            rot = float(house.get("rotation_degrees", 0))
            house["rotation_degrees"] = max(-180, min(180, round(rot, 1)))
        except (ValueError, TypeError):
            house["rotation_degrees"] = 0

        path = get_home_settings_path()
        atomic_write_json(path, merged, indent=2)
        state.HOME_SETTINGS = merged
        return copy.deepcopy(merged)


def interpolate_azimuth_shape(azimuth_deg, shape_points):
    """Piecewise-linear circular interpolation of azimuth -> shape multiplier."""
    pts = []
    for p in (shape_points or []):
        if isinstance(p, (list, tuple)) and len(p) >= 2:
            try:
                pts.append((float(p[0]) % 360.0, float(p[1])))
            except (ValueError, TypeError):
                continue
    if not pts:
        return 1.0
    pts.sort(key=lambda x: x[0])
    if len(pts) == 1:
        return pts[0][1]

    az = float(azimuth_deg) % 360.0
    # Find bracketing points on the circle
    for i in range(len(pts)):
        a0, m0 = pts[i]
        a1, m1 = pts[(i + 1) % len(pts)]
        if i == len(pts) - 1:
            # Wrap-around segment from last point to first point + 360
            span = (a1 + 360.0) - a0
            if az >= a0 or az <= a1:
                pos = (az - a0) if az >= a0 else (az + 360.0 - a0)
                t = (pos / span) if span > 0 else 0.0
                return m0 + t * (m1 - m0)
        else:
            if a0 <= az <= a1:
                span = a1 - a0
                t = ((az - a0) / span) if span > 0 else 0.0
                return m0 + t * (m1 - m0)
    return 1.0


def compute_pv_clear_sky(elevation_deg, azimuth_deg, solar_pv_cfg):
    """Return expected clear-sky PV power in Watts."""
    try:
        elev = float(elevation_deg)
        az = float(azimuth_deg)
    except (ValueError, TypeError):
        return 0.0

    min_elev = float(solar_pv_cfg.get("min_elevation_deg", 6) or 6)
    if elev < min_elev:
        return 0.0

    peak_w = float(solar_pv_cfg.get("peak_power_w", 3800) or 3800)
    exponent = float(solar_pv_cfg.get("elevation_exponent", 1.25) or 1.25)
    shape_points = solar_pv_cfg.get("shape_points") or DEFAULT_SHAPE_POINTS

    sin_e = max(0.0, math.sin(math.radians(elev)))
    shape = interpolate_azimuth_shape(az, shape_points)
    return round(max(0.0, peak_w * (sin_e ** exponent) * shape), 1)


def compute_pv_utilization(actual_w, expected_w, min_power_w=300.0):
    """Return PV utilization percentage (0..100) or None if below floor / invalid."""
    if actual_w is None or expected_w is None:
        return None
    if expected_w < float(min_power_w or 0):
        return 0.0
    pct = (float(actual_w) / float(expected_w)) * 100.0
    return round(max(0.0, min(100.0, pct)), 1)


def _should_manage_sensor(sensor_key, settings):
    """Return True only if the user enabled the feature, chose managed mode, and enabled this sensor."""
    feats = settings.get("enabled_features") or {}
    ms = settings.get("managed_sensors") or {}
    if not ms.get(sensor_key, False):
        return False

    pv_cfg = settings.get("solar_pv") or {}
    pv_managed = bool(feats.get("solar_pv")) and pv_cfg.get("sensor_mode", "managed") == "managed" and bool(pv_cfg.get("inverter_power_entity"))

    if sensor_key in ("pv_clear_sky", "pv_utilization"):
        return pv_managed

    if sensor_key == "sunny":
        sunshine_cfg = settings.get("sunshine") or {}
        if not sunshine_cfg.get("create_unified_sunny_sensor", True):
            return False
        has_pv = pv_managed or (bool(feats.get("solar_pv")) and bool(pv_cfg.get("existing_utilization_entity") or pv_cfg.get("existing_sunny_entity")))
        weather_cfg = settings.get("weather") or {}
        has_weather = bool(feats.get("weather")) and bool(weather_cfg.get("weather_entity") or weather_cfg.get("lux_entity"))
        return has_pv or has_weather

    return False


def _push_ha_state(entity_id, state_value, attributes):
    """Create or update a virtual sensor in Home Assistant via Supervisor REST API."""
    if not state.SUPERVISOR_TOKEN:
        return False
    try:
        payload = {"state": str(state_value), "attributes": attributes}
        resp = state.HA_SESSION.post(f"{state.HA_BASE_URL}/states/{entity_id}", json=payload, timeout=10)
        if resp.status_code in (200, 201):
            with state.ENTITY_CACHE_LOCK:
                state.ENTITY_STATE_CACHE[entity_id] = {
                    "entity_id": entity_id,
                    "state": str(state_value),
                    "attributes": attributes,
                    "last_changed": datetime.now(timezone.utc).isoformat(),
                    "last_updated": datetime.now(timezone.utc).isoformat(),
                }
            return True
        log.warning(f"Failed to push managed sensor {entity_id}: HTTP {resp.status_code}")
    except Exception as e:
        log.debug(f"Error pushing managed sensor {entity_id}: {e}")
    return False


def _delete_ha_state(entity_id):
    """Delete a virtual sensor from Home Assistant if it exists."""
    if not state.SUPERVISOR_TOKEN:
        return False
    try:
        resp = state.HA_SESSION.delete(f"{state.HA_BASE_URL}/states/{entity_id}", timeout=10)
        with state.ENTITY_CACHE_LOCK:
            state.ENTITY_STATE_CACHE.pop(entity_id, None)
        if resp.status_code in (200, 204, 404):
            return True
        log.warning(f"Failed to delete managed sensor {entity_id}: HTTP {resp.status_code}")
    except Exception as e:
        log.debug(f"Error deleting managed sensor {entity_id}: {e}")
    return False


def _evaluate_weather_sunny(weather_cfg):
    """Return (is_sunny_bool_or_None, condition_str, cloud_cov_float_or_None, outdoor_temp_float_or_None)."""
    w_eid = (weather_cfg.get("weather_entity") or "").strip()
    temp_eid = (weather_cfg.get("outdoor_temp_entity") or "").strip()

    condition = None
    cloud_cov = None
    outdoor_temp = None
    is_sunny = None

    if temp_eid:
        outdoor_temp = get_entity_float(temp_eid)

    if w_eid:
        w_obj = get_entity_state_obj(w_eid)
        if w_obj and str(w_obj.get("state", "")).lower() not in ("unavailable", "unknown", ""):
            condition = str(w_obj.get("state", "")).lower()
            attrs = w_obj.get("attributes") or {}
            if outdoor_temp is None and attrs.get("temperature") is not None:
                try:
                    outdoor_temp = float(attrs.get("temperature"))
                except (ValueError, TypeError):
                    pass
            if attrs.get("cloud_coverage") is not None:
                try:
                    cloud_cov = float(attrs.get("cloud_coverage"))
                except (ValueError, TypeError):
                    pass

            sunny_conds = [str(c).lower() for c in (weather_cfg.get("sunny_conditions") or ["sunny", "partlycloudy"])]
            cloud_thresh = float(weather_cfg.get("cloud_cover_threshold", 60) or 60)
            if cloud_cov is not None:
                is_sunny = (condition in sunny_conds) and (cloud_cov <= cloud_thresh)
            else:
                is_sunny = condition in sunny_conds

    return is_sunny, condition, cloud_cov, outdoor_temp


def reconcile_managed_sensors(settings=None, allow_delete=True):
    """Recompute PV / Weather / Unified Sunny values and sync managed sensors to HA."""
    if settings is None:
        settings = get_home_settings()

    with MANAGED_SENSORS_LOCK:
        sun_obj = get_entity_state_obj("sun.sun")
        sun_attrs = (sun_obj.get("attributes") if isinstance(sun_obj, dict) else None) or {}
        if not sun_attrs:
            with state.SUN_LOCK:
                sun_attrs = dict(state.SUN_ATTRS or {})
        elev = sun_attrs.get("elevation")
        az = sun_attrs.get("azimuth")
        try:
            elev = float(elev) if elev is not None else None
        except (ValueError, TypeError):
            elev = None
        try:
            az = float(az) if az is not None else None
        except (ValueError, TypeError):
            az = None

        feats = settings.get("enabled_features") or {}
        pv_cfg = settings.get("solar_pv") or {}
        weather_cfg = settings.get("weather") or {}
        sunshine_cfg = settings.get("sunshine") or {}

        # 1. Weather & Outdoor Temp
        weather_sunny, weather_cond, cloud_cov, outdoor_temp = (None, None, None, None)
        if feats.get("weather"):
            weather_sunny, weather_cond, cloud_cov, outdoor_temp = _evaluate_weather_sunny(weather_cfg)

        # 2. Solar PV
        expected_w = None
        actual_w = None
        pv_util = None
        pv_sunny = None
        pv_available = False

        if feats.get("solar_pv"):
            if pv_cfg.get("sensor_mode", "managed") == "managed":
                inv_eid = (pv_cfg.get("inverter_power_entity") or "").strip()
                if inv_eid and elev is not None and az is not None:
                    expected_w = compute_pv_clear_sky(elev, az, pv_cfg)
                    actual_w = get_entity_float(inv_eid)
                    if actual_w is not None:
                        pv_available = True
                        pv_util = compute_pv_utilization(actual_w, expected_w, pv_cfg.get("min_power_w", 300))
            else:
                # Existing user sensors
                ex_util = (pv_cfg.get("existing_utilization_entity") or "").strip()
                ex_sun = (pv_cfg.get("existing_sunny_entity") or "").strip()
                if ex_util:
                    pv_util = get_entity_float(ex_util)
                    if pv_util is not None:
                        pv_available = True
                if ex_sun:
                    ex_obj = get_entity_state_obj(ex_sun)
                    if ex_obj and str(ex_obj.get("state", "")).lower() in ("on", "off"):
                        pv_sunny = str(ex_obj.get("state", "")).lower() == "on"
                        pv_available = True

            if pv_sunny is None and pv_util is not None:
                min_elev = float(pv_cfg.get("min_elevation_deg", 6) or 6)
                start_pct = float(pv_cfg.get("sunny_start_pct", 65) or 65)
                stop_pct = float(pv_cfg.get("sunny_stop_pct", 40) or 40)
                if elev is not None and elev < min_elev:
                    _SUNNY_LATCH_STATE["pv"] = False
                elif _SUNNY_LATCH_STATE["pv"]:
                    if pv_util <= stop_pct:
                        _SUNNY_LATCH_STATE["pv"] = False
                else:
                    if pv_util >= start_pct:
                        _SUNNY_LATCH_STATE["pv"] = True
                pv_sunny = _SUNNY_LATCH_STATE["pv"]

        # 3. Lux sensor
        lux_val = None
        lux_sunny = None
        lux_eid = (weather_cfg.get("lux_entity") or "").strip()
        if feats.get("weather") and lux_eid:
            lux_val = get_entity_float(lux_eid)
            if lux_val is not None:
                l_start = float(sunshine_cfg.get("lux_start_threshold", 20000) or 20000)
                l_stop = float(sunshine_cfg.get("lux_stop_threshold", 10000) or 10000)
                if _SUNNY_LATCH_STATE["lux"]:
                    if lux_val <= l_stop:
                        _SUNNY_LATCH_STATE["lux"] = False
                else:
                    if lux_val >= l_start:
                        _SUNNY_LATCH_STATE["lux"] = True
                lux_sunny = _SUNNY_LATCH_STATE["lux"]

        # 4. Unified Sunshine (Primary + Fallback — no averaging/fighting)
        primary = sunshine_cfg.get("primary_source", "pv")
        fallback_weather = bool(sunshine_cfg.get("fallback_to_weather", True))
        unified_sunny = None
        sunny_source = None

        if primary == "pv" and feats.get("solar_pv"):
            if pv_available and pv_sunny is not None:
                unified_sunny = pv_sunny
                sunny_source = "pv"
            elif fallback_weather and feats.get("weather") and weather_sunny is not None:
                unified_sunny = weather_sunny
                sunny_source = "weather_fallback"
        elif primary == "lux" and lux_sunny is not None:
            unified_sunny = lux_sunny
            sunny_source = "lux"
        elif primary == "weather" and feats.get("weather") and weather_sunny is not None:
            unified_sunny = weather_sunny
            sunny_source = "weather"
        else:
            # Pick whichever enabled source is available
            if pv_available and pv_sunny is not None:
                unified_sunny = pv_sunny
                sunny_source = "pv"
            elif lux_sunny is not None:
                unified_sunny = lux_sunny
                sunny_source = "lux"
            elif weather_sunny is not None:
                unified_sunny = weather_sunny
                sunny_source = "weather"

        # Update live snapshot
        LIVE_SENSOR_SNAPSHOT.update({
            "pv_clear_sky": expected_w,
            "pv_utilization": pv_util,
            "pv_actual_w": actual_w,
            "sunny": unified_sunny,
            "sunny_source": sunny_source,
            "outdoor_temp": outdoor_temp,
            "weather_condition": weather_cond,
            "cloud_coverage": cloud_cov,
            "sun_azimuth": round(az, 1) if az is not None else None,
            "sun_elevation": round(elev, 1) if elev is not None else None,
            "updated_utc": datetime.now(timezone.utc).isoformat(),
        })

        # 5. Sync Managed HA Sensors (create/update enabled ones, delete disabled ones)
        if _should_manage_sensor("pv_clear_sky", settings):
            spec = MANAGED_SENSOR_SPECS["pv_clear_sky"]
            val = expected_w if expected_w is not None else 0.0
            _push_ha_state(spec["entity_id"], val, {
                "friendly_name": spec["name"],
                "unit_of_measurement": spec["unit"],
                "device_class": spec["device_class"],
                "state_class": spec["state_class"],
                "icon": spec["icon"],
                "managed_by": "adv_scheduler",
                "sun_azimuth": LIVE_SENSOR_SNAPSHOT["sun_azimuth"],
                "sun_elevation": LIVE_SENSOR_SNAPSHOT["sun_elevation"],
                "peak_power_w": pv_cfg.get("peak_power_w"),
            })
        elif allow_delete:
            if get_entity_state_obj(MANAGED_SENSOR_SPECS["pv_clear_sky"]["entity_id"]):
                _delete_ha_state(MANAGED_SENSOR_SPECS["pv_clear_sky"]["entity_id"])

        if _should_manage_sensor("pv_utilization", settings):
            spec = MANAGED_SENSOR_SPECS["pv_utilization"]
            val = pv_util if pv_util is not None else 0.0
            _push_ha_state(spec["entity_id"], val, {
                "friendly_name": spec["name"],
                "unit_of_measurement": spec["unit"],
                "state_class": spec["state_class"],
                "icon": spec["icon"],
                "managed_by": "adv_scheduler",
                "actual_power_w": actual_w,
                "clear_sky_power_w": expected_w,
                "inverter_entity": pv_cfg.get("inverter_power_entity"),
            })
        elif allow_delete:
            if get_entity_state_obj(MANAGED_SENSOR_SPECS["pv_utilization"]["entity_id"]):
                _delete_ha_state(MANAGED_SENSOR_SPECS["pv_utilization"]["entity_id"])

        if _should_manage_sensor("sunny", settings):
            spec = MANAGED_SENSOR_SPECS["sunny"]
            val = "on" if unified_sunny else "off"
            _push_ha_state(spec["entity_id"], val, {
                "friendly_name": spec["name"],
                "device_class": spec["device_class"],
                "icon": spec["icon"],
                "managed_by": "adv_scheduler",
                "source": sunny_source or "none",
                "pv_utilization": pv_util,
                "weather_condition": weather_cond,
                "cloud_coverage": cloud_cov,
                "outdoor_temperature": outdoor_temp,
                "lux": lux_val,
            })
        elif allow_delete:
            if get_entity_state_obj(MANAGED_SENSOR_SPECS["sunny"]["entity_id"]):
                _delete_ha_state(MANAGED_SENSOR_SPECS["sunny"]["entity_id"])


def find_schedules_using_entity(entity_id):
    """Return list of {id, name} for all schedules referencing entity_id anywhere in their JSON."""
    if not entity_id:
        return []
    matches = []
    with state.CACHE_LOCK:
        items = list(state.SCHEDULES_CACHE.items())
    for sid, sched in items:
        try:
            blob = json.dumps(sched)
            if entity_id in blob:
                matches.append({"id": sid, "name": sched.get("name", sid)})
        except Exception:
            continue
    matches.sort(key=lambda x: x["name"].lower())
    return matches


def get_managed_sensors_status(settings=None):
    """Return structured status + usage info for all managed sensors."""
    if settings is None:
        settings = get_home_settings()
    out = []
    for key, spec in MANAGED_SENSOR_SPECS.items():
        eid = spec["entity_id"]
        should_manage = _should_manage_sensor(key, settings)
        ha_obj = get_entity_state_obj(eid)
        used_by = find_schedules_using_entity(eid)
        out.append({
            "key": key,
            "entity_id": eid,
            "name": spec["name"],
            "description": spec["description"],
            "feature": spec["feature"],
            "unit": spec["unit"],
            "enabled": bool((settings.get("managed_sensors") or {}).get(key, False)),
            "active": should_manage,
            "exists_in_ha": ha_obj is not None,
            "current_state": ha_obj.get("state") if isinstance(ha_obj, dict) else None,
            "attributes": (ha_obj.get("attributes") if isinstance(ha_obj, dict) else {}) or {},
            "used_by": used_by,
        })
    return out


def calibrate_pv_from_ha_history(inverter_entity, days=7, min_elevation_deg=6.0, elevation_exponent=1.25):
    """Auto-calibrate clear-sky PV peak_power_w and azimuth shape_points from HA recorder history."""
    if not inverter_entity:
        return {"ok": False, "message": "No inverter power entity specified."}
    if not state.SUPERVISOR_TOKEN:
        return {"ok": False, "message": "Supervisor API unavailable."}

    days = max(1, min(30, int(days or 7)))
    end_dt = datetime.now(timezone.utc)
    start_dt = end_dt - timedelta(days=days)
    start_iso = start_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    end_iso = end_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    try:
        url = (
            f"{state.HA_BASE_URL}/history/period/{start_iso}"
            f"?end_time={end_iso}&filter_entity_id={inverter_entity},sun.sun"
        )
        resp = state.HA_SESSION.get(url, timeout=30)
        resp.raise_for_status()
        series_list = resp.json()
    except Exception as e:
        return {"ok": False, "message": f"Failed to fetch HA history: {e}"}

    inv_points = []
    sun_points = []

    for series in (series_list or []):
        if not series or not isinstance(series, list):
            continue
        first_eid = series[0].get("entity_id", "")
        for item in series:
            ts_str = item.get("last_updated") or item.get("last_changed")
            if not ts_str:
                continue
            try:
                ts = datetime.fromisoformat(ts_str.replace("Z", "+00:00")).timestamp()
            except Exception:
                continue
            if first_eid == inverter_entity:
                try:
                    val = float(item.get("state"))
                    if val >= 0:
                        inv_points.append((ts, val))
                except (ValueError, TypeError):
                    continue
            elif first_eid == "sun.sun":
                attrs = item.get("attributes") or {}
                if attrs.get("elevation") is not None and attrs.get("azimuth") is not None:
                    try:
                        sun_points.append((ts, float(attrs["elevation"]), float(attrs["azimuth"])))
                    except (ValueError, TypeError):
                        continue

    if len(inv_points) < 20 or len(sun_points) < 20:
        return {
            "ok": False,
            "message": f"Not enough recorder history ({len(inv_points)} inverter samples, {len(sun_points)} sun samples). Try increasing days or verify entity.",
        }

    inv_points.sort(key=lambda x: x[0])
    sun_points.sort(key=lambda x: x[0])

    # Pair each inverter sample with nearest sun.sun sample within 15 minutes
    paired = []
    s_idx = 0
    for ts, power_w in inv_points:
        while s_idx + 1 < len(sun_points) and abs(sun_points[s_idx + 1][0] - ts) <= abs(sun_points[s_idx][0] - ts):
            s_idx += 1
        s_ts, elev, az = sun_points[s_idx]
        if abs(s_ts - ts) <= 900 and elev >= min_elevation_deg and power_w > 50:
            sin_term = max(0.05, math.sin(math.radians(elev)) ** float(elevation_exponent))
            norm_power = power_w / sin_term
            paired.append((az, elev, power_w, norm_power))

    if len(paired) < 20:
        return {"ok": False, "message": "Not enough daytime inverter samples above minimum sun elevation."}

    # Bin into 30-degree azimuth buckets and take 95th percentile normalized power
    buckets = {}
    for az, elev, power_w, norm_power in paired:
        b = int((az % 360) // 30) * 30 + 15
        buckets.setdefault(b, []).append((az, power_w, norm_power))

    raw_shape = []
    for b_center, rows in sorted(buckets.items()):
        if len(rows) < 5:
            continue
        norms = sorted(r[2] for r in rows)
        p95 = norms[min(len(norms) - 1, int(len(norms) * 0.95))]
        raw_shape.append((b_center, p95))

    if not raw_shape:
        return {"ok": False, "message": "Could not form clear-sky azimuth curve from history."}

    # Reference peak_power_w = median of top 50% normalized clear-sky buckets (keeps shape multipliers ~0.6–1.4)
    p95_vals = sorted(v for _, v in raw_shape)
    ref_peak = p95_vals[len(p95_vals) // 2]
    if ref_peak < 100:
        ref_peak = max(p95_vals)
    peak_power_w = int(round(ref_peak / 50.0) * 50)
    peak_power_w = max(200, peak_power_w)

    shape_points = [
        [float(az_c), round(max(0.2, min(2.0, val / float(peak_power_w))), 2)]
        for az_c, val in raw_shape
    ]

    max_observed_w = round(max(r[2] for r in paired), 0)
    return {
        "ok": True,
        "peak_power_w": peak_power_w,
        "elevation_exponent": float(elevation_exponent),
        "shape_points": shape_points,
        "samples_used": len(paired),
        "buckets_calibrated": len(shape_points),
        "max_observed_w": max_observed_w,
        "days_analyzed": days,
        "calibrated_utc": datetime.now(timezone.utc).isoformat(),
    }


def run_managed_sensors_loop():
    """Background thread that updates managed HA sensors every 30s."""
    # Wait briefly for entity cache to seed on startup
    for _ in range(15):
        if state.ENTITY_CACHE_READY:
            break
        time.sleep(1)
    while True:
        try:
            reconcile_managed_sensors(allow_delete=False)
        except Exception as e:
            log.debug(f"Managed sensors loop error: {e}")
        time.sleep(30)
