// scheduler_unified/frontend/src/components/ScheduleModal.tsx
import React, { useState, useEffect, useMemo, ChangeEvent, FormEvent } from 'react';
import { Modal, ModalVariant, Button, Tabs, Tab, TabTitleText, Alert, Flex, FlexItem, Tooltip } from '@patternfly/react-core';
import { ExpandIcon, CompressIcon } from '@patternfly/react-icons';
import { Schedule, ScheduleFormData, Entity, HaServicesCatalog, DeviceTriggerItem, DynamicControlConfig, HomeSettings } from '../types';
import EntityTab from './tabs/EntityTab';
import TimeTab from './tabs/TimeTab';
import ReviewTab from './tabs/ReviewTab';
import { fetchEntityDetails as apiFetchEntityDetails } from '../api';

interface ScheduleModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (scheduleData: Omit<Schedule, 'id' | 'enabled'>, id?: string) => Promise<void>;
    scheduleToEdit: Schedule | null;
    isDuplicating: boolean;
    allEntities: Entity[];
    availableCategories: string[];
    haServicesCatalog: HaServicesCatalog;
    homeSettings?: HomeSettings | null;
}

const DEFAULT_DYNAMIC_CONFIG: DynamicControlConfig = {
    profile: 'solar_cover',
    poll_interval_seconds: 300,
    active_only_daylight: true,
    active_start_time: '09:00',
    active_end_time: '19:00',
    pause_entity: '',
    pause_state: 'on',
    manual_override_enabled: true,
    drive_time_seconds: 45,
    manual_override_minutes: 60,
    manual_override_reset_time: '',
    manual_close_acts_as_ceiling: false,
    enable_alarm_control: false,
    alarm_entity: '',
    alarm_required_state: 'Armed Away',
    resident_sensor: '',
    resident_sleep_state: 'on',
    resident_sleep_position: '',
    presence_entities: [],
    hysteresis_rules: [],
    start_wait_seconds: 0,
    stop_wait_seconds: 0,
    movement_threshold: 5,
    window_azimuth: 250,
    fov_left: 90,
    fov_right: 90,
    min_sun_elevation: 6,
    window_size: 'medium',
    shading_mode: 'proportional',
    fixed_shading_position: 25,
    open_position: 100,
    calibration_interval_min: 120,
    calibration_timeout_sec: 15,
    virtual_position_helper: '',
    comfort_temp: 21.5,
    eco_temp: 17.5,
    away_offset: 2.0,
    hvac_mode: 'heat',
    outside_temp_sensor: '',
    outside_temp_threshold: '',
    turn_off_outside_threshold: false,
    source_entity: '',
    input_min: 0,
    input_max: 100,
    output_min: 0,
    output_max: 100,
    invert_output: false,
    idle_output_value: ''
};

const DEFAULT_FORM_DATA: ScheduleFormData = {
    name: '',
    category: '',
    cooldown_seconds: 0,
    silent_log: false,

    enable_retry: false,
    retry_attempts: 1,
    retry_delay: 30,

    enable_workday_rules: false,
    workday_rule_workdays: true,
    workday_rule_weekends: true,
    workday_rule_holidays: true,
    workday_sensor: 'binary_sensor.workday',
    calendar_entity: '',
    calendar_rules: [],
    calendar_logic: 'or',
    use_choose_mode: false,
    choose_options: [],

    use_dynamic_mode: false,
    dynamic_config: DEFAULT_DYNAMIC_CONFIG,

    boot_catchup_enabled: true,
    solar_elevation: '',
    end_solar_elevation: '',
    time_ranges: [],
    entity_guards: [],
    enable_entity_guards: false,

    ai_config: {
        enabled: false,
        provider_type: 'ai_task',
        image_entity: '',
        prompt: 'Describe any people, animals, or vehicles in this image. Be concise.',
        pre_delay_sec: 2,
        wait_for_fresh_image_sec: 3,
        suppress_if_contains: 'False Alarm'
    },
    notification_config: {
        enabled: false,
        service: 'notify.notify',
        services: [],
        title: '{{ schedule_name }} Triggered',
        message: '{{ ai_response }} at {{ timestamp }}',
        image_entity: '',
        click_url: '',
        tag: '',
        color: '',
        icon: '',
        persistent: false,
        interruption_level: '',
        auto_clear_on_exit: false,
        repeat_enabled: false,
        repeat_interval_seconds: 600,
        custom_data_json: ''
    },

    domain: 'light',
    entities: [],
    service: '',
    end_service: '',
    additional_actions: [],
    swing_mode: '',
    trigger_time_active: true,
    trigger_sun_active: false,
    trigger_device_active: false,
    trigger_custom_active: false,
    trigger_interval_active: false,
    interval_seconds: 30,
    event_type: '',
    event_data_filter: '',
    device_triggers: [
        { id: '1', entity_id: '', operator: '==', to_state: 'on', from_state: '', duration_seconds: 0, entities: [] }
    ],
    device_trigger_logic: 'or',
    auto_off_delay: 0,
    position: 0,
    temperature: '',
    preset_mode: '',
    start_time: '09:00',
    enable_end_time: false,
    end_time: '17:00',
    sun_event: '',
    sun_offset_sign: '+',
    sun_offset_hours: 0,
    sun_offset_minutes: 0,
    end_time_trigger: 'fixed',
    end_sun_event: 'sunset',
    end_sun_offset_sign: '+',
    end_sun_offset_hours: 0,
    end_sun_offset_minutes: 0,
    days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],

    condition: '',
    condition_rules: [],
    condition_logic: 'and',
    condition_type: 'simple',
    condition_mode: 'state',
    enable_condition_time: false,
    enable_condition_state: false,
    condition_domain: '',
    condition_entity: '',
    condition_state: '',
    condition_time_start: '23:00',
    condition_time_end: '03:00',
    random_window: 0,
    actions: '',
    enable_date_range: false,
    start_date: '',
    end_date: '',
    _preset_modes: [],
    _entities: [],
    _entitySearchTerm: '',
    trigger_type: 'time',
    event_builder_entity: '',
    event_builder_to_state: 'on',
    event_builder_from_state: ''
};

const ScheduleModal: React.FC<ScheduleModalProps> = ({
    isOpen,
    onClose,
    onSave,
    scheduleToEdit,
    isDuplicating,
    allEntities,
    availableCategories,
    haServicesCatalog,
    homeSettings
}) => {
    const [activeTabKey, setActiveTabKey] = useState<string | number>(0);
    const [formData, setFormData] = useState<ScheduleFormData>(DEFAULT_FORM_DATA);
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [entityAttributes, setEntityAttributes] = useState<Record<string, any> | null>(null);
    const [formErrors, setFormErrors] = useState<Record<string, string>>({});
    const [isMaximized, setIsMaximized] = useState(false);

    const detectedWorkdaySensor = useMemo(() => {
        const found = (allEntities || []).find(e =>
            e.entity_id === 'binary_sensor.workday' ||
            (e.entity_id.startsWith('binary_sensor.') && e.entity_id.includes('workday'))
        );
        return found ? found.entity_id : 'binary_sensor.workday';
    }, [allEntities]);

    useEffect(() => {
        if (isOpen) {
            if (scheduleToEdit) {
                const [startH = '09', startM = '00'] = scheduleToEdit.start_time?.split(':') || [];
                let startSunOffsetSign: '+' | '-' = '+';
                let startSunOffsetHours: number | string = 0;
                let startSunOffsetMinutes: number | string = 0;
                
                if (scheduleToEdit.sun_offset) {
                    startSunOffsetSign = scheduleToEdit.sun_offset.startsWith('-') ? '-' : '+';
                    const startOffset = scheduleToEdit.sun_offset.replace(/^[+-]/, '');
                    const [sh = 0, sm = 0] = startOffset.split(':').map(Number);
                    startSunOffsetHours = sh;
                    startSunOffsetMinutes = sm;
                }

                const [endH = '17', endM = '00'] = scheduleToEdit.end_time?.split(':') || [];
                let endSunOffsetSign: '+' | '-' = '+';
                let endSunOffsetHours: number | string = 0;
                let endSunOffsetMinutes: number | string = 0;
                
                if (scheduleToEdit.end_sun_offset) {
                    endSunOffsetSign = scheduleToEdit.end_sun_offset.startsWith('-') ? '-' : '+';
                    const endOffset = scheduleToEdit.end_sun_offset.replace(/^[+-]/, '');
                    const [eh = 0, em = 0] = endOffset.split(':').map(Number);
                    endSunOffsetHours = eh;
                    endSunOffsetMinutes = em;
                }

                const initialTriggers: DeviceTriggerItem[] = scheduleToEdit.device_triggers && scheduleToEdit.device_triggers.length > 0
                    ? scheduleToEdit.device_triggers.map((t, tIdx) => ({
                        ...t,
                        id: t.id || `dev_trig_${tIdx}_${Date.now()}`
                      }))
                    : [{ 
                        id: '1', 
                        entity_id: scheduleToEdit.event_builder_entity || '', 
                        operator: '==', 
                        to_state: scheduleToEdit.event_builder_to_state || 'on', 
                        from_state: scheduleToEdit.event_builder_from_state || '',
                        duration_seconds: 0,
                        entities: []
                      }];

                const hasExplicitWorkdayConfig = scheduleToEdit.enable_workday_rules !== undefined
                    ? !!scheduleToEdit.enable_workday_rules
                    : Boolean(scheduleToEdit.workday_rule_workdays === false || scheduleToEdit.workday_rule_weekends === false || scheduleToEdit.workday_rule_holidays === false);

                const cleanChooseOptions = (scheduleToEdit.choose_options || []).map((opt, optIdx) => ({
                    ...opt,
                    id: opt.id || `opt_${optIdx}_${Date.now()}`,
                    condition_rules: (opt.condition_rules || []).map((cr, crIdx) => ({
                        ...cr,
                        id: cr.id || `crule_${optIdx}_${crIdx}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
                    })),
                    calendar_rules: (opt.calendar_rules || []).map((cal, calIdx) => ({
                        ...cal,
                        id: cal.id || `cal_${optIdx}_${calIdx}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
                    }))
                }));

                const cleanConditionRules = (scheduleToEdit.condition_rules || []).map((cr, crIdx) => ({
                    ...cr,
                    id: cr.id || `crule_std_${crIdx}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
                }));

                const cleanCalendarRules = (scheduleToEdit.calendar_rules || []).map((cal, calIdx) => ({
                    ...cal,
                    id: cal.id || `cal_std_${calIdx}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
                }));

                const cleanEntityGuards = (scheduleToEdit.entity_guards || []).map((g, gIdx) => ({
                    ...g,
                    id: g.id || `guard_${gIdx}_${Date.now()}`
                }));

                const cleanAdditionalActions = (scheduleToEdit.additional_actions || []).map((act, actIdx) => ({
                    ...act,
                    id: act.id || `act_${actIdx}_${Date.now()}`
                }));

                const rawDyn: Partial<DynamicControlConfig> = scheduleToEdit.dynamic_config || {};
                const cleanDynamicConfig: DynamicControlConfig = {
                    ...DEFAULT_DYNAMIC_CONFIG,
                    ...rawDyn,
                    hysteresis_rules: (rawDyn.hysteresis_rules || []).map((hr, hrIdx) => ({
                        ...hr,
                        id: hr.id || `hyst_${hrIdx}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
                    }))
                };

                const defaultTimeActive = !scheduleToEdit.use_dynamic_mode
                    && !scheduleToEdit.trigger_device_active
                    && !scheduleToEdit.trigger_custom_active
                    && !scheduleToEdit.trigger_interval_active
                    && !scheduleToEdit.trigger_sun_active;

                setFormData({
                    name: scheduleToEdit.name || '',
                    category: scheduleToEdit.category || '',
                    cooldown_seconds: scheduleToEdit.cooldown_seconds ?? 0,
                    silent_log: !!scheduleToEdit.silent_log,

                    enable_retry: !!scheduleToEdit.enable_retry,
                    retry_attempts: scheduleToEdit.retry_attempts ?? 1,
                    retry_delay: scheduleToEdit.retry_delay ?? 30,

                    enable_workday_rules: hasExplicitWorkdayConfig,
                    workday_rule_workdays: scheduleToEdit.workday_rule_workdays !== false,
                    workday_rule_weekends: scheduleToEdit.workday_rule_weekends !== false,
                    workday_rule_holidays: scheduleToEdit.workday_rule_holidays !== false,
                    workday_sensor: scheduleToEdit.workday_sensor || detectedWorkdaySensor,
                    calendar_entity: scheduleToEdit.calendar_entity || '',
                    calendar_rules: cleanCalendarRules,
                    calendar_logic: scheduleToEdit.calendar_logic || 'or',
                    use_choose_mode: !!scheduleToEdit.use_choose_mode,
                    choose_options: cleanChooseOptions,

                    use_dynamic_mode: !!scheduleToEdit.use_dynamic_mode,
                    dynamic_config: cleanDynamicConfig,

                    boot_catchup_enabled: scheduleToEdit.boot_catchup_enabled !== false,
                    solar_elevation: scheduleToEdit.solar_elevation ?? '',
                    end_solar_elevation: scheduleToEdit.end_solar_elevation ?? '',
                    time_ranges: scheduleToEdit.time_ranges || [],
                    entity_guards: cleanEntityGuards,
                    enable_entity_guards: Boolean(cleanEntityGuards.length > 0),

                    ai_config: { ...DEFAULT_FORM_DATA.ai_config, ...(scheduleToEdit.ai_config || {}) },
                    notification_config: { ...DEFAULT_FORM_DATA.notification_config, ...(scheduleToEdit.notification_config || {}) },

                    domain: scheduleToEdit.domain || scheduleToEdit.service?.split('.')[0] || 'light',
                    entities: scheduleToEdit.entities ? scheduleToEdit.entities.split(',').map(e => e.trim()).filter(e => e) : [],
                    service: scheduleToEdit.service || '',
                    end_service: scheduleToEdit.end_service || '',
                    additional_actions: cleanAdditionalActions,
                    swing_mode: scheduleToEdit.swing_mode || '',
                    
                    trigger_time_active: !!(scheduleToEdit.trigger_time_active ?? defaultTimeActive),
                    trigger_sun_active: !!scheduleToEdit.trigger_sun_active,
                    trigger_device_active: !!scheduleToEdit.trigger_device_active,
                    trigger_custom_active: !!scheduleToEdit.trigger_custom_active,
                    trigger_interval_active: !!scheduleToEdit.trigger_interval_active,
                    interval_seconds: scheduleToEdit.interval_seconds ?? 30,
                    trigger_type: scheduleToEdit.trigger_type || 'time',
                    event_type: scheduleToEdit.event_type || '',
                    event_data_filter: scheduleToEdit.event_data_filter || '',
                    device_triggers: initialTriggers,
                    device_trigger_logic: scheduleToEdit.device_trigger_logic || 'or',
                    
                    auto_off_delay: scheduleToEdit.auto_off_delay ?? 0,
                    position: scheduleToEdit.position ?? 0,
                    temperature: scheduleToEdit.temperature ?? '',
                    preset_mode: scheduleToEdit.preset_mode ?? '',
                    start_time: `${startH}:${startM}`,
                    sun_event: scheduleToEdit.sun_event || '',
                    sun_offset_sign: startSunOffsetSign,
                    sun_offset_hours: startSunOffsetHours,
                    sun_offset_minutes: startSunOffsetMinutes,
                    enable_end_time: !!(scheduleToEdit.enable_end_time || scheduleToEdit.end_time || scheduleToEdit.end_time_trigger === 'sun'),
                    end_time: scheduleToEdit.end_time || `${endH}:${endM}`,
                    end_time_trigger: scheduleToEdit.end_time_trigger || 'fixed',
                    end_sun_event: scheduleToEdit.end_sun_event || 'sunset',
                    end_sun_offset_sign: endSunOffsetSign,
                    end_sun_offset_hours: endSunOffsetHours,
                    end_sun_offset_minutes: endSunOffsetMinutes,
                    days: scheduleToEdit.days ? scheduleToEdit.days.split(',').map(d => d.trim()) : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
                    
                    condition: scheduleToEdit.condition || '',
                    condition_rules: cleanConditionRules,
                    condition_logic: scheduleToEdit.condition_logic || 'and',
                    condition_type: scheduleToEdit.condition_type || 'simple',
                    condition_mode: scheduleToEdit.condition_mode || 'state',
                    enable_condition_time: !!scheduleToEdit.enable_condition_time,
                    enable_condition_state: !!scheduleToEdit.enable_condition_state,
                    condition_domain: scheduleToEdit.condition_domain || '',
                    condition_entity: scheduleToEdit.condition_entity || '',
                    condition_state: scheduleToEdit.condition_state || '',
                    condition_time_start: scheduleToEdit.condition_time_start || '23:00',
                    condition_time_end: scheduleToEdit.condition_time_end || '03:00',
                    
                    random_window: scheduleToEdit.random_window ?? 0,
                    actions: scheduleToEdit.actions || '',
                    enable_date_range: !!scheduleToEdit.enable_date_range,
                    start_date: scheduleToEdit.start_date || '',
                    end_date: scheduleToEdit.end_date || '',
                    
                    _preset_modes: [],
                    _entities: [],
                    _entitySearchTerm: '',
                    event_builder_entity: '',
                    event_builder_to_state: '',
                    event_builder_from_state: ''
                });
            } else {
                setFormData({
                    ...DEFAULT_FORM_DATA,
                    workday_sensor: detectedWorkdaySensor
                });
            }
            setActiveTabKey(0);
            setSaveError(null);
            setEntityAttributes(null);
            setFormErrors({});
        }
    }, [isOpen, scheduleToEdit, detectedWorkdaySensor]);

    useEffect(() => {
        if (!isOpen) return;

        const errors: Record<string, string> = {};
        if (!formData.name.trim()) errors.name = 'Schedule name is required.';
        if (!formData.domain) errors.domain = 'A domain must be selected.';
        if (!formData.service) errors.service = 'A service must be selected.';

        if (formData.use_dynamic_mode) {
            if (!formData.entities || formData.entities.length === 0) {
                errors.triggers = 'Dynamic Control requires at least one Target Entity on Tab 1.';
            } else if (formData.dynamic_config?.profile === 'proportional' && !formData.dynamic_config?.source_entity) {
                errors.triggers = 'Proportional Scaling requires a Source Sensor Entity.';
            }
        } else if (formData.use_choose_mode) {
            if (!formData.choose_options || formData.choose_options.length === 0) {
                errors.triggers = 'At least one Choose Option must be created.';
            }
        } else {
            if (!formData.trigger_time_active && !formData.trigger_sun_active && !formData.trigger_device_active && !formData.trigger_custom_active && !formData.trigger_interval_active) {
                errors.triggers = 'At least one trigger must be enabled.';
            }
        }

        if (formData.days.length === 0) errors.days = 'At least one day must be selected.';

        setFormErrors(errors);
    }, [formData, isOpen]);
    
    useEffect(() => {
        const fetchFirstEntityAttributes = async () => {
            if (formData.entities.length > 0) {
                try {
                    const entityDetails = await apiFetchEntityDetails(formData.entities[0]);
                    setEntityAttributes(entityDetails?.attributes || null);
                } catch (error) {
                    setEntityAttributes(null);
                }
            } else {
                setEntityAttributes(null);
            }
        };
        if (isOpen) {
            fetchFirstEntityAttributes();
        }
    }, [isOpen, formData.entities]);

    const handleTabClick = (_event: any, tabIndex: string | number) => setActiveTabKey(tabIndex);

    const isTabValid = (tabIndex: number): boolean => {
        if (tabIndex === 1) return !formErrors.name && !formErrors.service;
        if (tabIndex === 2) return Object.keys(formErrors).length === 0;
        return true;
    };

    const handleNext = () => setActiveTabKey(prev => {
        const next = typeof prev === 'number' ? Math.min(prev + 1, 2) : 1;
        if (!isTabValid(prev as number + 1)) return prev;
        return next;
    });

    const handlePrevious = () => setActiveTabKey(prev => (typeof prev === 'number' ? Math.max(prev - 1, 0) : 0));

    const handleChange = (value: any, event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement> | FormEvent<HTMLInputElement>) => {
        const target = event.currentTarget || (event as ChangeEvent).target;
        const name = target?.name as keyof ScheduleFormData;
        if (!name) return;
        
        setFormData(prev => {
            const newState = { ...prev, [name]: value };
            if (name === 'domain') {
                newState.entities = [];
                newState.service = '';
                newState.end_service = '';
                newState._entities = [];
                newState.position = 0;
                newState.temperature = '';
                newState.preset_mode = '';
                newState._preset_modes = [];
                newState.entity_guards = [];
                newState.enable_entity_guards = false;
            }
            return newState;
        });
    };

    const handleSelectChange = (value: any, name: string) => {
        const fieldName = name as keyof ScheduleFormData;
        setFormData(prev => ({ ...prev, [fieldName]: value }));
    };
    
    const handleCheckboxChange = (checked: boolean, event: FormEvent<HTMLInputElement>) => {
        const name = event.currentTarget?.name;
        if (name) {
            setFormData(prev => ({ ...prev, [name]: checked }));
        }
    };

    const handleTimeChange = (time: string, name: keyof ScheduleFormData) => {
        setFormData((prev: ScheduleFormData) => ({ ...prev, [name]: time }));
    };

    const handleDayChange = (day: string, checked: boolean) => {
        setFormData((prev: ScheduleFormData) => {
            const currentDays = new Set(prev.days);
            if (checked) { currentDays.add(day); } else { currentDays.delete(day); }
            const sortedDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].filter(d => currentDays.has(d));
            return { ...prev, days: sortedDays };
        });
    };

    const handleSubmit = async () => {
        if (Object.keys(formErrors).length > 0) {
            setSaveError(`Please fix validation errors: ${Object.values(formErrors).join(' ')}`);
            return;
        }
        setIsSaving(true);
        setSaveError(null);

        const isDynamic = !!formData.use_dynamic_mode;
        const isChoose = !!formData.use_choose_mode && !isDynamic;
        const cooldownVal = Number(formData.cooldown_seconds || 0);
        const randomWindowVal = Number(formData.random_window || 0);
        const autoOffDelayVal = Number(formData.auto_off_delay || 0);

        const cleanChooseOptions = (formData.choose_options || []).map((opt, optIdx) => {
            const cleanOpt: any = {
                id: opt.id || `opt_${optIdx}_${Date.now()}`,
                name: opt.name,
                entities: opt.entities || []
            };
            if (opt.service && opt.service.trim()) cleanOpt.service = opt.service.trim();
            if (opt.end_service && opt.end_service.trim()) cleanOpt.end_service = opt.end_service.trim();
            if (opt.sun_event) {
                cleanOpt.sun_event = opt.sun_event;
                if (opt.sun_offset) cleanOpt.sun_offset = opt.sun_offset;
                if (opt.solar_elevation !== undefined && opt.solar_elevation !== null && String(opt.solar_elevation).trim() !== '') {
                    cleanOpt.solar_elevation = Number(opt.solar_elevation);
                }
            } else if (opt.start_time && opt.start_time.trim()) {
                cleanOpt.start_time = opt.start_time.trim();
            }
            if (opt.condition_rules && opt.condition_rules.length > 0) {
                cleanOpt.condition_rules = opt.condition_rules.map((r, rIdx) => {
                    const ruleId = r.id || `crule_${optIdx}_${rIdx}_${Date.now()}`;
                    if (r.condition_type === 'time_window') {
                        return { id: ruleId, condition_type: 'time_window', start_time: r.start_time || '21:00', end_time: r.end_time || '07:00' };
                    }
                    return { id: ruleId, condition_type: 'entity', entity_id: r.entity_id || '', operator: r.operator || '==', to_state: r.to_state || '', duration_seconds: Number(r.duration_seconds || 0) };
                });
                cleanOpt.condition_logic = opt.condition_logic || 'and';
            }
            if (opt.condition_template && opt.condition_template.trim()) cleanOpt.condition_template = opt.condition_template.trim();
            if (opt.enable_condition_workday) {
                cleanOpt.enable_condition_workday = true;
                cleanOpt.workday_rule_workdays = opt.workday_rule_workdays !== false;
                cleanOpt.workday_rule_weekends = opt.workday_rule_weekends !== false;
                cleanOpt.workday_rule_holidays = opt.workday_rule_holidays !== false;
                if (opt.workday_sensor && opt.workday_sensor.trim()) cleanOpt.workday_sensor = opt.workday_sensor.trim();
            }
            if (opt.calendar_rules && opt.calendar_rules.length > 0) {
                cleanOpt.calendar_rules = opt.calendar_rules.map((cal, calIdx) => ({ ...cal, id: cal.id || `cal_${optIdx}_${calIdx}_${Date.now()}` }));
                cleanOpt.calendar_logic = opt.calendar_logic || 'or';
            }
            if (opt.enable_otherwise && opt.otherwise_time) {
                cleanOpt.enable_otherwise = true;
                cleanOpt.otherwise_time = opt.otherwise_time;
            }
            if (opt.enable_end_time) {
                cleanOpt.enable_end_time = true;
                cleanOpt.end_time_trigger = opt.end_time_trigger || 'fixed';
                if (cleanOpt.end_time_trigger === 'sun') {
                    cleanOpt.end_sun_event = opt.end_sun_event || 'sunset';
                    if (opt.end_sun_offset) cleanOpt.end_sun_offset = opt.end_sun_offset;
                    if (opt.end_solar_elevation !== undefined && opt.end_solar_elevation !== null && String(opt.end_solar_elevation).trim() !== '') {
                        cleanOpt.end_solar_elevation = Number(opt.end_solar_elevation);
                    }
                } else {
                    cleanOpt.end_time = opt.end_time || '21:00';
                }
            }
            return cleanOpt;
        });

        const schedulePayload: any = {
            name: formData.name.trim(),
            domain: formData.domain,
            service: formData.service,
            entities: formData.entities.join(','),
            days: formData.days.join(',')
        };

        if (formData.category && formData.category.trim()) schedulePayload.category = formData.category.trim();
        if (cooldownVal > 0) schedulePayload.cooldown_seconds = cooldownVal;
        if (formData.silent_log) schedulePayload.silent_log = true;
        schedulePayload.boot_catchup_enabled = formData.boot_catchup_enabled !== false;

        if (formData.enable_date_range) {
            schedulePayload.enable_date_range = true;
            if (formData.start_date) schedulePayload.start_date = formData.start_date;
            if (formData.end_date) schedulePayload.end_date = formData.end_date;
        } else {
            schedulePayload.enable_date_range = false;
        }

        if (formData.enable_retry) {
            schedulePayload.enable_retry = true;
            schedulePayload.retry_attempts = Math.max(1, Math.min(3, Number(formData.retry_attempts || 1)));
            schedulePayload.retry_delay = Math.max(5, Math.min(120, Number(formData.retry_delay || 30)));
        } else {
            schedulePayload.enable_retry = false;
        }

        // Strategy Selection
        if (isDynamic) {
            schedulePayload.use_dynamic_mode = true;
            schedulePayload.use_choose_mode = false;
            const d = formData.dynamic_config;
            const cleanDyn: any = {
                profile: d.profile || 'solar_cover',
                poll_interval_seconds: Math.max(15, Number(d.poll_interval_seconds || 300)),
                active_only_daylight: !!d.active_only_daylight,
                active_start_time: d.active_start_time || '',
                active_end_time: d.active_end_time || '',
                manual_override_enabled: d.manual_override_enabled !== false,
                drive_time_seconds: Number(d.drive_time_seconds ?? 45),
                manual_override_minutes: Number(d.manual_override_minutes ?? 60),
                manual_close_acts_as_ceiling: !!d.manual_close_acts_as_ceiling,
                movement_threshold: Number(d.movement_threshold ?? (d.profile === 'climate_adaptive' ? 0.5 : 5)),
                start_wait_seconds: Number(d.start_wait_seconds || 0),
                stop_wait_seconds: Number(d.stop_wait_seconds || 0),
                hysteresis_rules: (d.hysteresis_rules || []).filter(hr => hr.entity_id).map((hr, idx) => ({
                    id: hr.id || `hyst_${idx}_${Date.now()}`,
                    entity_id: hr.entity_id,
                    ...(hr.fallback_entity_id ? { fallback_entity_id: hr.fallback_entity_id } : {}),
                    direction: hr.direction || 'above',
                    start_threshold: Number(hr.start_threshold || 0),
                    stop_threshold: Number(hr.stop_threshold || 0)
                }))
            };
            if (d.forecast_boost_enabled && d.forecast_entity_id) {
                cleanDyn.forecast_boost_enabled = true;
                cleanDyn.forecast_entity_id = d.forecast_entity_id;
                cleanDyn.forecast_threshold = Number(d.forecast_threshold ?? 0);
                cleanDyn.forecast_threshold_offset = Number(d.forecast_threshold_offset ?? 0);
                if (d.forecast_target_entity_id) {
                    cleanDyn.forecast_target_entity_id = d.forecast_target_entity_id;
                }
            }
            if (d.pause_entity) {
                cleanDyn.pause_entity = d.pause_entity;
                cleanDyn.pause_state = d.pause_state || 'on';
            }
            if (d.manual_override_reset_time) cleanDyn.manual_override_reset_time = d.manual_override_reset_time;
            if (d.enable_alarm_control && d.alarm_entity) {
                cleanDyn.enable_alarm_control = true;
                cleanDyn.alarm_entity = d.alarm_entity;
                cleanDyn.alarm_required_state = d.alarm_required_state || 'Armed Away';
            }
            if (d.resident_sensor) {
                cleanDyn.resident_sensor = d.resident_sensor;
                cleanDyn.resident_sleep_state = d.resident_sleep_state || 'on';
                if (d.resident_sleep_position !== '' && d.resident_sleep_position !== undefined) {
                    cleanDyn.resident_sleep_position = Number(d.resident_sleep_position);
                }
            }
            if (d.presence_entities && d.presence_entities.length > 0) cleanDyn.presence_entities = d.presence_entities;

            if (cleanDyn.profile === 'solar_cover') {
                cleanDyn.window_azimuth = Number(d.window_azimuth ?? 250);
                cleanDyn.fov_left = Number(d.fov_left ?? 90);
                cleanDyn.fov_right = Number(d.fov_right ?? 90);
                cleanDyn.min_sun_elevation = Number(d.min_sun_elevation ?? 6);
                cleanDyn.window_size = d.window_size || 'medium';
                cleanDyn.shading_mode = d.shading_mode || 'proportional';
                if (cleanDyn.shading_mode === 'fixed') cleanDyn.fixed_shading_position = Number(d.fixed_shading_position ?? 25);
                cleanDyn.open_position = Number(d.open_position ?? 100);
                cleanDyn.calibration_interval_min = Number(d.calibration_interval_min || 0);
                cleanDyn.calibration_timeout_sec = Number(d.calibration_timeout_sec || 15);
                if (d.virtual_position_helper) cleanDyn.virtual_position_helper = d.virtual_position_helper;
            } else if (cleanDyn.profile === 'climate_adaptive') {
                cleanDyn.hvac_mode = d.hvac_mode || 'heat';
                cleanDyn.comfort_temp = Number(d.comfort_temp ?? 21.5);
                cleanDyn.eco_temp = Number(d.eco_temp ?? 17.5);
                cleanDyn.away_offset = Number(d.away_offset ?? 2.0);
                if (d.outside_temp_sensor) {
                    cleanDyn.outside_temp_sensor = d.outside_temp_sensor;
                    if (d.outside_temp_threshold !== '' && d.outside_temp_threshold !== undefined) {
                        cleanDyn.outside_temp_threshold = Number(d.outside_temp_threshold);
                    }
                    cleanDyn.turn_off_outside_threshold = !!d.turn_off_outside_threshold;
                }
            } else if (cleanDyn.profile === 'proportional') {
                cleanDyn.source_entity = d.source_entity || '';
                cleanDyn.input_min = Number(d.input_min ?? 0);
                cleanDyn.input_max = Number(d.input_max ?? 100);
                cleanDyn.output_min = Number(d.output_min ?? 0);
                cleanDyn.output_max = Number(d.output_max ?? 100);
                cleanDyn.invert_output = !!d.invert_output;
                if (d.idle_output_value !== '' && d.idle_output_value !== undefined) {
                    cleanDyn.idle_output_value = Number(d.idle_output_value);
                }
            } else if (cleanDyn.profile === 'binary_hysteresis') {
                if (formData.end_service && formData.end_service.trim()) {
                    schedulePayload.end_service = formData.end_service.trim();
                }
            }
            schedulePayload.dynamic_config = cleanDyn;
            schedulePayload.trigger_time_active = false;
        } else if (isChoose) {
            schedulePayload.use_dynamic_mode = false;
            schedulePayload.use_choose_mode = true;
            schedulePayload.choose_options = cleanChooseOptions;
            schedulePayload.trigger_time_active = false;
        } else {
            schedulePayload.use_dynamic_mode = false;
            schedulePayload.use_choose_mode = false;
            schedulePayload.trigger_time_active = Boolean(formData.trigger_time_active);
            if (schedulePayload.trigger_time_active) schedulePayload.start_time = formData.start_time || '09:00';
        }

        // Standard & Choose Triggers
        if (!isDynamic && !isChoose && formData.trigger_sun_active) {
            schedulePayload.trigger_sun_active = true;
            schedulePayload.sun_event = formData.sun_event || 'sunset';
            const sun_offset = formData.sun_event ? `${formData.sun_offset_sign}${String(formData.sun_offset_hours || 0).padStart(2, '0')}:${String(formData.sun_offset_minutes || 0).padStart(2, '0')}` : undefined;
            if (sun_offset) schedulePayload.sun_offset = sun_offset;
            if (formData.solar_elevation !== '' && formData.solar_elevation !== undefined && formData.solar_elevation !== null) {
                schedulePayload.solar_elevation = Number(formData.solar_elevation);
            }
        }
        if (!isDynamic && formData.trigger_device_active && formData.device_triggers && formData.device_triggers.length > 0) {
            schedulePayload.trigger_device_active = true;
            schedulePayload.device_trigger_logic = formData.device_trigger_logic || 'or';
            schedulePayload.device_triggers = formData.device_triggers.map((t, tIdx) => ({ ...t, id: t.id || `dev_trig_${tIdx}_${Date.now()}` }));
        }
        if (!isDynamic && formData.trigger_custom_active && formData.event_type && formData.event_type.trim()) {
            schedulePayload.trigger_custom_active = true;
            schedulePayload.event_type = formData.event_type.trim();
            if (formData.event_data_filter && formData.event_data_filter.trim()) schedulePayload.event_data_filter = formData.event_data_filter.trim();
        }
        if (!isDynamic && !isChoose && formData.trigger_interval_active && Number(formData.interval_seconds || 0) >= 5) {
            schedulePayload.trigger_interval_active = true;
            schedulePayload.interval_seconds = Number(formData.interval_seconds);
        }

        // Conditions (Standard & Dynamic Modes)
        if (!isChoose) {
            if (formData.condition_rules && formData.condition_rules.length > 0) {
                schedulePayload.condition_rules = formData.condition_rules.map((cr, crIdx) => ({ ...cr, id: cr.id || `crule_std_${crIdx}_${Date.now()}` }));
                schedulePayload.condition_logic = formData.condition_logic || 'and';
            }
            if (formData.condition && formData.condition.trim()) schedulePayload.condition = formData.condition.trim();
        }

        // Standard Mode End Action
        if (!isDynamic && !isChoose && formData.enable_end_time) {
            schedulePayload.enable_end_time = true;
            schedulePayload.end_time_trigger = formData.end_time_trigger || 'fixed';
            if (formData.end_service && formData.end_service.trim()) schedulePayload.end_service = formData.end_service.trim();
            if (schedulePayload.end_time_trigger === 'sun') {
                schedulePayload.end_sun_event = formData.end_sun_event || 'sunset';
                schedulePayload.end_sun_offset = `${formData.end_sun_offset_sign}${String(formData.end_sun_offset_hours || 0).padStart(2, '0')}:${String(formData.end_sun_offset_minutes || 0).padStart(2, '0')}`;
                if (formData.end_solar_elevation !== '' && formData.end_solar_elevation !== undefined && formData.end_solar_elevation !== null) {
                    schedulePayload.end_solar_elevation = Number(formData.end_solar_elevation);
                }
            } else {
                schedulePayload.end_time = formData.end_time || '17:00';
            }
        }

        // Workday & Calendar Rules (Standard & Dynamic Modes)
        if (!isChoose && formData.enable_workday_rules) {
            schedulePayload.enable_workday_rules = true;
            schedulePayload.workday_rule_workdays = formData.workday_rule_workdays !== false;
            schedulePayload.workday_rule_weekends = formData.workday_rule_weekends !== false;
            schedulePayload.workday_rule_holidays = formData.workday_rule_holidays !== false;
            schedulePayload.workday_sensor = formData.workday_sensor || detectedWorkdaySensor;
        }
        const hasCalendarFilter = Boolean((formData.calendar_rules && formData.calendar_rules.length > 0) || (formData.calendar_entity && formData.calendar_entity.trim()));
        if (!isChoose && hasCalendarFilter) {
            schedulePayload.calendar_rules = (formData.calendar_rules || []).map((cal, calIdx) => ({ ...cal, id: cal.id || `cal_std_${calIdx}_${Date.now()}` }));
            schedulePayload.calendar_logic = formData.calendar_logic || 'or';
            if (formData.calendar_entity) schedulePayload.calendar_entity = formData.calendar_entity.trim();
        }

        // Enhancements
        if (formData.enable_entity_guards && formData.entity_guards && formData.entity_guards.length > 0) {
            schedulePayload.entity_guards = formData.entity_guards.map((g, gIdx) => {
                const cleanG: any = { ...g, id: g.id || `guard_${gIdx}_${Date.now()}` };
                if (cleanG.ventilation_position === '' || cleanG.ventilation_position === undefined || cleanG.ventilation_position === null) {
                    delete cleanG.ventilation_position;
                } else {
                    cleanG.ventilation_position = Number(cleanG.ventilation_position);
                }
                return cleanG;
            });
        }
        if (formData.additional_actions && formData.additional_actions.length > 0) {
            schedulePayload.additional_actions = formData.additional_actions.map((act, actIdx) => ({ ...act, id: act.id || `act_${actIdx}_${Date.now()}` }));
        }
        if (formData.ai_config && formData.ai_config.enabled) schedulePayload.ai_config = formData.ai_config;
        if (formData.notification_config && formData.notification_config.enabled) {
            schedulePayload.notification_config = {
                ...formData.notification_config,
                repeat_interval_seconds: Number(formData.notification_config.repeat_interval_seconds || 600)
            };
        }

        if (formData.service === 'climate.set_swing_mode' && formData.swing_mode) schedulePayload.swing_mode = formData.swing_mode.trim();
        if (formData.service === 'cover.set_cover_position' && formData.position !== '') schedulePayload.position = Number(formData.position);
        if (formData.service === 'climate.set_temperature' && formData.temperature !== '') schedulePayload.temperature = Number(formData.temperature);
        if (formData.service === `${formData.domain}.set_preset_mode` && formData.preset_mode) schedulePayload.preset_mode = formData.preset_mode;

        if (!isDynamic && autoOffDelayVal > 0) schedulePayload.auto_off_delay = autoOffDelayVal;
        if (randomWindowVal > 0) schedulePayload.random_window = randomWindowVal;
        if (formData.actions && formData.actions.trim()) schedulePayload.actions = formData.actions.trim();

        try {
            await onSave(schedulePayload, isDuplicating ? undefined : scheduleToEdit?.id);
        } catch (error: any) {
            setSaveError(error.message || "An unknown error occurred during save.");
        } finally {
            setIsSaving(false);
        }
    };

    const modalTitle = isDuplicating ? 'Duplicate Schedule' : scheduleToEdit ? `Edit Schedule: ${scheduleToEdit.name}` : 'Add Schedule';

    return (
        <Modal
            variant={ModalVariant.large}
            width={isMaximized ? '96vw' : '88vw'}
            title={modalTitle}
            isOpen={isOpen}
            onClose={onClose}
            actions={[
                <Button key="save" variant="primary" onClick={handleSubmit} isDisabled={isSaving || Object.keys(formErrors).length > 0} isLoading={isSaving}>
                    Save Schedule
                </Button>,
                <Button key="cancel" variant="link" onClick={onClose} isDisabled={isSaving}>Cancel</Button>
            ]}
        >
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-xs">
                <FlexItem grow={{ default: 'grow' }}>
                    {saveError && ( <Alert variant="danger" isInline isPlain title={saveError} actionClose={<Button variant="plain" aria-label="Dismiss error" onClick={() => setSaveError(null)}>X</Button>} /> )}
                </FlexItem>
                <FlexItem>
                    <Tooltip content={isMaximized ? "Restore size" : "Maximize window"}>
                        <Button variant="plain" size="sm" onClick={() => setIsMaximized(!isMaximized)} aria-label={isMaximized ? "Restore size" : "Maximize window"}>
                            {isMaximized ? <CompressIcon /> : <ExpandIcon />}
                        </Button>
                    </Tooltip>
                </FlexItem>
            </Flex>

            <Tabs activeKey={activeTabKey} onSelect={handleTabClick} isBox unmountOnExit>
                <Tab eventKey={0} title={<TabTitleText>1. Target &amp; Mode</TabTitleText>}>
                     <EntityTab 
                        formData={formData} 
                        handleChange={handleChange} 
                        handleSelectChange={handleSelectChange} 
                        handleCheckboxChange={handleCheckboxChange} 
                        onNext={handleNext} 
                        errors={formErrors} 
                        isNextDisabled={!isTabValid(1)} 
                        availableCategories={availableCategories} 
                        allEntities={allEntities}
                        haServicesCatalog={haServicesCatalog}
                     />
                </Tab>
                <Tab
                    eventKey={1}
                    title={
                        <TabTitleText>
                            {formData.use_dynamic_mode
                                ? '2. Adaptive Rules'
                                : formData.use_choose_mode
                                    ? '2. Multi-Branch Rules'
                                    : '2. Triggers & Conditions'}
                        </TabTitleText>
                    }
                >
                    <TimeTab 
                        formData={formData} 
                        handleChange={handleChange} 
                        handleTimeChange={handleTimeChange} 
                        handleDayChange={handleDayChange} 
                        handleSelectChange={handleSelectChange} 
                        onPrevious={handlePrevious} 
                        onNext={handleNext} 
                        errors={formErrors} 
                        isNextDisabled={!isTabValid(2)} 
                        allEntities={allEntities} 
                        haServicesCatalog={haServicesCatalog}
                        homeSettings={homeSettings}
                    />
                </Tab>
                <Tab eventKey={2} title={<TabTitleText>3. Options &amp; Review</TabTitleText>}>
                     <ReviewTab 
                        formData={formData} 
                        handleChange={handleChange} 
                        handleSelectChange={handleSelectChange} 
                        handleCheckboxChange={handleCheckboxChange} 
                        onPrevious={handlePrevious} 
                        isSaving={isSaving} 
                        entityAttributes={entityAttributes} 
                        onAttributeClick={(key) => {
                            const currentActions = formData.actions || '{}';
                            try {
                                let actionsObj: Record<string, any> = {};
                                if (currentActions.trim() !== '') { actionsObj = JSON.parse(currentActions); }
                                actionsObj[key] = 'value';
                                const newActions = JSON.stringify(actionsObj, null, 2);
                                handleChange(newActions, { currentTarget: { name: 'actions', value: newActions } } as any);
                            } catch (e) {
                                const newActions = JSON.stringify({ [key]: 'value' }, null, 2);
                                handleChange(newActions, { currentTarget: { name: 'actions', value: newActions } } as any);
                            }
                        }} 
                        allEntities={allEntities} 
                        haServicesCatalog={haServicesCatalog}
                     />
                </Tab>
            </Tabs>
        </Modal>
    );
};

export default ScheduleModal;