// scheduler_unified/frontend/src/types.ts
import React from 'react';
import {
    LightbulbIcon, ToggleOnIcon, FanIcon, PlayIcon,
    TemperatureHighIcon, LockIcon, DotCircleIcon, SatelliteDishIcon
} from '@patternfly/react-icons';
import { IconProps } from '@patternfly/react-core';

// Dedicated Smart Home Blinds / Cover Icon (slatted roller shutter)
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

export interface DeviceTriggerItem {
    id: string;
    entity_id: string;
    operator: '==' | '<' | '>';
    to_state: string;
    from_state?: string;
    entities?: string[];
}

export interface ActionItem {
    id: string;
    domain: string;
    service: string;
    entities: string[];
    delay?: number;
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
    end_time_trigger?: 'fixed' | 'sun' | '';
    end_sun_event?: 'sunrise' | 'sunset' | '';
    end_sun_offset?: string;
    device_triggers?: DeviceTriggerItem[];
    device_trigger_logic?: 'or' | 'and';
}

export interface Schedule {
    id: string;
    name: string;
    category?: string;
    cooldown_seconds?: number;
    
    workday_rule_workdays?: boolean;
    workday_rule_weekends?: boolean;
    workday_rule_holidays?: boolean;
    workday_sensor?: string;
    calendar_entity?: string;
    
    boot_catchup_enabled?: boolean;
    solar_elevation?: number;

    trigger_time_active?: boolean;
    trigger_sun_active?: boolean;
    trigger_device_active?: boolean;
    trigger_custom_active?: boolean;

    time_ranges?: TimeRangeItem[];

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
    additional_actions?: ActionItem[];
    swing_mode?: string;

    days: string;
    condition?: string;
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
    
    workday_rule_workdays: boolean;
    workday_rule_weekends: boolean;
    workday_rule_holidays: boolean;
    workday_sensor: string;
    calendar_entity: string;
    
    boot_catchup_enabled: boolean;
    solar_elevation: number | string;

    domain: string;
    entities: string[];
    service: string;
    additional_actions: ActionItem[];
    swing_mode?: string;

    trigger_time_active: boolean;
    trigger_sun_active: boolean;
    trigger_device_active: boolean;
    trigger_custom_active: boolean;

    time_ranges: TimeRangeItem[];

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

export interface EntityOption { id: string; name: string; }
export interface DomainServiceInfo { label: string; services: { value: string; label: string }[]; }
export interface DomainDisplayInfo { icon: React.ComponentType<IconProps>; color: string; }

export const DOMAIN_DISPLAY_CONFIG: { [key: string]: DomainDisplayInfo } = {
    light: { icon: LightbulbIcon, color: 'var(--pf-v5-global--palette--gold-400)' },
    cover: { icon: CoverIcon, color: 'var(--pf-v5-global--palette--blue-400)' },
    switch: { icon: ToggleOnIcon, color: 'var(--pf-v5-global--palette--cyan-300)' },
    fan: { icon: FanIcon, color: 'var(--pf-v5-global--palette--green-400)' },
    media_player: { icon: PlayIcon, color: 'var(--pf-v5-global--palette--purple-400)' },
    climate: { icon: TemperatureHighIcon, color: 'var(--pf-v5-global--palette--orange-400)' },
    lock: { icon: LockIcon, color: 'var(--pf-v5-global--palette--blue-500)' },
    button: { icon: DotCircleIcon, color: 'var(--pf-v5-global--palette--black-600)' },
    remote: { icon: SatelliteDishIcon, color: 'var(--pf-v5-global--palette--purple-300)' },
    default: { icon: ToggleOnIcon, color: 'var(--pf-v5-global--palette--black-500)' }
};

export const DOMAIN_SERVICES: { [key: string]: DomainServiceInfo } = {
    light: { label: 'Light', services: [ { value: 'light.turn_on', label: 'Turn On' }, { value: 'light.turn_off', label: 'Turn Off' }] },
    switch: { label: 'Switch', services: [ { value: 'switch.turn_on', label: 'Turn On' }, { value: 'switch.turn_off', label: 'Turn Off' }] },
    cover: { label: 'Cover', services: [ { value: 'cover.open_cover', label: 'Open' }, { value: 'cover.close_cover', label: 'Close' }, { value: 'cover.stop_cover', label: 'Stop' }, { value: 'cover.set_cover_position', label: 'Set Position' }] },
    fan: { label: 'Fan', services: [ { value: 'fan.turn_on', label: 'Turn On' }, { value: 'fan.turn_off', label: 'Turn Off' }] },
    lock: { label: 'Lock', services: [ { value: 'lock.lock', label: 'Lock' }, { value: 'lock.unlock', label: 'Unlock' }] },
    button: { label: 'Button', services: [ { value: 'button.press', label: 'Press' }] },
    remote: { label: 'Remote', services: [ { value: 'remote.turn_on', label: 'Turn On' }, { value: 'remote.turn_off', label: 'Turn Off' }, { value: 'remote.send_command', label: 'Send Command' }] },
    media_player: { label: 'Media Player', services: [ { value: 'media_player.media_play', label: 'Play' }, { value: 'media_player.media_pause', label: 'Pause' }, { value: 'media_player.media_stop', label: 'Stop' }, { value: 'media_player.turn_on', label: 'Turn On' }, { value: 'media_player.turn_off', label: 'Turn Off' }] },
    climate: { 
        label: 'Climate', 
        services: [ 
            { value: 'climate.set_temperature', label: 'Set Temperature' }, 
            { value: 'climate.set_hvac_mode', label: 'Set Mode (Heat/Cool)' }, 
            { value: 'climate.set_preset_mode', label: 'Set Preset Mode' }, 
            { value: 'climate.set_swing_mode', label: 'Set Swing Mode' },
            { value: 'climate.turn_on', label: 'Turn On' }, 
            { value: 'climate.turn_off', label: 'Turn Off' }
        ] 
    }
};

export const ALL_DAYS = [
    { key: 'mon', label: 'Mon' }, { key: 'tue', label: 'Tue' }, { key: 'wed', label: 'Wed' },
    { key: 'thu', label: 'Thu' }, { key: 'fri', label: 'Fri' }, { key: 'sat', label: 'Sat' },
    { key: 'sun', label: 'Sun' },
];

export interface SunTimesData { sunrise_utc: string | null; sunset_utc: string | null; }