# 🕒 Advance Scheduler Add-on for Home Assistant (v2.0)

[![Home Assistant Add-on](https://img.shields.io/badge/Home%20Assistant-Add--on-blue.svg)](https://www.home-assistant.io/)
[![Version 2.0.0](https://img.shields.io/badge/Version-2.0.0-brightgreen.svg)](config.yaml)
[![PatternFly v5](https://img.shields.io/badge/UI-PatternFly%20v5-blueviolet)](https://www.patternfly.org/)
[![React](https://img.shields.io/badge/Frontend-React%2018%20%7C%20TypeScript%20%7C%20Vite-61dafb.svg)](https://reactjs.org/)
[![Python](https://img.shields.io/badge/Backend-Python%20%7C%20Flask%20%7C%20Waitress-3776ab.svg)](https://www.python.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

A visual, event-driven automation and adaptive control engine for Home Assistant. Designed to replace complex YAML automations with a clean **PatternFly v5** interface, a **modular Python backend**, and live **Execution Traces**.

---

## 🚀 Three Schedule Modes

Choose the right automation strategy directly on Tab 1 of any schedule:

* **🕒 Standard**: Time windows, sun events (`sunrise`/`sunset` + offsets), solar elevation angles, device state/numeric edge triggers, custom HA WebSocket events, and periodic intervals.
* **🔀 Multi-Branch**: Ordered `If / Else-If / Otherwise` branches with independent entity lists, times, workday/calendar filters, and end actions (e.g., School Days vs. Weekends/Holidays).
* **🎚️ Adaptive**: Continuous closed-loop control with a **6-layer priority cascade**, hysteresis, stability debounce, and four pluggable profiles:
  * **☀️ Solar Cover Tracking**: Proportional sun-angle shading or fixed position, with **Min/Max Sun Elevation** (horizon & roof eaves cutoff), **Min Shading Position** (daylight floor), and safe edge recalibration.
  * **🌡️ Adaptive Climate**: Comfort / Eco / Away setpoints with outdoor temperature cutoffs.
  * **📈 Proportional Sensor Scaling**: Linearly map any numeric sensor to a light, fan, cover, climate, or number entity.
  * **🔁 Binary Hysteresis Latch**: Dual-threshold start/stop control with debounce timers.

---

## ✨ Key Features (v2.0)

### ☀️ Predictive Solar & Heat Control
* **Forecast Pre-Emptive Boost**: Pair any solar/weather forecast sensor (e.g., Solcast PV Forecast Today) to automatically shift indoor temperature start thresholds earlier on high-sun days before thermal mass builds up.
* **Primary + Fallback Sensor Resilience**: Every hysteresis rule supports an optional `fallback_entity_id` so an unavailable sensor seamlessly fails over to a backup sensor.
* **Eaves Cutoff & Daylight Floor**: Configure `max_sun_elevation` so blinds stay open while roof eaves naturally shade high-sill windows, and `min_shading_position` to prevent rooms from going pitch-black.

### 🛡️ Safety Interlocks, Wind-Aware Ventilation & Manual Overrides
* **Wind-Aware Window Guards**: Per-entity window/door guards can hold a **ventilation floor** (e.g., `30%`) when a window is open in light wind, and automatically **retract to `100%` open** if wind gusts exceed `max_wind_speed` (with primary + fallback wind sensors).
* **Smart Manual Override**: Automatically detects physical/manual moves during the schedule's active window and pauses automation for a configurable timeout (or daily reset time), while ignoring integration reloads and out-of-window schedules.
* **Force Pause & Resident Sleep Mode**: Pause any adaptive schedule via a toggle/entity or hold/pause bedroom covers while a resident sleep sensor is active.

### ⚡ Reactive Engine & Notifications
* **Sub-Second Clock-Boundary Sync**: Executes time triggers on the exact `:00` second mark using a non-blocking thread pool.
* **Live In-Memory Entity Cache**: Seeded on startup and kept live via Home Assistant's WebSocket event bus for instant UI loads and zero polling overhead.
* **Multi-Action Sequences, AI Vision & Push Notifications**: Chain service calls with delays/wait templates, run AI camera image analysis, and send rich Android/iOS notifications with auto-clear and repeat options.
* **Workday & Live Calendar Rules**: Filter schedules with `binary_sensor.workday` and any `calendar.*` entity.

### 🏷️ Clean UX, Diagnostics & Operations
* **1-Click Category Filter Pills** and drag-and-drop card ordering.
* **Execution Traces**: Step-by-step trace viewer for every Standard, Multi-Branch, and Adaptive evaluation.
* **Built-In Diagnostics**: Live **HA Event Viewer**, **System Log Viewer**, **Reload Schedules from Disk**, and **Restart App** controls in the toolbar menu.
* **Hardened Security & Atomic Storage**: Ingress/internal-network request guard, strict schedule ID validation, per-schedule JSON files in `/share/adv-scheduler/schedules/`, and atomic `fsync` + `os.replace` writes.

---

## 📦 Installation

### Via Add-on Repository (Recommended)
1. In Home Assistant, go to **Settings → Add-ons → Add-on Store → `⋮` → Repositories**.
2. Add `https://github.com/ddahya/ha-addons`.
3. Refresh, select **Advance Scheduler Addon**, and click **Install**.
4. Start the add-on and enable **Show in sidebar**.

### Local Installation
1. Copy the `advhomeassistantscheduler` folder into your Home Assistant `/addons/` directory.
2. Navigate to **Settings → Add-ons → Add-on Store → `⋮` → Check for updates**.
3. Select **Advance Scheduler Addon**, click **Install**, and start it.

---

## ⚙️ Configuration

In the Add-on **Configuration** tab, specify the directory for per-schedule JSON files:

```yaml
schedule_file_path: /share/adv-scheduler/schedules
```

---

## 🔌 Home Assistant Automation Integration

Control schedule categories or reload schedules from Home Assistant automations, scripts, or buttons using `rest_command`:

```yaml
rest_command:
  scheduler_toggle_tag:
    url: "http://local-advhomeassistantscheduler:5000/api/categories/toggle"
    method: POST
    headers:
      Content-Type: "application/json"
    payload: '{"category": "{{ tag }}", "enabled": {{ enabled }}}'

  scheduler_reload:
    url: "http://local-advhomeassistantscheduler:5000/api/schedules/reload"
    method: POST
```

Example — Vacation Mode automation:

```yaml
automation:
  - alias: "Vacation Mode - Disable Heating Schedules"
    trigger:
      - platform: state
        entity_id: input_boolean.vacation_mode
        to: "on"
    action:
      - service: rest_command.scheduler_toggle_tag
        data:
          tag: "Heating"
          enabled: false
```

---

## 🛠️ Architecture & Tech Stack

```
┌───────────────────────────────────────────────────────────┐
│              React 18 + PatternFly v5 Frontend            │
│   ScheduleModal • Adaptive Panels • Traces • EventViewer  │
└────────────────────────────┬──────────────────────────────┘
                             │ REST API (Ingress / Internal)
┌────────────────────────────▼──────────────────────────────┐
│            Modular Python / Flask / Waitress Backend      │
│  main.py • routes.py • state.py • storage.py • ws_bus.py  │
│  ha_client.py • evaluators.py • time_engine.py            │
│  dynamic_engine.py • actions.py • notifications.py        │
└──────────────┬────────────────────────────▲───────────────┘
   REST API    │                            │ WebSocket Bus
               ▼                            │ (state_changed)
┌───────────────────────────────────────────────────────────┐
│                    Home Assistant Core                    │
│     Entities • Services • Sun • Workday • Calendars       │
└───────────────────────────────────────────────────────────┘
```

* **Frontend**: React 18, TypeScript (Strict Mode), Vite 5, PatternFly v5, `@dnd-kit`, Node 22 build stage.
* **Backend**: Python 3.11+, Flask, Waitress WSGI (12 threads), `websocket-client`, `requests`, `unittest` suite (`backend/tests/test_engine.py`).
