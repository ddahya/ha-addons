// scheduler_unified/frontend/src/types.ts
import React from 'react';
import {
    LightbulbIcon, ToggleOnIcon, FanIcon, PlayIcon,
    TemperatureHighIcon, LockIcon, DotCircleIcon, SatelliteDishIcon,
    CogsIcon, BellIcon
} from '@patternfly/react-icons';
import { IconProps } from '@patternfly/react-core';

export const CoverIcon: React.ComponentType<IconProps> = (props) =>
    React.createElement('svg', {
        viewBox: '0 0 24 24',
        width: '1em',
        height: '1em',
        fill: 'currentColor',
        ...props
    }, React.createElement('path', {
        d: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 2v3H5V5h14zm-14 5h14v2H5v-2zm0 4h14v2H5v-2zm0 4h14v2H5v-2z'
    }));

export interface Entity {
  entity_id: string;
  state: string;
  attributes: { friendly_name?: string; preset_modes?: string[]; swing_modes?: string[]; [key: string]: any; };
  last_changed: string;
  last_updated: string;
  context: { id: string; parent_id: string | null; user_id: string | null; };
}

export interface HaServiceOption {
    value: string;
    label: string;
    description?: string;
}

export interface HaServicesCatalog {
    domains: Record<string, HaServiceOption[]>;
    notify_services: HaServiceOption[];
}

export interface TraceStepItem {
    timestamp: string;
    elapsed_ms: number;
    step: string;
    status: 'pass' | 'fail' | 'info' | 'warn' | 'error';
    detail: string;
    data?: Record<string, any>;
}

export interface TraceRunItem {
    id: string;
    schedule_id: string;
    schedule_name: string;
    timestamp: string;
    duration_ms: number;
    trigger_type: string;
    trigger_description: string;
    which: 'start' | 'end';
    status: 'success' | 'skipped' | 'deferred' | 'error' | 'running';
    summary: string;
    steps: TraceStepItem[];
    variables?: Record<string, any>;
}

export type AiProviderType = 'ai_task' | 'llmvision' | 'google_genai' | 'custom';

export interface AiVisionConfig {
    enabled: boolean;
    provider_type: AiProviderType;
    image_entity?: string;
    prompt: string;
    pre_delay_sec?: number;
    wait_for_fresh_image_sec?: number;
    suppress_if_contains?: string;
    ai_task_entity?: string;
    task_name?: string;
    llmvision_service?: string;
    provider?: string;
    model?: string;
    max_tokens?: number;
    target_width?: number;
    generate_title?: boolean;
    remember?: boolean;
    expose_images?: boolean;
    image_filename?: string;
    custom_service?: string;
    custom_payload?: string;
    extra_payload_json?: string;
}

export interface NotificationConfig {
    enabled: boolean;
    service: string;
    services?: string[];
    title: string;
    message: string;
    image_entity?: string;
    click_url?: string;
    tag?: string;
    color?: string;
    icon?: string;
    persistent?: boolean;
    interruption_level?: '' | 'passive' | 'active' | 'time-sensitive' | 'critical';
    auto_clear_on_exit?: boolean;
    repeat_enabled?: boolean;
    repeat_interval_seconds?: number | string;
    custom_data_json?: string;
}

export type DynamicProfileType = 'solar_cover' | 'climate_adaptive' | 'proportional' | 'binary_hysteresis';

export interface HysteresisRuleItem {
    id: string;
    entity_id: string;
    fallback_entity_id?: string;
    direction: 'above' | 'below';
    start_threshold: number | string;
    stop_threshold: number | string;
}

export interface DynamicControlConfig {
    profile: DynamicProfileType;
    poll_interval_seconds?: number | string;
    active_only_daylight?: boolean;
    active_start_time?: string;
    active_end_time?: string;

    // Layer 1: Force Pause
    pause_entity?: string;
    pause_state?: string;

    // Layer 3: Manual Override Protection
    manual_override_enabled?: boolean;
    drive_time_seconds?: number | string;
    manual_override_minutes?: number | string;
    manual_override_reset_time?: string;
    manual_close_acts_as_ceiling?: boolean;

    // Layer 4: Alarm, Resident Sleep & Presence
    enable_alarm_control?: boolean;
    alarm_entity?: string;
    alarm_required_state?: string;
    resident_sensor?: string;
    resident_sleep_state?: string;
    resident_sleep_position?: number | string;
    presence_entities?: string[];

    // Layer 5: Universal Hysteresis + Stability Debounce + Forecast Pre-Emptive Boost
    hysteresis_rules?: HysteresisRuleItem[];
    start_wait_seconds?: number | string;
    stop_wait_seconds?: number | string;
    movement_threshold?: number | string;
    forecast_boost_enabled?: boolean;
    forecast_entity_id?: string;
    forecast_threshold?: number | string;
    forecast_target_entity_id?: string;
    forecast_threshold_offset?: number | string;

    // Profile 1: Solar Cover Tracking / Shading
    window_azimuth?: number | string;
    fov_left?: number | string;
    fov_right?: number | string;
    min_sun_elevation?: number | string;
    max_sun_elevation?: number | string;
    window_size?: 'small' | 'medium' | 'large';
    shading_mode?: 'proportional' | 'fixed';
    fixed_shading_position?: number | string;
    min_shading_position?: number | string;
    open_position?: number | string;
    evening_hold_elevation?: number | string;
    calibration_interval_min?: number | string;
    calibration_timeout_sec?: number | string;
    virtual_position_helper?: string;

    // Profile 2: Adaptive Climate (AHC V5 Style)
    comfort_temp?: number | string;
    eco_temp?: number | string;
    away_offset?: number | string;
    hvac_mode?: string;
    outside_temp_sensor?: string;
    outside_temp_threshold?: number | string;
    turn_off_outside_threshold?: boolean;

    // Profile 3: Proportional Sensor Scaling
    source_entity?: string;
    input_min?: number | string;
    input_max?: number | string;
    output_min?: number | string;
    output_max?: number | string;
    invert_output?: boolean;
    idle_output_value?: number | string;
}

export interface DynamicRuntimeStatus {
    status: 'idle' | 'tracking' | 'paused' | 'manual_override' | 'guard_blocked' | 'resident_asleep';
    target_display?: string;
    detail?: string;
    override_expires_utc?: string | null;
    override_count?: number;
}

export interface DeviceTriggerItem {
    id: string;
    entity_id: string;
    operator: '==' | '!=' | '<' | '>';
    to_state: string;
    from_state?: string;
    entities?: string[];
    duration_seconds?: number;
}

export interface ActionItem {
    id: string;
    domain: string;
    service: string;
    entities: string[];
    delay?: number;
    wait_template?: string;
    wait_timeout?: number;
    continue_on_timeout?: boolean;
    return_response?: boolean;
    response_variable?: string;
    position?: number | string;
    temperature?: number | string;
    preset_mode?: string;
    swing_mode?: string;
    actions?: string;
}

export interface TimeRangeItem {
    id: string;
    start_time: string;
    enable_end_time?: boolean;
    end_time?: string;
    sun_event?: 'sunrise' | 'sunset' | '';
    sun_offset?: string;
    solar_elevation?: number | string;
    end_time_trigger?: 'fixed' | 'sun' | '';
    end_sun_event?: 'sunrise' | 'sunset' | '';
    end_sun_offset?: string;
    end_solar_elevation?: number | string;
    device_triggers?: DeviceTriggerItem[];
    device_trigger_logic?: 'or' | 'and';
}

export interface EntityGuardItem {
    id: string;
    target_entity: string;
    guard_sensor: string;
    operator: '==' | '!=' | '<' | '>';
    allowed_state: string;
    scope: 'start' | 'end' | 'both';
    ventilation_position?: number | string;
    wind_sensor?: string;
    wind_fallback_sensor?: string;
    max_wind_speed?: number | string;
    high_wind_position?: number | string;
}

export interface CalendarRuleItem {
    id: string;
    entity_id: string;
    target_state: 'on' | 'off';
}

export interface ConditionRuleItem {
    id: string;
    condition_type?: 'entity' | 'time_window';
    entity_id?: string;
    operator?: '==' | '!=' | '<' | '>';
    to_state?: string;
    duration_seconds?: number;
    start_time?: string;
    end_time?: string;
}

export interface ChooseOptionItem {
    id: string;
    name: string;
    start_time: string;
    sun_event?: 'sunrise' | 'sunset' | '';
    sun_offset?: string;
    solar_elevation?: number | string;
    entities: string[];

    service?: string;
    end_service?: string;

    condition_rules?: ConditionRuleItem[];
    condition_logic?: 'or' | 'and';
    condition_template?: string;

    enable_condition_workday?: boolean;
    workday_rule_workdays?: boolean;
    workday_rule_weekends?: boolean;
    workday_rule_holidays?: boolean;
    workday_sensor?: string;

    calendar_rules?: CalendarRuleItem[];
    calendar_logic?: 'or' | 'and';

    enable_otherwise?: boolean;
    otherwise_time?: string;

    enable_end_time?: boolean;
    end_time?: string;
    end_time_trigger?: 'fixed' | 'sun' | '';
    end_sun_event?: 'sunrise' | 'sunset' | '';
    end_sun_offset?: string;
    end_solar_elevation?: number | string;
}

export interface Schedule {
    id: string;
    name: string;
    category?: string;
    cooldown_seconds?: number;
    silent_log?: boolean;
    
    enable_retry?: boolean;
    retry_attempts?: number;
    retry_delay?: number;

    enable_workday_rules?: boolean;
    workday_rule_workdays?: boolean;
    workday_rule_weekends?: boolean;
    workday_rule_holidays?: boolean;
    workday_sensor?: string;
    calendar_entity?: string;
    calendar_rules?: CalendarRuleItem[];
    calendar_logic?: 'or' | 'and';

    use_choose_mode?: boolean;
    choose_options?: ChooseOptionItem[];

    use_dynamic_mode?: boolean;
    dynamic_config?: DynamicControlConfig;
    dynamic_status?: DynamicRuntimeStatus;
    
    boot_catchup_enabled?: boolean;
    solar_elevation?: number;
    end_solar_elevation?: number;

    trigger_time_active?: boolean;
    trigger_sun_active?: boolean;
    trigger_device_active?: boolean;
    trigger_custom_active?: boolean;
    trigger_interval_active?: boolean;
    interval_seconds?: number;

    time_ranges?: TimeRangeItem[];
    entity_guards?: EntityGuardItem[];

    ai_config?: AiVisionConfig;
    notification_config?: NotificationConfig;

    event_type?: string;
    event_data_filter?: string;
    device_triggers?: DeviceTriggerItem[];
    device_trigger_logic?: 'or' | 'and';
    auto_off_delay?: number;

    start_time: string;
    sun_event?: 'sunrise' | 'sunset' | '';
    sun_offset?: string;

    end_time?: string;
    entities: string;
    service: string;
    end_service?: string;
    additional_actions?: ActionItem[];
    swing_mode?: string;

    days: string;
    
    condition?: string;
    condition_rules?: ConditionRuleItem[];
    condition_logic?: 'or' | 'and';
    condition_type?: 'simple' | 'template';
    condition_mode?: 'state' | 'time_range';
    enable_condition_time?: boolean;
    enable_condition_state?: boolean;
    condition_domain?: string;
    condition_entity?: string;
    condition_state?: string;
    condition_time_start?: string;
    condition_time_end?: string;

    random_window?: number;
    actions?: string;
    preset_mode?: string;
    temperature?: number;
    position?: number;
    enabled: boolean;
    domain?: string;
    order?: number;
    enable_end_time?: boolean;
    end_time_trigger?: 'fixed' | 'sun' | '';
    end_sun_event?: 'sunrise' | 'sunset' | '';
    end_sun_offset?: string;
    next_trigger_utc?: string | null;
    active_timer?: {
        type: 'hold' | 'auto_off';
        fire_at_utc: string;
        detail?: string;
    } | null;
    last_trace_status?: 'success' | 'skipped' | 'deferred' | 'error' | null;
    last_trace_time?: string | null;
    enable_date_range?: boolean;
    start_date?: string;
    end_date?: string;
    
    trigger_type?: 'time' | 'event';
    event_builder_entity?: string;
    event_builder_to_state?: string;
    event_builder_from_state?: string;
}

export interface ScheduleFormData {
    name: string;
    category: string;
    cooldown_seconds: number | string;
    silent_log: boolean;
    
    enable_retry: boolean;
    retry_attempts: number | string;
    retry_delay: number | string;

    enable_workday_rules?: boolean;
    workday_rule_workdays: boolean;
    workday_rule_weekends: boolean;
    workday_rule_holidays: boolean;
    workday_sensor: string;
    calendar_entity: string;
    calendar_rules: CalendarRuleItem[];
    calendar_logic: 'or' | 'and';

    use_choose_mode: boolean;
    choose_options: ChooseOptionItem[];

    use_dynamic_mode: boolean;
    dynamic_config: DynamicControlConfig;
    
    boot_catchup_enabled: boolean;
    solar_elevation: number | string;
    end_solar_elevation: number | string;

    domain: string;
    entities: string[];
    service: string;
    end_service?: string;
    additional_actions: ActionItem[];
    swing_mode?: string;

    trigger_time_active: boolean;
    trigger_sun_active: boolean;
    trigger_device_active: boolean;
    trigger_custom_active: boolean;
    trigger_interval_active: boolean;
    interval_seconds: number | string;

    time_ranges: TimeRangeItem[];
    entity_guards: EntityGuardItem[];
    enable_entity_guards: boolean;

    ai_config: AiVisionConfig;
    notification_config: NotificationConfig;

    event_type: string;
    event_data_filter: string;
    device_triggers: DeviceTriggerItem[];
    device_trigger_logic: 'or' | 'and';
    auto_off_delay: number | string;

    position?: number | string;
    temperature?: number | string;
    preset_mode?: string;
    start_time: string;
    enable_end_time: boolean;
    end_time?: string;
    sun_event?: 'sunrise' | 'sunset' | '';
    sun_offset_sign: '+' | '-';
    sun_offset_hours: number | string;
    sun_offset_minutes: number | string;
    end_time_trigger: 'fixed' | 'sun' | '';
    end_sun_event: 'sunrise' | 'sunset' | '';
    end_sun_offset_sign: '+' | '-';
    end_sun_offset_hours: number | string;
    end_sun_offset_minutes: number | string;
    days: string[];

    condition?: string;
    condition_rules: ConditionRuleItem[];
    condition_logic: 'or' | 'and';
    condition_type: 'simple' | 'template';
    condition_mode: 'state' | 'time_range';
    enable_condition_time: boolean;
    enable_condition_state: boolean;
    condition_domain: string;
    condition_entity: string;
    condition_state: string;
    condition_time_start: string;
    condition_time_end: string;

    random_window?: number | string;
    actions?: string;
    order?: number;
    enable_date_range: boolean;
    start_date?: string;
    end_date?: string;
    _preset_modes: string[];
    _entities: Entity[];
    _entitySearchTerm: string;

    trigger_type?: 'time' | 'event';
    event_builder_entity?: string;
    event_builder_to_state?: string;
    event_builder_from_state?: string;
}

export interface EntityOption {
    id: string;
    name: string;
}

export interface DomainServiceInfo {
    label: string;
    allowAllEntities?: boolean;
    services: { value: string; label: string }[];
}

export interface DomainDisplayInfo {
    icon: React.ComponentType<IconProps>;
    color: string;
}

export const DOMAIN_DISPLAY_CONFIG: Record<string, DomainDisplayInfo> = {
    light: { icon: LightbulbIcon, color: 'var(--pf-v5-global--palette--gold-400)' },
    cover: { icon: CoverIcon, color: 'var(--pf-v5-global--palette--blue-400)' },
    switch: { icon: ToggleOnIcon, color: 'var(--pf-v5-global--palette--cyan-300)' },
    fan: { icon: FanIcon, color: 'var(--pf-v5-global--palette--green-400)' },
    media_player: { icon: PlayIcon, color: 'var(--pf-v5-global--palette--purple-400)' },
    climate: { icon: TemperatureHighIcon, color: 'var(--pf-v5-global--palette--orange-400)' },
    lock: { icon: LockIcon, color: 'var(--pf-v5-global--palette--blue-500)' },
    button: { icon: DotCircleIcon, color: 'var(--pf-v5-global--palette--black-600)' },
    remote: { icon: SatelliteDishIcon, color: 'var(--pf-v5-global--palette--purple-300)' },
    notify: { icon: BellIcon, color: 'var(--pf-v5-global--palette--gold-300)' },
    system: { icon: CogsIcon, color: 'var(--pf-v5-global--palette--cyan-400)' },
    default: { icon: ToggleOnIcon, color: 'var(--pf-v5-global--palette--black-500)' }
};

export const DOMAIN_SERVICES: Record<string, DomainServiceInfo> = {
    light: { label: 'Light', services: [ { value: 'light.turn_on', label: 'Turn On' }, { value: 'light.turn_off', label: 'Turn Off' }, { value: 'light.toggle', label: 'Toggle' }] },
    switch: { label: 'Switch', services: [ { value: 'switch.turn_on', label: 'Turn On' }, { value: 'switch.turn_off', label: 'Turn Off' }, { value: 'switch.toggle', label: 'Toggle' }] },
    cover: { label: 'Cover', services: [ { value: 'cover.open_cover', label: 'Open' }, { value: 'cover.close_cover', label: 'Close' }, { value: 'cover.stop_cover', label: 'Stop' }, { value: 'cover.set_cover_position', label: 'Set Position' }] },
    fan: { label: 'Fan', services: [ { value: 'fan.turn_on', label: 'Turn On' }, { value: 'fan.turn_off', label: 'Turn Off' }] },
    lock: { label: 'Lock', services: [ { value: 'lock.lock', label: 'Lock' }, { value: 'lock.unlock', label: 'Unlock' }] },
    button: { label: 'Button', services: [ { value: 'button.press', label: 'Press' }, { value: 'input_button.press', label: 'Press Input Button' }] },
    remote: { label: 'Remote', services: [ { value: 'remote.turn_on', label: 'Turn On' }, { value: 'remote.turn_off', label: 'Turn Off' }, { value: 'remote.send_command', label: 'Send Command' }] },
    media_player: { label: 'Media Player', services: [ { value: 'media_player.media_play', label: 'Play' }, { value: 'media_player.media_pause', label: 'Pause' }, { value: 'media_player.media_stop', label: 'Stop' }, { value: 'media_player.turn_on', label: 'Turn On' }, { value: 'media_player.turn_off', label: 'Turn Off' }] },
    climate: { 
        label: 'Climate', 
        services: [ 
            { value: 'climate.turn_on', label: 'Turn On' }, 
            { value: 'climate.turn_off', label: 'Turn Off' },
            { value: 'climate.set_temperature', label: 'Set Temperature' }, 
            { value: 'climate.set_hvac_mode', label: 'Set Mode (Heat/Cool)' }, 
            { value: 'climate.set_preset_mode', label: 'Set Preset Mode' }, 
            { value: 'climate.set_swing_mode', label: 'Set Swing Mode' }
        ] 
    },
    system: {
        label: '⚙️ System / Any HA Service',
        allowAllEntities: true,
        services: [
            { value: 'homeassistant.update_entity', label: 'Update Entity / Poll Data (homeassistant.update_entity)' },
            { value: 'zwave_js.refresh_value', label: 'Z-Wave JS: Refresh Value (zwave_js.refresh_value)' },
            { value: 'zwave_js.ping', label: 'Z-Wave JS: Ping Node (zwave_js.ping)' },
            { value: 'mqtt.publish', label: 'MQTT: Publish Message (mqtt.publish)' },
            { value: 'homeassistant.turn_on', label: 'Generic Turn On (homeassistant.turn_on)' },
            { value: 'homeassistant.turn_off', label: 'Generic Turn Off (homeassistant.turn_off)' },
            { value: 'homeassistant.toggle', label: 'Generic Toggle (homeassistant.toggle)' },
            { value: 'homeassistant.reload_config_entry', label: 'Reload Config Entry (homeassistant.reload_config_entry)' },
            { value: 'script.turn_on', label: 'Run Script (script.turn_on)' },
            { value: 'scene.turn_on', label: 'Activate Scene (scene.turn_on)' },
            { value: 'automation.trigger', label: 'Trigger Automation (automation.trigger)' },
            { value: 'camera.snapshot', label: 'Camera Snapshot (camera.snapshot)' },
            { value: 'notify.notify', label: 'Send Notification Only (notify.notify)' }
        ]
    }
};

export const ALL_DAYS = [
    { key: 'mon', label: 'Mon' }, { key: 'tue', label: 'Tue' }, { key: 'wed', label: 'Wed' },
    { key: 'thu', label: 'Thu' }, { key: 'fri', label: 'Fri' }, { key: 'sat', label: 'Sat' },
    { key: 'sun', label: 'Sun' },
];

export interface SunTimesData { sunrise_utc: string | null; sunset_utc: string | null; elevation?: number | null; }

export interface HomeSettings {
    setup_completed: boolean;
    enabled_features: {
        cover_sun_tracking: boolean;
        weather: boolean;
        solar_pv: boolean;
        solar_forecast: boolean;
        global_pause: boolean;
    };
    house: {
        rotation_degrees: number;
        default_movement_threshold: number;
        default_evening_hold_elevation: number;
        default_manual_override_minutes: number;
        default_drive_time_seconds: number;
        default_manual_close_acts_as_ceiling: boolean;
        use_custom_image?: boolean;
        custom_image_filename?: string;
    };
    weather: {
        weather_entity: string;
        outdoor_temp_entity: string;
        lux_entity: string;
        cloud_cover_threshold: number;
        sunny_conditions: string[];
    };
    solar_pv: {
        sensor_mode: 'managed' | 'existing';
        inverter_power_entity: string;
        existing_utilization_entity: string;
        existing_sunny_entity: string;
        peak_power_w: number;
        elevation_exponent: number;
        min_elevation_deg: number;
        min_power_w: number;
        sunny_start_pct: number;
        sunny_stop_pct: number;
        shape_points: [number, number][];
        last_calibrated_utc: string | null;
    };
    sunshine: {
        primary_source: 'pv' | 'weather' | 'lux';
        fallback_to_weather: boolean;
        create_unified_sunny_sensor: boolean;
        lux_start_threshold: number;
        lux_stop_threshold: number;
    };
    solar_forecast: {
        forecast_entity: string;
        default_threshold: number;
    };
    global_pause: {
        pause_entity: string;
        pause_state: string;
    };
    managed_sensors: {
        pv_clear_sky: boolean;
        pv_utilization: boolean;
        sunny: boolean;
    };
}

export interface ManagedSensorStatus {
    key: 'pv_clear_sky' | 'pv_utilization' | 'sunny';
    entity_id: string;
    name: string;
    description: string;
    feature: string;
    unit: string | null;
    enabled: boolean;
    active: boolean;
    exists_in_ha: boolean;
    current_state: string | null;
    attributes: Record<string, any>;
    used_by: { id: string; name: string }[];
}

export interface LiveSensorSummary {
    pv_clear_sky: number | null;
    pv_utilization: number | null;
    pv_actual_w: number | null;
    sunny: boolean | null;
    sunny_source: string | null;
    outdoor_temp: number | null;
    weather_condition: string | null;
    cloud_coverage: number | null;
    sun_azimuth: number | null;
    sun_elevation: number | null;
    updated_utc: string | null;
}

export interface HomeSettingsResponse {
    settings: HomeSettings;
    managed_sensors: ManagedSensorStatus[];
    live_summary: LiveSensorSummary;
    message?: string;
}

export interface PvCalibrationResult {
    ok: boolean;
    message?: string;
    peak_power_w?: number;
    elevation_exponent?: number;
    shape_points?: [number, number][];
    samples_used?: number;
    buckets_calibrated?: number;
    max_observed_w?: number;
    days_analyzed?: number;
    calibrated_utc?: string;
}

export interface SafetyOverviewResponse {
    hold_timers: Array<{ key: string; schedule_id?: string; entity_id?: string; fire_at_utc?: string; [k: string]: any }>;
    auto_off_timers: Array<{ schedule_id: string; fire_at_utc?: string; [k: string]: any }>;
    deferred_guards: Array<{
        target_entity: string;
        schedule_id: string;
        schedule_name: string;
        guard_sensor: string;
        operator: string;
        allowed_state: string;
        which: string;
        enqueued_at?: number;
    }>;
}