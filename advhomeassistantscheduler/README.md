# 🕒 Advance Scheduler Add-on for Home Assistant

[![Home Assistant Add-on](https://img.shields.io/badge/Home%20Assistant-Add--on-blue.svg)](https://www.home-assistant.io/)
[![PatternFly v5](https://img.shields.io/badge/UI-PatternFly%20v5-blueviolet)](https://www.patternfly.org/)
[![React](https://img.shields.io/badge/Frontend-React%20%7C%20TypeScript%20%7C%20Vite-61dafb.svg)](https://reactjs.org/)
[![Python](https://img.shields.io/badge/Backend-Python%20%7C%20Flask%20%7C%20Waitress-3776ab.svg)](https://www.python.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

A powerful, visual, and reactive automation engine and scheduler add-on for Home Assistant. Designed to replace complex, fragmented YAML automations with a sleek, native **PatternFly v5** interface and a high-performance **Python event-driven backend**.

---

## 🚀 Key Features

### ⚡ Mixed Reactive & Time Triggers
Run time-based schedules, sun events, reactive device state changes, and custom Home Assistant WebSocket events concurrently on a single schedule:
* **Specific Time Windows**: Multiple start and end time windows per schedule.
* **Sun Events**: Trigger at `Sunrise` or `Sunset` with custom hour/minute offsets.
* **Solar Elevation Angle**: Trigger at exact sun angles (e.g. `-6°` Civil Twilight).
* **Multi-Device State & Numeric Triggers**: Trigger on binary sensors, motion PIRs, or numeric thresholds (e.g. `temperature < 20`, `power > 1500W`) with `AND` / `OR` logic.
* **Custom Home Assistant Events**: Listen directly to any HA event bus event (e.g. `zha_event`, `deconz_event`, `tag_scanned`) with JSON data filters.

### ⏱️ Sub-Second Clock-Boundary Synchronization
* **Exact `:00` Execution**: Uses sub-second clock-boundary alignment to execute schedules precisely on the zero-second mark (`HH:MM:00.000`).
* **Non-Blocking Multithreading**: Triggers execute in dedicated background threads, ensuring long service calls or sequence pauses never block or delay other schedules.
* **0% CPU Overhead**: Wakes up exactly once per minute without wasteful polling.

### 🛡️ Smart Edge-Triggering & Sensor Debounce
* **Edge-Trigger Detection**: Numeric and state triggers only fire on **boundary crossings** (when transitioning from `False` > `True`). 
* **Zero Polling Spam**: Prevents temperature sensors and power monitors from re-firing schedules every 30 seconds while remaining below/above a threshold.

### 🔄 Multi-Window Sub-Schedules with Nested Device Triggers
* Add multiple `Start Time` > `End Time` windows to a single schedule (e.g. Morning: `06:30–08:30` and Evening: `17:00–22:30`).
* Attach **nested device triggers directly to specific time windows** so sensors only trigger actions during their designated hours.

### ⌛ Resettable Auto-Off Timers (`mode: restart`)
* Set an **Auto-Off Delay** in seconds for reactive schedules.
* Automatically turns devices off after inactivity and **resets the countdown timer** if new motion is detected while active.

### 🔗 Multi-Action Sequences & Delay Steps
* Chain multiple service calls in sequence with adjustable delay intervals (e.g., `Turn on heater` > `pause 2s` > `set swing mode 5`).
* Custom entity targeting per sequence step.

### 📅 Smart HA Calendar & Workday Rules
* **Multi-Select Workday Rules**: Allow on normal workdays, weekends, and/or public holidays using Home Assistant's `binary_sensor.workday`.
* **Live HA Calendar Integration**: Automatically pulls all `calendar.*` entities from your HA instance into a searchable dropdown with 1-click unselection (`✕`).

### 🏷️ Dynamic Custom Tagging & Vacation Mode Overrides
* Assign custom tags/categories to schedules (`Covers`, `Heating`, `Outdoor Lights`, `Office`).
* **Tag Overrides via Menu**: Built-in flyout sub-menus in the toolbar to disable or enable all schedules with a specific tag (e.g., *"Vacation Mode: Disable All 'Heating'"*).
* **HA REST Command Support**: Control entire groups of schedules from HA scripts, physical Zigbee buttons, or NFC tags.

### 📁 Fault-Tolerant Directory Storage
* Saves each schedule in its own isolated file: `/share/adv-scheduler/schedules/{id}.json`.
* If one file is ever corrupted, all other schedules continue running unaffected.
* Automatically migrates legacy monolithic `schedules.json` files on first boot.

### 🔄 Boot & Restart State Catch-Up
* Automatically evaluates whether the current time falls inside an active schedule window on startup or reboot and immediately synchronizes device states.

### 🔍 Built-In Diagnostic Tools
* **HA Event Viewer**: Live streaming terminal for inspecting Home Assistant WebSocket events.
* **System Log Viewer**: Add-on runtime logs with clean log filtering.

---

## 📦 Installation

1. Copy the `advhomeassistantscheduler` folder into your Home Assistant `/addons/` directory.
2. In Home Assistant, navigate to **Settings** > **Add-ons** > **Add-on Store**.
3. Click **`⋮` (Top-Right Menu)** > **Check for updates**.
4. Select **Advance Scheduler Addon** and click **Install**.
5. Start the add-on and toggle **Show in sidebar**.

---

## ⚙️ Configuration

In the Add-on **Configuration** tab, specify the storage directory:

```yaml
schedule_file_path: /share/adv-scheduler/schedules/
```
## 🔌 Home Assistant Automation Integration

You can control schedule categories and tags directly from Home Assistant automations, dashboards, and scripts using REST commands.

```
1. Add REST Command to configuration.yaml
code Yaml

rest_command:
  scheduler_toggle_tag:
    url: "http://localhost:5000/api/categories/toggle"
    method: POST
    headers:
      Content-Type: "application/json"
    payload: '{"category": "{{ tag }}", "enabled": {{ enabled }}}'

2. Example: Vacation Mode Automation
code Yaml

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

3. Example: Bedtime NFC Tag / Wireless Button
code Yaml

automation:
  - alias: "Bedtime Button - Enable Night Schedules"
    trigger:
      - platform: event
        event_type: zha_event
        event_data:
          command: "toggle"
    action:
      - service: rest_command.scheduler_toggle_tag
        data:
          tag: "Night"
          enabled: true
```          
## 🛠️ Architecture & Tech Stack

```
┌────────────────────────────────────────────────────────┐
│             React + PatternFly v5 Frontend             │
│   (ScheduleModal, Multi-Window Builder, EventViewer)   │
└───────────────────────────┬────────────────────────────┘
                            │ REST API (JSON)
┌───────────────────────────▼────────────────────────────┐
│              Python / Flask / Waitress Backend         │
│  - Directory Storage (/share/adv-scheduler/schedules/) │
│  - Clock-Boundary Scheduler (:00.000 Precision)        │
│  - Threaded Action Executor & Auto-Off Timers          │
└──────────────┬───────────────────────────▲─────────────┘
  REST API     │                           │ WebSocket API
  (Flat JSON)  │                           │ (state_changed)
┌──────────────▼───────────────────────────┴─────────────┐
│                 Home Assistant Core                    │
│   (Entities, Services, Sun, Workday, Calendars)        │
└────────────────────────────────────────────────────────┘
Frontend: React 18, TypeScript (Strict Mode), Vite, PatternFly v5, @dnd-kit (Drag & Drop).
Backend: Python 3.11+, Flask, Waitress WSGI, websocket-client, requests.

```