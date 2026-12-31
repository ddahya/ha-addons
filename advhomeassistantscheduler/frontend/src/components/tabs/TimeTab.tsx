// scheduler_unified/frontend/src/components/tabs/TimeTab.tsx
import React, { FormEvent, useMemo } from 'react';
import {
    Form, FormGroup, Radio, Grid, GridItem,
    Button, Divider, NumberInput, FormSelect, FormSelectOption,
    Flex, FlexItem, FormHelperText, HelperText, HelperTextItem,
    Checkbox, TimePicker, Card, CardBody, CardHeader,
    TextInput, TextArea, Label
} from '@patternfly/react-core';
import {
    PlusCircleIcon, TimesIcon, CodeBranchIcon, FilterIcon, ClockIcon, BoltIcon
} from '@patternfly/react-icons';

import {
    ScheduleFormData, ChooseOptionItem, CalendarRuleItem, ConditionRuleItem,
    DeviceTriggerItem, Entity, HaServicesCatalog, DOMAIN_SERVICES, HomeSettings
} from '../../types';
import SearchableEntitySelect from '../SearchableEntitySelect';
import DynamicControlPanel from './DynamicControlPanel';

const formatNumberValue = (val: string | number | undefined | null): number | "" => {
    if (val === undefined || val === null || val === '') return "";
    const num = Number(val);
    return isNaN(num) ? "" : num;
};

const parseOffsetParts = (offsetStr?: string): { sign: '+' | '-'; minutes: number } => {
    if (!offsetStr) return { sign: '+', minutes: 0 };
    const s = offsetStr.trim();
    const sign: '+' | '-' = s.startsWith('-') ? '-' : '+';
    const clean = s.replace(/^[+-]/, '');
    if (clean.includes(':')) {
        const [h = 0, m = 0] = clean.split(':').map(Number);
        return { sign, minutes: (h * 60) + m };
    }
    return { sign, minutes: Number(clean) || 0 };
};

const buildOffsetStr = (sign: '+' | '-', totalMinutes: number): string => {
    const mins = Math.max(0, Math.floor(totalMinutes || 0));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const DAYS_OF_WEEK: { key: string; label: string }[] = [
    { key: 'mon', label: 'Mon' },
    { key: 'tue', label: 'Tue' },
    { key: 'wed', label: 'Wed' },
    { key: 'thu', label: 'Thu' },
    { key: 'fri', label: 'Fri' },
    { key: 'sat', label: 'Sat' },
    { key: 'sun', label: 'Sun' },
];

export interface TimeTabProps {
    formData: ScheduleFormData;
    handleChange: (value: any, event: React.ChangeEvent<any> | FormEvent<any>) => void;
    handleCheckboxChange?: (checked: boolean, event: FormEvent<HTMLInputElement>) => void;
    handleTimeChange: (time: string, name: keyof ScheduleFormData) => void;
    handleDayChange: (day: string, checked: boolean) => void;
    handleSelectChange: (value: any, name: string) => void;
    onPrevious: () => void;
    onNext: () => void;
    errors: Record<string, string>;
    isNextDisabled: boolean;
    allEntities: Entity[];
    haServicesCatalog?: HaServicesCatalog;
    homeSettings?: HomeSettings | null;
}

export const TimeTab: React.FC<TimeTabProps> = ({
    formData,
    handleChange,
    handleTimeChange,
    handleDayChange,
    handleSelectChange,
    onPrevious,
    onNext,
    errors,
    isNextDisabled,
    allEntities,
    haServicesCatalog,
    homeSettings
}) => {
    const isDaily = useMemo(() => DAYS_OF_WEEK.every(d => formData.days.includes(d.key)), [formData.days]);
    const isWeekdaysOnly = useMemo(() => {
        const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri'];
        return weekdays.every(d => formData.days.includes(d)) && !formData.days.includes('sat') && !formData.days.includes('sun');
    }, [formData.days]);
    const isWeekendsOnly = useMemo(() => formData.days.includes('sat') && formData.days.includes('sun') && formData.days.length === 2, [formData.days]);

    const setPresetDays = (preset: 'daily' | 'weekdays' | 'weekends') => {
        if (preset === 'daily') {
            DAYS_OF_WEEK.forEach(d => { if (!formData.days.includes(d.key)) handleDayChange(d.key, true); });
        } else if (preset === 'weekdays') {
            ['mon', 'tue', 'wed', 'thu', 'fri'].forEach(d => { if (!formData.days.includes(d)) handleDayChange(d, true); });
            ['sat', 'sun'].forEach(d => { if (formData.days.includes(d)) handleDayChange(d, false); });
        } else if (preset === 'weekends') {
            ['sat', 'sun'].forEach(d => { if (!formData.days.includes(d)) handleDayChange(d, true); });
            ['mon', 'tue', 'wed', 'thu', 'fri'].forEach(d => { if (formData.days.includes(d)) handleDayChange(d, false); });
        }
    };

    const isOvernightStandard = useMemo(() => {
        if (!formData.start_time || !formData.end_time) return false;
        return formData.end_time <= formData.start_time;
    }, [formData.start_time, formData.end_time]);

    const uniqueSelectedEntities = useMemo(() => Array.from(new Set(formData.entities || [])), [formData.entities]);

    const binarySensors = useMemo(() => (allEntities || []).filter(e => e.entity_id.startsWith('binary_sensor.')), [allEntities]);

    const domainServices = useMemo(() => {
        if (haServicesCatalog?.domains && haServicesCatalog.domains[formData.domain]) {
            return haServicesCatalog.domains[formData.domain];
        }
        return DOMAIN_SERVICES[formData.domain]?.services || [];
    }, [haServicesCatalog, formData.domain]);

    const isStandardMode = !formData.use_choose_mode && !formData.use_dynamic_mode;
    const isChooseMode = !!formData.use_choose_mode && !formData.use_dynamic_mode;
    const isDynamicMode = !!formData.use_dynamic_mode;

    // --- CHOOSE MODE BRANCH HELPERS ---
    const addChooseOption = () => {
        const opts = formData.choose_options || [];
        const newOpt: ChooseOptionItem = {
            id: `opt_${Date.now()}`,
            name: `Option ${opts.length + 1}`,
            start_time: '07:00',
            sun_event: '',
            sun_offset: '+00:00',
            solar_elevation: '',
            entities: formData.entities ? [...formData.entities] : [],
            service: '',
            end_service: '',
            condition_rules: [],
            condition_logic: 'and',
            condition_template: '',
            enable_end_time: false,
            end_time: '21:00',
            end_time_trigger: 'fixed',
            end_sun_event: 'sunset',
            end_sun_offset: '+00:00',
            end_solar_elevation: '',
            calendar_rules: [],
            calendar_logic: 'or',
            enable_condition_workday: false,
            workday_rule_workdays: true,
            workday_rule_weekends: true,
            workday_rule_holidays: true,
            workday_sensor: '',
            enable_otherwise: false,
            otherwise_time: '08:30'
        };
        handleSelectChange([...opts, newOpt], 'choose_options');
    };

    const updateChooseOption = (id: string, field: keyof ChooseOptionItem, val: any) => {
        const opts = (formData.choose_options || []).map(opt => (opt.id === id ? { ...opt, [field]: val } : opt));
        handleSelectChange(opts, 'choose_options');
    };

    const removeChooseOption = (id: string) => {
        const opts = (formData.choose_options || []).filter(opt => opt.id !== id);
        handleSelectChange(opts, 'choose_options');
    };

    const toggleChooseOptionEntity = (optId: string, entityId: string, checked: boolean) => {
        const opts = (formData.choose_options || []).map(opt => {
            if (opt.id === optId) {
                const current = new Set(opt.entities || []);
                if (checked) current.add(entityId);
                else current.delete(entityId);
                return { ...opt, entities: Array.from(current) };
            }
            return opt;
        });
        handleSelectChange(opts, 'choose_options');
    };

    const addBranchCondition = (optId: string, type: 'entity' | 'time_window' = 'entity') => {
        const opts = (formData.choose_options || []).map(opt => {
            if (opt.id === optId) {
                const current = opt.condition_rules || [];
                const newRule: ConditionRuleItem = type === 'time_window'
                    ? { id: `crule_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`, condition_type: 'time_window', start_time: '21:00', end_time: '07:00' }
                    : { id: `crule_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`, condition_type: 'entity', entity_id: '', operator: '==', to_state: 'on', duration_seconds: 0 };
                return { ...opt, condition_rules: [...current, newRule] };
            }
            return opt;
        });
        handleSelectChange(opts, 'choose_options');
    };

    const updateBranchCondition = (optId: string, ruleIdx: number, field: keyof ConditionRuleItem, val: any) => {
        const opts = (formData.choose_options || []).map(opt => {
            if (opt.id === optId) {
                const updated = (opt.condition_rules || []).map((r, idx) => (idx === ruleIdx ? { ...r, [field]: val } : r));
                return { ...opt, condition_rules: updated };
            }
            return opt;
        });
        handleSelectChange(opts, 'choose_options');
    };

    const removeBranchCondition = (optId: string, ruleIdx: number) => {
        const opts = (formData.choose_options || []).map(opt => {
            if (opt.id === optId) {
                const updated = (opt.condition_rules || []).filter((_, idx) => idx !== ruleIdx);
                return { ...opt, condition_rules: updated };
            }
            return opt;
        });
        handleSelectChange(opts, 'choose_options');
    };

    const addBranchCalendarRule = (optId: string) => {
        const opts = (formData.choose_options || []).map(opt => {
            if (opt.id === optId) {
                const existing = opt.calendar_rules || [];
                const newRule: CalendarRuleItem = { id: `cal_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`, entity_id: '', target_state: 'off' };
                return { ...opt, calendar_rules: [...existing, newRule] };
            }
            return opt;
        });
        handleSelectChange(opts, 'choose_options');
    };

    const updateBranchCalendarRule = (optId: string, ruleIdx: number, field: keyof CalendarRuleItem, val: any) => {
        const opts = (formData.choose_options || []).map(opt => {
            if (opt.id === optId) {
                const updated = (opt.calendar_rules || []).map((r, idx) => (idx === ruleIdx ? { ...r, [field]: val } : r));
                return { ...opt, calendar_rules: updated };
            }
            return opt;
        });
        handleSelectChange(opts, 'choose_options');
    };

    const removeBranchCalendarRule = (optId: string, ruleIdx: number) => {
        const opts = (formData.choose_options || []).map(opt => {
            if (opt.id === optId) {
                const updated = (opt.calendar_rules || []).filter((_, idx) => idx !== ruleIdx);
                return { ...opt, calendar_rules: updated };
            }
            return opt;
        });
        handleSelectChange(opts, 'choose_options');
    };

    // --- STANDARD MODE CONDITIONS HELPERS ---
    const addStandardCondition = (type: 'entity' | 'time_window' = 'entity') => {
        const current = formData.condition_rules || [];
        const newRule: ConditionRuleItem = type === 'time_window'
            ? { id: `crule_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`, condition_type: 'time_window', start_time: '21:00', end_time: '07:00' }
            : { id: `crule_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`, condition_type: 'entity', entity_id: '', operator: '==', to_state: 'on', duration_seconds: 0 };
        handleSelectChange([...current, newRule], 'condition_rules');
    };

    const updateStandardCondition = (ruleIdx: number, field: keyof ConditionRuleItem, val: any) => {
        const updated = (formData.condition_rules || []).map((r, idx) => (idx === ruleIdx ? { ...r, [field]: val } : r));
        handleSelectChange(updated, 'condition_rules');
    };

    const removeStandardCondition = (ruleIdx: number) => {
        const updated = (formData.condition_rules || []).filter((_, idx) => idx !== ruleIdx);
        handleSelectChange(updated, 'condition_rules');
    };

    // --- DEVICE TRIGGERS HELPERS ---
    const addDeviceTrigger = () => {
        const trigs = formData.device_triggers || [];
        const newTrig: DeviceTriggerItem = { id: `dev_trig_${Date.now()}`, entity_id: '', operator: '==', to_state: 'on', from_state: '', duration_seconds: 0, entities: [] };
        handleSelectChange([...trigs, newTrig], 'device_triggers');
    };

    const updateDeviceTrigger = (trigIdx: number, field: keyof DeviceTriggerItem, val: any) => {
        const trigs = (formData.device_triggers || []).map((t, idx) => (idx === trigIdx ? { ...t, [field]: val } : t));
        handleSelectChange(trigs, 'device_triggers');
    };

    const removeDeviceTrigger = (trigIdx: number) => {
        const trigs = (formData.device_triggers || []).filter((_, idx) => idx !== trigIdx);
        handleSelectChange(trigs, 'device_triggers');
    };

    // --- GLOBAL CALENDAR HELPERS ---
    const addCalendarRule = () => {
        const rules = formData.calendar_rules || [];
        const newRule: CalendarRuleItem = { id: `cal_${Date.now()}`, entity_id: formData.calendar_entity || '', target_state: 'on' };
        handleSelectChange([...rules, newRule], 'calendar_rules');
    };

    const updateCalendarRule = (ruleIdx: number, field: keyof CalendarRuleItem, val: any) => {
        const rules = (formData.calendar_rules || []).map((r, idx) => (idx === ruleIdx ? { ...r, [field]: val } : r));
        handleSelectChange(rules, 'calendar_rules');
    };

    const removeCalendarRule = (ruleIdx: number) => {
        const rules = (formData.calendar_rules || []).filter((_, idx) => idx !== ruleIdx);
        handleSelectChange(rules, 'calendar_rules');
    };

    return (
        <div className="pf-v5-u-p-lg">
            <Form>
                <Grid hasGutter md={6}>
                    {/* Compact Schedule Type Summary Banner (changed on Tab 1) */}
                    <GridItem span={12}>
                        <Flex
                            justifyContent={{ default: 'justifyContentSpaceBetween' }}
                            alignItems={{ default: 'alignItemsCenter' }}
                            style={{ padding: '0.5rem 0.85rem', borderRadius: '6px', backgroundColor: '#1E293B', border: '1px solid var(--pf-v5-global--BorderColor--100)' }}
                        >
                            <FlexItem>
                                <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                    <FlexItem><CodeBranchIcon style={{ color: '#38BDF8' }} /></FlexItem>
                                    <FlexItem>
                                        <span style={{ fontSize: '13px' }}>
                                            Schedule Type:{' '}
                                            <b>
                                                {isDynamicMode ? '🎚️ Adaptive' : isChooseMode ? '🔀 Multi-Branch' : '🕒 Standard'}
                                            </b>
                                        </span>
                                    </FlexItem>
                                </Flex>
                            </FlexItem>
                            <FlexItem>
                                <Button variant="link" isInline onClick={onPrevious} style={{ fontSize: '12px' }}>
                                    Change on Tab 1
                                </Button>
                            </FlexItem>
                        </Flex>
                    </GridItem>

                    {/* --- STRATEGY 3: DYNAMIC / ADAPTIVE CONTROL PANEL --- */}
                    {isDynamicMode && (
                        <GridItem span={12}>
                            <DynamicControlPanel
                                config={formData.dynamic_config}
                                domain={formData.domain}
                                endService={formData.end_service}
                                onChange={(nextCfg) => handleSelectChange(nextCfg, 'dynamic_config')}
                                onEndServiceChange={(val) => handleSelectChange(val, 'end_service')}
                                allEntities={allEntities}
                                haServicesCatalog={haServicesCatalog}
                                homeSettings={homeSettings}
                            />
                        </GridItem>
                    )}

                    {/* --- UNIFIED ACTIVE TRIGGERS BAR (Standard & Choose Modes) --- */}
                    {!isDynamicMode && (
                        <GridItem span={12}>
                            <FormGroup label="Active Trigger Listeners (Select what wakes this schedule up)" fieldId="active-triggers-group">
                                <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                    {isStandardMode && (
                                        <>
                                            <FlexItem>
                                                <Checkbox
                                                    id="trigger-time-active"
                                                    name="trigger_time_active"
                                                    label="🕒 Specific Time Range"
                                                    isChecked={formData.trigger_time_active}
                                                    onChange={(_e, val) => handleSelectChange(val, 'trigger_time_active')}
                                                />
                                            </FlexItem>
                                            <FlexItem>
                                                <Checkbox
                                                    id="trigger-sun-active"
                                                    name="trigger_sun_active"
                                                    label="☀️ Sun Event (Sunrise / Sunset / Angle)"
                                                    isChecked={formData.trigger_sun_active}
                                                    onChange={(_e, val) => handleSelectChange(val, 'trigger_sun_active')}
                                                />
                                            </FlexItem>
                                        </>
                                    )}
                                    <FlexItem>
                                        <Checkbox
                                            id="trigger-device-active"
                                            name="trigger_device_active"
                                            label="⚡ Device State / Sensor Triggers"
                                            isChecked={formData.trigger_device_active}
                                            onChange={(_e, val) => handleSelectChange(val, 'trigger_device_active')}
                                        />
                                    </FlexItem>
                                    <FlexItem>
                                        <Checkbox
                                            id="trigger-custom-active"
                                            name="trigger_custom_active"
                                            label="📡 Custom HA Event (e.g. homeassistant_start, zha_event)"
                                            isChecked={formData.trigger_custom_active}
                                            onChange={(_e, val) => handleSelectChange(val, 'trigger_custom_active')}
                                        />
                                    </FlexItem>
                                    {isStandardMode && (
                                        <FlexItem>
                                            <Checkbox
                                                id="trigger-interval-active"
                                                name="trigger_interval_active"
                                                label="⏱️ Polling Interval (/30s)"
                                                isChecked={formData.trigger_interval_active}
                                                onChange={(_e, val) => handleSelectChange(val, 'trigger_interval_active')}
                                            />
                                        </FlexItem>
                                    )}
                                </Flex>
                                {errors.triggers && (
                                    <FormHelperText><HelperText><HelperTextItem variant="error">{errors.triggers}</HelperTextItem></HelperText></FormHelperText>
                                )}
                            </FormGroup>
                        </GridItem>
                    )}

                    {/* Standard Mode Time Picker */}
                    {isStandardMode && formData.trigger_time_active && (
                        <GridItem span={12} lg={6}>
                            <FormGroup label="Primary Start Time" isRequired fieldId="start-time-picker">
                                <TimePicker
                                    id="start-time-picker"
                                    time={formData.start_time}
                                    onChange={(_e, time) => handleTimeChange(time, 'start_time')}
                                    is24Hour
                                />
                            </FormGroup>
                        </GridItem>
                    )}

                    {/* Standard Mode Sun Event & Solar Elevation Picker */}
                    {isStandardMode && formData.trigger_sun_active && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                                <CardHeader><b>☀️ Sun Event & Solar Elevation Configuration</b></CardHeader>
                                <CardBody>
                                    <Grid hasGutter md={6}>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Sun Event" fieldId="sun-event-select">
                                                <FormSelect
                                                    id="sun-event-select"
                                                    name="sun_event"
                                                    value={formData.sun_event || ''}
                                                    onChange={(_e, val) => handleSelectChange(val, 'sun_event')}
                                                >
                                                    <FormSelectOption value="" label="-- Select Sun Event --" />
                                                    <FormSelectOption value="sunrise" label="☀️ Sunrise" />
                                                    <FormSelectOption value="sunset" label="🌙 Sunset" />
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Offset (Minutes)" fieldId="sun-offset-min">
                                                <Flex spaceItems={{ default: 'spaceItemsXs' }}>
                                                    <FlexItem>
                                                        <FormSelect
                                                            value={formData.sun_offset_sign || '+'}
                                                            onChange={(_e, val) => handleSelectChange(val, 'sun_offset_sign')}
                                                        >
                                                            <FormSelectOption value="+" label="+" />
                                                            <FormSelectOption value="-" label="-" />
                                                        </FormSelect>
                                                    </FlexItem>
                                                    <FlexItem grow={{ default: 'grow' }}>
                                                        <NumberInput
                                                            value={formatNumberValue(formData.sun_offset_minutes ?? 0)}
                                                            min={0}
                                                            max={300}
                                                            onMinus={() => handleSelectChange(Math.max(0, Number(formData.sun_offset_minutes || 0) - 5), 'sun_offset_minutes')}
                                                            onPlus={() => handleSelectChange(Number(formData.sun_offset_minutes || 0) + 5, 'sun_offset_minutes')}
                                                            onChange={(e) => handleSelectChange(Number(e.currentTarget.value) || 0, 'sun_offset_minutes')}
                                                            widthChars={3}
                                                        />
                                                    </FlexItem>
                                                </Flex>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Solar Elevation Angle (° - Optional)" fieldId="sun-elevation-deg">
                                                <NumberInput
                                                    id="sun-elevation-deg"
                                                    value={formatNumberValue(formData.solar_elevation)}
                                                    min={-90}
                                                    max={90}
                                                    onMinus={() => handleSelectChange(Number(formData.solar_elevation || 0) - 1, 'solar_elevation')}
                                                    onPlus={() => handleSelectChange(Number(formData.solar_elevation || 0) + 1, 'solar_elevation')}
                                                    onChange={(e) => handleSelectChange(e.currentTarget.value === '' ? '' : Number(e.currentTarget.value), 'solar_elevation')}
                                                    widthChars={4}
                                                />
                                                <FormHelperText>
                                                    <HelperText><HelperTextItem>e.g. 0° horizon, -6° civil dusk, 10° angle.</HelperTextItem></HelperText>
                                                </FormHelperText>
                                            </FormGroup>
                                        </GridItem>
                                    </Grid>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* Standard Mode Polling Interval */}
                    {isStandardMode && formData.trigger_interval_active && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)' }}>
                                <CardHeader><b>⏱️ Interval Polling Configuration</b></CardHeader>
                                <CardBody>
                                    <FormGroup label="Polling Interval (Seconds)" fieldId="interval-seconds">
                                        <NumberInput
                                            id="interval-seconds"
                                            value={formatNumberValue(formData.interval_seconds || 30)}
                                            min={5}
                                            max={86400}
                                            onMinus={() => handleSelectChange(Math.max(5, (Number(formData.interval_seconds) || 30) - 5), 'interval_seconds')}
                                            onPlus={() => handleSelectChange((Number(formData.interval_seconds) || 30) + 5, 'interval_seconds')}
                                            onChange={(e) => handleSelectChange(Math.max(5, Number(e.currentTarget.value) || 30), 'interval_seconds')}
                                            widthChars={5}
                                        />
                                    </FormGroup>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* Custom HA Event Trigger Block */}
                    {!isDynamicMode && formData.trigger_custom_active && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                                <CardHeader><b>📡 Custom Home Assistant Event Trigger</b></CardHeader>
                                <CardBody>
                                    <Grid hasGutter md={6}>
                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Event Name (event_type)" isRequired fieldId="custom-event-type">
                                                <TextInput
                                                    id="custom-event-type"
                                                    name="event_type"
                                                    value={formData.event_type || ''}
                                                    onChange={(_e, val) => handleChange(val, _e as any)}
                                                    placeholder="e.g. homeassistant_start, tag_scanned, zha_event"
                                                />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Event Data Filter (Optional JSON)" fieldId="custom-event-filter">
                                                <TextInput
                                                    id="custom-event-filter"
                                                    name="event_data_filter"
                                                    value={formData.event_data_filter || ''}
                                                    onChange={(_e, val) => handleChange(val, _e as any)}
                                                    placeholder='e.g. {"command": "toggle"}'
                                                />
                                            </FormGroup>
                                        </GridItem>
                                    </Grid>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* --- DEVICE TRIGGERS BUILDER (Now with nowrap alignment!) --- */}
                    {!isDynamicMode && formData.trigger_device_active && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                                <CardHeader>
                                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                        <FlexItem><b>⚡ Device State & Sensor Triggers</b></FlexItem>
                                        <FlexItem>
                                            <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                <FlexItem><span style={{ fontSize: '13px' }}>Match:</span></FlexItem>
                                                <FlexItem>
                                                    <FormSelect
                                                        value={formData.device_trigger_logic || 'or'}
                                                        onChange={(_e, val) => handleSelectChange(val, 'device_trigger_logic')}
                                                    >
                                                        <FormSelectOption value="or" label="ANY trigger matches (OR)" />
                                                        <FormSelectOption value="and" label="ALL triggers match (AND)" />
                                                    </FormSelect>
                                                </FlexItem>
                                            </Flex>
                                        </FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    {(formData.device_triggers || []).map((trig, tIdx) => (
                                        <Grid hasGutter md={6} key={trig.id || `dev_trig_${tIdx}`} className="pf-v5-u-mb-sm">
                                            <GridItem span={12} lg={3}>
                                                <FormGroup label={`Trigger Entity ${tIdx + 1}`} fieldId={`dev-trig-ent-${tIdx}`}>
                                                    <SearchableEntitySelect
                                                        value={trig.entity_id}
                                                        onChange={(val) => updateDeviceTrigger(tIdx, 'entity_id', val)}
                                                        entities={allEntities}
                                                        placeholder="Select sensor/device..."
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={2}>
                                                <FormGroup label="From State (Opt)" fieldId={`dev-trig-from-${tIdx}`}>
                                                    <TextInput
                                                        id={`dev-trig-from-${tIdx}`}
                                                        value={trig.from_state || ''}
                                                        onChange={(_e, val) => updateDeviceTrigger(tIdx, 'from_state', val)}
                                                        placeholder="Any (e.g. off)"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={2}>
                                                <FormGroup label="Condition" fieldId={`dev-trig-op-${tIdx}`}>
                                                    <FormSelect
                                                        value={trig.operator || '=='}
                                                        onChange={(_e, val) => updateDeviceTrigger(tIdx, 'operator', val)}
                                                    >
                                                        <FormSelectOption value="==" label="Is (==)" />
                                                        <FormSelectOption value="!=" label="Not (!=)" />
                                                        <FormSelectOption value="<" label="Below (<)" />
                                                        <FormSelectOption value=">" label="Above (>)" />
                                                    </FormSelect>
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={2}>
                                                <FormGroup label="To State / Value" fieldId={`dev-trig-val-${tIdx}`}>
                                                    <TextInput
                                                        id={`dev-trig-val-${tIdx}`}
                                                        value={trig.to_state}
                                                        onChange={(_e, val) => updateDeviceTrigger(tIdx, 'to_state', val)}
                                                        placeholder="on, Armed Away, 1.4"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={3}>
                                                <FormGroup label="Hold For (Sec)" fieldId={`dev-trig-hold-${tIdx}`}>
                                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'nowrap' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                        <FlexItem grow={{ default: 'grow' }}>
                                                            <NumberInput
                                                                value={formatNumberValue(trig.duration_seconds || 0)}
                                                                min={0}
                                                                max={3600}
                                                                onMinus={() => updateDeviceTrigger(tIdx, 'duration_seconds', Math.max(0, Number(trig.duration_seconds || 0) - 5))}
                                                                onPlus={() => updateDeviceTrigger(tIdx, 'duration_seconds', Number(trig.duration_seconds || 0) + 5)}
                                                                onChange={(e) => updateDeviceTrigger(tIdx, 'duration_seconds', Number(e.currentTarget.value) || 0)}
                                                                widthChars={4}
                                                            />
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Button variant="plain" aria-label="Remove trigger" onClick={() => removeDeviceTrigger(tIdx)} isDisabled={(formData.device_triggers || []).length <= 1}>
                                                                <TimesIcon />
                                                            </Button>
                                                        </FlexItem>
                                                    </Flex>
                                                </FormGroup>
                                            </GridItem>
                                        </Grid>
                                    ))}
                                    <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addDeviceTrigger}>
                                        + Add Another Device Trigger
                                    </Button>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* --- EXECUTION CONDITIONS (Shared by Standard Mode & Dynamic Mode!) --- */}
                    {!isChooseMode && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid #38BDF8', backgroundColor: '#1E293B' }}>
                                <CardHeader>
                                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                        <FlexItem>
                                            <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                                <FlexItem><FilterIcon style={{ color: '#38BDF8' }} /></FlexItem>
                                                <FlexItem><b>Additional Execution Conditions (Optional Gates)</b></FlexItem>
                                            </Flex>
                                        </FlexItem>
                                        <FlexItem>
                                            <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                <FlexItem><span style={{ fontSize: '13px' }}>Logic:</span></FlexItem>
                                                <FlexItem>
                                                    <FormSelect
                                                        value={formData.condition_logic || 'and'}
                                                        onChange={(_e, val) => handleSelectChange(val, 'condition_logic')}
                                                    >
                                                        <FormSelectOption value="and" label="Match ALL Conditions (AND)" />
                                                        <FormSelectOption value="or" label="Match ANY Condition (OR)" />
                                                    </FormSelect>
                                                </FlexItem>
                                            </Flex>
                                        </FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    {(formData.condition_rules || []).map((cond, cIdx) => (
                                        <Grid hasGutter md={6} key={cond.id || `std_cond_${cIdx}`} className="pf-v5-u-mb-sm">
                                            {cond.condition_type === 'time_window' ? (
                                                <>
                                                    <GridItem span={12} lg={4}>
                                                        <FormGroup label={`Condition ${cIdx + 1}: 🕒 Time Window`} fieldId={`cond-tw-label-${cIdx}`}>
                                                            <span style={{ fontSize: '13px', color: '#38BDF8', fontWeight: 'bold' }}>Current Time Is Between:</span>
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={3}>
                                                        <FormGroup label="Start Time" fieldId={`cond-tw-start-${cIdx}`}>
                                                            <TimePicker
                                                                time={cond.start_time || '21:00'}
                                                                onChange={(_e, t) => updateStandardCondition(cIdx, 'start_time', t)}
                                                                is24Hour
                                                            />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={4}>
                                                        <FormGroup label="End Time" fieldId={`cond-tw-end-${cIdx}`}>
                                                            <TimePicker
                                                                time={cond.end_time || '07:00'}
                                                                onChange={(_e, t) => updateStandardCondition(cIdx, 'end_time', t)}
                                                                is24Hour
                                                            />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={1}>
                                                        <FormGroup label=" " fieldId={`cond-del-${cIdx}`}>
                                                            <Button variant="plain" onClick={() => removeStandardCondition(cIdx)}><TimesIcon /></Button>
                                                        </FormGroup>
                                                    </GridItem>
                                                </>
                                            ) : (
                                                <>
                                                    <GridItem span={12} lg={5}>
                                                        <FormGroup label={`Condition ${cIdx + 1}`} fieldId={`cond-ent-${cIdx}`}>
                                                            <SearchableEntitySelect
                                                                value={cond.entity_id || ''}
                                                                onChange={(val) => updateStandardCondition(cIdx, 'entity_id', val)}
                                                                entities={allEntities}
                                                                placeholder="Select sensor or state entity..."
                                                            />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={2}>
                                                        <FormGroup label="Operator" fieldId={`cond-op-${cIdx}`}>
                                                            <FormSelect
                                                                value={cond.operator || '=='}
                                                                onChange={(_e, val) => updateStandardCondition(cIdx, 'operator', val)}
                                                            >
                                                                <FormSelectOption value="==" label="Is (==)" />
                                                                <FormSelectOption value="!=" label="Is Not (!=)" />
                                                                <FormSelectOption value="<" label="Below (<)" />
                                                                <FormSelectOption value=">" label="Above (>)" />
                                                            </FormSelect>
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={3}>
                                                        <FormGroup label="Target State / Value" fieldId={`cond-val-${cIdx}`}>
                                                            <TextInput
                                                                id={`cond-val-${cIdx}`}
                                                                value={cond.to_state || ''}
                                                                onChange={(_e, val) => updateStandardCondition(cIdx, 'to_state', val)}
                                                                placeholder="e.g. on, home, 20"
                                                            />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={2}>
                                                        <FormGroup label="Hold (Sec)" fieldId={`cond-hold-${cIdx}`}>
                                                            <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'nowrap' }}>
                                                                <FlexItem grow={{ default: 'grow' }}>
                                                                    <NumberInput
                                                                        value={formatNumberValue(cond.duration_seconds || 0)}
                                                                        min={0}
                                                                        max={3600}
                                                                        onMinus={() => updateStandardCondition(cIdx, 'duration_seconds', Math.max(0, Number(cond.duration_seconds || 0) - 5))}
                                                                        onPlus={() => updateStandardCondition(cIdx, 'duration_seconds', Number(cond.duration_seconds || 0) + 5)}
                                                                        onChange={(e) => updateStandardCondition(cIdx, 'duration_seconds', Number(e.currentTarget.value) || 0)}
                                                                        widthChars={3}
                                                                    />
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <Button variant="plain" aria-label="Remove condition" onClick={() => removeStandardCondition(cIdx)}>
                                                                        <TimesIcon />
                                                                    </Button>
                                                                </FlexItem>
                                                            </Flex>
                                                        </FormGroup>
                                                    </GridItem>
                                                </>
                                            )}
                                        </Grid>
                                    ))}

                                    <Flex spaceItems={{ default: 'spaceItemsMd' }} className="pf-v5-u-mb-md">
                                        <FlexItem>
                                            <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={() => addStandardCondition('entity')}>
                                                + Add Sensor Condition Rule
                                            </Button>
                                        </FlexItem>
                                        <FlexItem>
                                            <Button variant="link" icon={<ClockIcon />} isInline onClick={() => addStandardCondition('time_window')}>
                                                + Add Time Window (Between)
                                            </Button>
                                        </FlexItem>
                                    </Flex>

                                    <FormGroup label="Optional Jinja2 Template Condition (Advanced)" fieldId="cond-template-std">
                                        <TextArea
                                            id="cond-template-std"
                                            name="condition"
                                            value={formData.condition || ''}
                                            onChange={(_event, value) => handleChange(value, _event as any)}
                                            rows={2}
                                            placeholder="e.g. {{ states('sensor.outside_temp') | float < 10 }}"
                                        />
                                    </FormGroup>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* Standard Mode End Time Action & Auto-Off Delay */}
                    {isStandardMode && (
                        <>
                            <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>
                            <GridItem span={12} lg={6}>
                                <Checkbox
                                    id="enable-end-time"
                                    name="enable_end_time"
                                    label="🛑 Enable Scheduled End Time Action (Turn Off / Close Cover)"
                                    isChecked={formData.enable_end_time}
                                    onChange={(_event, checked) => handleSelectChange(checked, 'enable_end_time')}
                                />
                            </GridItem>

                            <GridItem span={12} lg={6}>
                                <FormGroup label="⏱️ Auto-Off Delay (Seconds after trigger — Optional)" fieldId="auto-off-delay-input">
                                    <NumberInput
                                        id="auto-off-delay-input"
                                        value={formatNumberValue(formData.auto_off_delay ?? 0)}
                                        min={0}
                                        max={86400}
                                        onMinus={() => handleSelectChange(Math.max(0, Number(formData.auto_off_delay || 0) - 10), 'auto_off_delay')}
                                        onPlus={() => handleSelectChange(Number(formData.auto_off_delay || 0) + 10, 'auto_off_delay')}
                                        onChange={(e) => handleSelectChange(Math.max(0, Number(e.currentTarget.value) || 0), 'auto_off_delay')}
                                        widthChars={5}
                                    />
                                    <FormHelperText>
                                        <HelperText><HelperTextItem>Runs the opposite/end action X seconds after starting (e.g. 30s or 60s for motion lights). 0 = disabled.</HelperTextItem></HelperText>
                                    </FormHelperText>
                                </FormGroup>
                            </GridItem>

                            {formData.enable_end_time && (
                                <GridItem span={12}>
                                    <Card isFlat style={{ backgroundColor: '#1E1E1E', border: '1px solid var(--pf-v5-global--BorderColor--100)', padding: '12px' }}>
                                        <Grid hasGutter md={6}>
                                            <GridItem span={12} lg={7}>
                                                <Flex spaceItems={{ default: 'spaceItemsLg' }} alignItems={{ default: 'alignItemsCenter' }} flexWrap={{ default: 'wrap' }}>
                                                    <FlexItem>
                                                        <Radio
                                                            id="end-trigger-fixed"
                                                            name="end_time_trigger"
                                                            label="Fixed Clock Time"
                                                            isChecked={formData.end_time_trigger !== 'sun'}
                                                            onChange={() => handleSelectChange('fixed', 'end_time_trigger')}
                                                        />
                                                    </FlexItem>
                                                    <FlexItem>
                                                        <Radio
                                                            id="end-trigger-sun"
                                                            name="end_time_trigger"
                                                            label="Sun Event (Sunset / Sunrise / Angle)"
                                                            isChecked={formData.end_time_trigger === 'sun'}
                                                            onChange={() => handleSelectChange('sun', 'end_time_trigger')}
                                                        />
                                                    </FlexItem>

                                                    {formData.end_time_trigger !== 'sun' ? (
                                                        <FlexItem>
                                                            <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                                                <FlexItem>
                                                                    <TimePicker
                                                                        time={formData.end_time || '17:00'}
                                                                        onChange={(_e, t) => handleTimeChange(t, 'end_time')}
                                                                        is24Hour
                                                                    />
                                                                </FlexItem>
                                                                {isOvernightStandard && (
                                                                    <FlexItem>
                                                                        <Label color="blue" isCompact icon={<ClockIcon />}>
                                                                            Overnight (+1 day)
                                                                        </Label>
                                                                    </FlexItem>
                                                                )}
                                                            </Flex>
                                                        </FlexItem>
                                                    ) : (
                                                        <FlexItem>
                                                            <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                                <FlexItem>
                                                                    <FormSelect
                                                                        value={formData.end_sun_event || 'sunset'}
                                                                        onChange={(_e, val) => handleSelectChange(val, 'end_sun_event')}
                                                                    >
                                                                        <FormSelectOption value="sunset" label="🌙 Sunset" />
                                                                        <FormSelectOption value="sunrise" label="☀️ Sunrise" />
                                                                    </FormSelect>
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <FormSelect
                                                                        value={formData.end_sun_offset_sign || '+'}
                                                                        onChange={(_e, val) => handleSelectChange(val, 'end_sun_offset_sign')}
                                                                    >
                                                                        <FormSelectOption value="+" label="+" />
                                                                        <FormSelectOption value="-" label="-" />
                                                                    </FormSelect>
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <NumberInput
                                                                        value={formatNumberValue(formData.end_sun_offset_minutes ?? 0)}
                                                                        min={0}
                                                                        max={300}
                                                                        onMinus={() => handleSelectChange(Math.max(0, Number(formData.end_sun_offset_minutes || 0) - 5), 'end_sun_offset_minutes')}
                                                                        onPlus={() => handleSelectChange(Number(formData.end_sun_offset_minutes || 0) + 5, 'end_sun_offset_minutes')}
                                                                        onChange={(e) => handleSelectChange(Number(e.currentTarget.value) || 0, 'end_sun_offset_minutes')}
                                                                        widthChars={3}
                                                                    />
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <NumberInput
                                                                        value={formatNumberValue(formData.end_solar_elevation)}
                                                                        min={-90}
                                                                        max={90}
                                                                        onMinus={() => handleSelectChange(Number(formData.end_solar_elevation || 0) - 1, 'end_solar_elevation')}
                                                                        onPlus={() => handleSelectChange(Number(formData.end_solar_elevation || 0) + 1, 'end_solar_elevation')}
                                                                        onChange={(e) => handleSelectChange(e.currentTarget.value === '' ? '' : Number(e.currentTarget.value), 'end_solar_elevation')}
                                                                        widthChars={3}
                                                                    />
                                                                </FlexItem>
                                                            </Flex>
                                                        </FlexItem>
                                                    )}
                                                </Flex>
                                            </GridItem>
                                            <GridItem span={12} lg={5}>
                                                <FormGroup label="End Action Override (Optional)" fieldId="std-end-service">
                                                    <FormSelect
                                                        id="std-end-service"
                                                        value={formData.end_service || ''}
                                                        onChange={(_e, val) => handleSelectChange(val, 'end_service')}
                                                    >
                                                        <FormSelectOption value="" label="-- Automatic Opposite Action --" />
                                                        {domainServices.map((s: any) => (
                                                            <FormSelectOption key={s.value} value={s.value} label={s.label} />
                                                        ))}
                                                    </FormSelect>
                                                </FormGroup>
                                            </GridItem>
                                        </Grid>
                                    </Card>
                                </GridItem>
                            )}
                        </>
                    )}

                    {/* --- CHOOSE MODE OPTIONS BUILDER --- */}
                    {isChooseMode && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid #38BDF8', backgroundColor: '#1E1E1E' }}>
                                <CardHeader>
                                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                        <FlexItem><b>🔀 Choose Mode Rule Branches ({formData.choose_options?.length || 0})</b></FlexItem>
                                        <FlexItem><Button variant="secondary" icon={<PlusCircleIcon />} size="sm" onClick={addChooseOption}>Add Branch</Button></FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    {(formData.choose_options || []).map((opt, idx) => {
                                        const startOffset = parseOffsetParts(opt.sun_offset);
                                        const endOffset = parseOffsetParts(opt.end_sun_offset);
                                        const hasBranchCalendars = Boolean(opt.calendar_rules && opt.calendar_rules.length > 0);
                                        const hasBranchWorkday = opt.enable_condition_workday !== undefined
                                            ? Boolean(opt.enable_condition_workday)
                                            : Boolean(opt.workday_rule_workdays === false || opt.workday_rule_weekends === false || opt.workday_rule_holidays === false);
                                        const isOvernightBranch = opt.enable_end_time && opt.end_time && opt.start_time && opt.end_time <= opt.start_time;

                                        const branchTriggerMode: 'time' | 'sun' | 'event_only' = opt.sun_event
                                            ? 'sun'
                                            : (opt.start_time !== undefined && opt.start_time !== '' && opt.start_time !== null)
                                                ? 'time'
                                                : 'event_only';

                                        return (
                                            <Card isFlat key={opt.id || `opt_${idx}`} style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', marginBottom: '16px', backgroundColor: '#262626' }}>
                                                <CardHeader>
                                                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                        <FlexItem><b>Branch #{idx + 1}: {opt.name}</b></FlexItem>
                                                        <FlexItem><Button variant="plain" size="sm" aria-label="Remove option" onClick={() => removeChooseOption(opt.id)}><TimesIcon /></Button></FlexItem>
                                                    </Flex>
                                                </CardHeader>
                                                <CardBody>
                                                    <Grid hasGutter md={6}>
                                                        <GridItem span={12} lg={4}>
                                                            <FormGroup label="Branch Label" fieldId={`opt-name-${idx}`}>
                                                                <TextInput value={opt.name} onChange={(_e, val) => updateChooseOption(opt.id, 'name', val)} />
                                                            </FormGroup>
                                                        </GridItem>
                                                        
                                                        <GridItem span={12} lg={4}>
                                                            <FormGroup label="Start Action Override (Optional)" fieldId={`opt-service-${idx}`}>
                                                                <FormSelect
                                                                    id={`opt-service-${idx}`}
                                                                    value={opt.service || ''}
                                                                    onChange={(_e, val) => updateChooseOption(opt.id, 'service', val)}
                                                                >
                                                                    <FormSelectOption value="" label={`-- Inherit Master (${formData.service || 'Default'}) --`} />
                                                                    {domainServices.map((s: any) => (
                                                                        <FormSelectOption key={s.value} value={s.value} label={s.label} />
                                                                    ))}
                                                                </FormSelect>
                                                            </FormGroup>
                                                        </GridItem>

                                                        <GridItem span={12} lg={4}>
                                                            <FormGroup label="Branch Trigger Mode" fieldId={`opt-trigger-mode-${idx}`}>
                                                                <FormSelect
                                                                    id={`opt-trigger-mode-${idx}`}
                                                                    value={branchTriggerMode}
                                                                    onChange={(_e, val) => {
                                                                        if (val === 'event_only') {
                                                                            const opts = (formData.choose_options || []).map(o => o.id === opt.id ? { ...o, start_time: '', sun_event: '' } : o);
                                                                            handleSelectChange(opts, 'choose_options');
                                                                        } else if (val === 'time') {
                                                                            const opts = (formData.choose_options || []).map(o => o.id === opt.id ? { ...o, start_time: o.start_time || '07:00', sun_event: '' } : o);
                                                                            handleSelectChange(opts, 'choose_options');
                                                                        } else if (val === 'sun') {
                                                                            const opts = (formData.choose_options || []).map(o => o.id === opt.id ? { ...o, start_time: '', sun_event: 'sunrise' } : o);
                                                                            handleSelectChange(opts, 'choose_options');
                                                                        }
                                                                    }}
                                                                >
                                                                    <FormSelectOption value="time" label="🕒 Fixed Clock Time" />
                                                                    <FormSelectOption value="sun" label="☀️ Astronomical Sun Event" />
                                                                    <FormSelectOption value="event_only" label="⚡ Event / Sensor Only (No Clock Alarm)" />
                                                                </FormSelect>
                                                            </FormGroup>
                                                        </GridItem>

                                                        {branchTriggerMode === 'event_only' && (
                                                            <GridItem span={12}>
                                                                <div style={{ padding: '8px 12px', backgroundColor: 'rgba(56, 189, 248, 0.1)', border: '1px solid #38BDF8', borderRadius: '4px', fontSize: '12px', color: '#38BDF8' }}>
                                                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                                                        <FlexItem><BoltIcon /></FlexItem>
                                                                        <FlexItem>
                                                                            <b>Event / Sensor Trigger Only:</b> This branch has no scheduled clock alarm. It will only execute when a device trigger fires or when manually triggered.
                                                                        </FlexItem>
                                                                    </Flex>
                                                                </div>
                                                            </GridItem>
                                                        )}

                                                        {branchTriggerMode === 'time' && (
                                                            <GridItem span={12} lg={4}>
                                                                <FormGroup label="Start Time (Fixed)" fieldId={`opt-time-${idx}`}>
                                                                    <TimePicker 
                                                                        time={opt.start_time || '07:00'} 
                                                                        onChange={(_e, t) => updateChooseOption(opt.id, 'start_time', t)} 
                                                                        is24Hour 
                                                                    />
                                                                </FormGroup>
                                                            </GridItem>
                                                        )}

                                                        {branchTriggerMode === 'sun' && (
                                                            <>
                                                                <GridItem span={12} lg={4}>
                                                                    <FormGroup label="Sun Event" fieldId={`opt-sun-${idx}`}>
                                                                        <FormSelect value={opt.sun_event || 'sunrise'} onChange={(_e, val) => updateChooseOption(opt.id, 'sun_event', val)}>
                                                                            <FormSelectOption value="sunrise" label="☀️ Sunrise" />
                                                                            <FormSelectOption value="sunset" label="🌙 Sunset" />
                                                                        </FormSelect>
                                                                    </FormGroup>
                                                                </GridItem>
                                                                <GridItem span={12} lg={4}>
                                                                    <FormGroup label="Sun Offset (Mins)" fieldId={`opt-sun-off-${idx}`}>
                                                                        <Flex spaceItems={{ default: 'spaceItemsXs' }}>
                                                                            <FlexItem>
                                                                                <FormSelect
                                                                                    value={startOffset.sign}
                                                                                    onChange={(_e, sVal) => updateChooseOption(opt.id, 'sun_offset', buildOffsetStr(sVal as '+' | '-', startOffset.minutes))}
                                                                                >
                                                                                    <FormSelectOption value="+" label="+" />
                                                                                    <FormSelectOption value="-" label="-" />
                                                                                </FormSelect>
                                                                            </FlexItem>
                                                                            <FlexItem grow={{ default: 'grow' }}>
                                                                                <NumberInput
                                                                                    value={formatNumberValue(startOffset.minutes)}
                                                                                    min={0}
                                                                                    max={300}
                                                                                    onMinus={() => updateChooseOption(opt.id, 'sun_offset', buildOffsetStr(startOffset.sign, Math.max(0, startOffset.minutes - 5)))}
                                                                                    onPlus={() => updateChooseOption(opt.id, 'sun_offset', buildOffsetStr(startOffset.sign, startOffset.minutes + 5))}
                                                                                    onChange={(e) => updateChooseOption(opt.id, 'sun_offset', buildOffsetStr(startOffset.sign, Number(e.currentTarget.value) || 0))}
                                                                                    widthChars={3}
                                                                                />
                                                                            </FlexItem>
                                                                        </Flex>
                                                                    </FormGroup>
                                                                </GridItem>
                                                                <GridItem span={12} lg={4}>
                                                                    <FormGroup label="Solar Angle (°)" fieldId={`opt-sun-elev-${idx}`}>
                                                                        <NumberInput
                                                                            value={formatNumberValue(opt.solar_elevation)}
                                                                            min={-90}
                                                                            max={90}
                                                                            onMinus={() => updateChooseOption(opt.id, 'solar_elevation', Number(opt.solar_elevation || 0) - 1)}
                                                                            onPlus={() => updateChooseOption(opt.id, 'solar_elevation', Number(opt.solar_elevation || 0) + 1)}
                                                                            onChange={(e) => updateChooseOption(opt.id, 'solar_elevation', e.currentTarget.value === '' ? '' : Number(e.currentTarget.value))}
                                                                            widthChars={3}
                                                                        />
                                                                    </FormGroup>
                                                                </GridItem>
                                                            </>
                                                        )}

                                                        {uniqueSelectedEntities.length > 0 && (
                                                            <GridItem span={12}>
                                                                <FormGroup label="Target Entities for this Branch" fieldId={`opt-ents-${idx}`}>
                                                                    <Flex spaceItems={{ default: 'spaceItemsMd' }} flexWrap={{ default: 'wrap' }}>
                                                                        {uniqueSelectedEntities.map(entId => {
                                                                            const isChecked = (opt.entities || []).includes(entId);
                                                                            const friendly = (allEntities || []).find(e => e.entity_id === entId)?.attributes?.friendly_name || entId;
                                                                            return (
                                                                                <FlexItem key={entId}>
                                                                                    <Checkbox
                                                                                        id={`opt-${idx}-ent-${entId}`}
                                                                                        label={friendly}
                                                                                        isChecked={isChecked}
                                                                                        onChange={(_e, checked) => toggleChooseOptionEntity(opt.id, entId, checked)}
                                                                                    />
                                                                                </FlexItem>
                                                                            );
                                                                        })}
                                                                    </Flex>
                                                                </FormGroup>
                                                            </GridItem>
                                                        )}

                                                        <GridItem span={12}>
                                                            <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #38BDF8', padding: '12px' }}>
                                                                <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-xs">
                                                                    <FlexItem>
                                                                        <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                                                            <FlexItem><FilterIcon style={{ color: '#38BDF8' }} /></FlexItem>
                                                                            <FlexItem><b>Branch Conditions (Must be true for this branch)</b></FlexItem>
                                                                        </Flex>
                                                                    </FlexItem>
                                                                    <FlexItem>
                                                                        <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                                            <FlexItem><span style={{ fontSize: '12px' }}>Logic:</span></FlexItem>
                                                                            <FlexItem>
                                                                                <FormSelect
                                                                                    value={opt.condition_logic || 'and'}
                                                                                    onChange={(_e, val) => updateChooseOption(opt.id, 'condition_logic', val)}
                                                                                >
                                                                                    <FormSelectOption value="and" label="Match ALL (AND)" />
                                                                                    <FormSelectOption value="or" label="Match ANY (OR)" />
                                                                                </FormSelect>
                                                                            </FlexItem>
                                                                        </Flex>
                                                                    </FlexItem>
                                                                </Flex>

                                                                {(opt.condition_rules || []).map((cond, cIdx) => (
                                                                    <Grid hasGutter md={6} key={cond.id || `b_cond_${idx}_${cIdx}`} className="pf-v5-u-mb-xs">
                                                                        {cond.condition_type === 'time_window' ? (
                                                                            <>
                                                                                <GridItem span={12} lg={4}>
                                                                                    <FormGroup label="🕒 Time Window Gate" fieldId={`opt-cond-tw-${idx}-${cIdx}`}>
                                                                                        <span style={{ fontSize: '13px', color: '#38BDF8', fontWeight: 'bold' }}>Time Between:</span>
                                                                                    </FormGroup>
                                                                                </GridItem>
                                                                                <GridItem span={12} lg={3}>
                                                                                    <FormGroup label="Start Time" fieldId={`opt-tw-start-${idx}-${cIdx}`}>
                                                                                        <TimePicker
                                                                                            time={cond.start_time || '21:00'}
                                                                                            onChange={(_e, t) => updateBranchCondition(opt.id, cIdx, 'start_time', t)}
                                                                                            is24Hour
                                                                                        />
                                                                                    </FormGroup>
                                                                                </GridItem>
                                                                                <GridItem span={12} lg={4}>
                                                                                    <FormGroup label="End Time" fieldId={`opt-tw-end-${idx}-${cIdx}`}>
                                                                                        <TimePicker
                                                                                            time={cond.end_time || '07:00'}
                                                                                            onChange={(_e, t) => updateBranchCondition(opt.id, cIdx, 'end_time', t)}
                                                                                            is24Hour
                                                                                        />
                                                                                    </FormGroup>
                                                                                </GridItem>
                                                                                <GridItem span={12} lg={1}>
                                                                                    <FormGroup label=" " fieldId={`opt-tw-del-${idx}-${cIdx}`}>
                                                                                        <Button variant="plain" onClick={() => removeBranchCondition(opt.id, cIdx)}><TimesIcon /></Button>
                                                                                    </FormGroup>
                                                                                </GridItem>
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <GridItem span={12} lg={5}>
                                                                                    <SearchableEntitySelect
                                                                                        value={cond.entity_id || ''}
                                                                                        onChange={(val) => updateBranchCondition(opt.id, cIdx, 'entity_id', val)}
                                                                                        entities={allEntities}
                                                                                        placeholder="Select sensor or state entity..."
                                                                                    />
                                                                                </GridItem>
                                                                                <GridItem span={12} lg={2}>
                                                                                    <FormSelect
                                                                                        value={cond.operator || '=='}
                                                                                        onChange={(_e, val) => updateBranchCondition(opt.id, cIdx, 'operator', val)}
                                                                                    >
                                                                                        <FormSelectOption value="==" label="Is (==)" />
                                                                                        <FormSelectOption value="!=" label="Is Not (!=)" />
                                                                                        <FormSelectOption value="<" label="Below (<)" />
                                                                                        <FormSelectOption value=">" label="Above (>)" />
                                                                                    </FormSelect>
                                                                                </GridItem>
                                                                                <GridItem span={12} lg={3}>
                                                                                    <TextInput
                                                                                        value={cond.to_state || ''}
                                                                                        onChange={(_e, val) => updateBranchCondition(opt.id, cIdx, 'to_state', val)}
                                                                                        placeholder="e.g. on, home, 20"
                                                                                    />
                                                                                </GridItem>
                                                                                <GridItem span={12} lg={2}>
                                                                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'nowrap' }}>
                                                                                        <FlexItem grow={{ default: 'grow' }}>
                                                                                            <NumberInput
                                                                                                value={formatNumberValue(cond.duration_seconds || 0)}
                                                                                                min={0}
                                                                                                max={3600}
                                                                                                onMinus={() => updateBranchCondition(opt.id, cIdx, 'duration_seconds', Math.max(0, Number(cond.duration_seconds || 0) - 5))}
                                                                                                onPlus={() => updateBranchCondition(opt.id, cIdx, 'duration_seconds', Number(cond.duration_seconds || 0) + 5)}
                                                                                                onChange={(e) => updateBranchCondition(opt.id, cIdx, 'duration_seconds', Number(e.currentTarget.value) || 0)}
                                                                                                widthChars={3}
                                                                                            />
                                                                                        </FlexItem>
                                                                                        <FlexItem>
                                                                                            <Button variant="plain" onClick={() => removeBranchCondition(opt.id, cIdx)}><TimesIcon /></Button>
                                                                                        </FlexItem>
                                                                                    </Flex>
                                                                                </GridItem>
                                                                            </>
                                                                        )}
                                                                    </Grid>
                                                                ))}

                                                                <Flex spaceItems={{ default: 'spaceItemsMd' }} className="pf-v5-u-mb-xs">
                                                                    <FlexItem>
                                                                        <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={() => addBranchCondition(opt.id, 'entity')}>
                                                                            + Add Condition Rule
                                                                        </Button>
                                                                    </FlexItem>
                                                                    <FlexItem>
                                                                        <Button variant="link" icon={<ClockIcon />} isInline onClick={() => addBranchCondition(opt.id, 'time_window')}>
                                                                            + Add Time Window (Between)
                                                                        </Button>
                                                                    </FlexItem>
                                                                </Flex>

                                                                <FormGroup label="Optional Jinja2 Template (Branch-Specific)" fieldId={`opt-cond-tpl-${idx}`} className="pf-v5-u-mt-xs">
                                                                    <TextArea
                                                                        id={`opt-cond-tpl-${idx}`}
                                                                        value={opt.condition_template || ''}
                                                                        onChange={(_e, val) => updateChooseOption(opt.id, 'condition_template', val)}
                                                                        rows={2}
                                                                        placeholder="e.g. {{ states('sensor.outside_temperature') | float < 10 }}"
                                                                    />
                                                                </FormGroup>
                                                            </Card>
                                                        </GridItem>

                                                        <GridItem span={12}>
                                                            <Divider className="pf-v5-u-my-xs" />
                                                            <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                                                <FlexItem>
                                                                    <Checkbox
                                                                        id={`opt-cal-toggle-${idx}`}
                                                                        label={`🗓️ Calendar Rules (${opt.calendar_rules?.length || 0})`}
                                                                        isChecked={hasBranchCalendars}
                                                                        onChange={(_e, checked) => {
                                                                            if (checked && (!opt.calendar_rules || opt.calendar_rules.length === 0)) {
                                                                                addBranchCalendarRule(opt.id);
                                                                            } else if (!checked) {
                                                                                updateChooseOption(opt.id, 'calendar_rules', []);
                                                                            }
                                                                        }}
                                                                    />
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <Checkbox
                                                                        id={`opt-workday-enable-${idx}`}
                                                                        label="📅 Workday & Holiday Filter"
                                                                        isChecked={hasBranchWorkday}
                                                                        onChange={(_e, checked) => updateChooseOption(opt.id, 'enable_condition_workday', checked)}
                                                                    />
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <Checkbox
                                                                        id={`opt-enable-otherwise-${idx}`}
                                                                        label="⏱️ Fallback ('Otherwise') Time"
                                                                        isChecked={!!opt.enable_otherwise}
                                                                        onChange={(_e, checked) => updateChooseOption(opt.id, 'enable_otherwise', checked)}
                                                                    />
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <Checkbox
                                                                        id={`opt-enable-end-${idx}`}
                                                                        label="🛑 Close / End Time"
                                                                        isChecked={!!opt.enable_end_time}
                                                                        onChange={(_e, checked) => updateChooseOption(opt.id, 'enable_end_time', checked)}
                                                                    />
                                                                </FlexItem>
                                                            </Flex>
                                                        </GridItem>

                                                        {hasBranchCalendars && (
                                                            <GridItem span={12}>
                                                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155', padding: '10px' }}>
                                                                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-xs">
                                                                        <FlexItem><b style={{ fontSize: '13px' }}>🗓️ Branch Calendar Rules</b></FlexItem>
                                                                        <FlexItem>
                                                                            <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                                                <FlexItem><span style={{ fontSize: '12px' }}>Logic:</span></FlexItem>
                                                                                <FlexItem>
                                                                                    <FormSelect
                                                                                        value={opt.calendar_logic || 'or'}
                                                                                        onChange={(_e, val) => updateChooseOption(opt.id, 'calendar_logic', val)}
                                                                                    >
                                                                                        <FormSelectOption value="or" label="Match ANY (OR)" />
                                                                                        <FormSelectOption value="and" label="Match ALL (AND)" />
                                                                                    </FormSelect>
                                                                                </FlexItem>
                                                                            </Flex>
                                                                        </FlexItem>
                                                                    </Flex>
                                                                    {(opt.calendar_rules || []).map((rule, calIdx) => (
                                                                        <Grid hasGutter md={6} key={rule.id || `b_cal_${idx}_${calIdx}`} className="pf-v5-u-mb-xs">
                                                                            <GridItem span={12} lg={7}>
                                                                                <SearchableEntitySelect
                                                                                    value={rule.entity_id}
                                                                                    onChange={(val) => updateBranchCalendarRule(opt.id, calIdx, 'entity_id', val)}
                                                                                    entities={allEntities.filter(e => e.entity_id.startsWith('calendar.'))}
                                                                                    placeholder="Select calendar..."
                                                                                />
                                                                            </GridItem>
                                                                            <GridItem span={12} lg={5}>
                                                                                <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'nowrap' }}>
                                                                                    <FlexItem grow={{ default: 'grow' }}>
                                                                                        <FormSelect
                                                                                            value={rule.target_state || 'off'}
                                                                                            onChange={(_e, val) => updateBranchCalendarRule(opt.id, calIdx, 'target_state', val)}
                                                                                        >
                                                                                            <FormSelectOption value="off" label="Inactive ('off')" />
                                                                                            <FormSelectOption value="on" label="Active / Holiday ('on')" />
                                                                                        </FormSelect>
                                                                                    </FlexItem>
                                                                                    <FlexItem>
                                                                                        <Button variant="plain" onClick={() => removeBranchCalendarRule(opt.id, calIdx)}><TimesIcon /></Button>
                                                                                    </FlexItem>
                                                                                </Flex>
                                                                            </GridItem>
                                                                        </Grid>
                                                                    ))}
                                                                    <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={() => addBranchCalendarRule(opt.id)}>
                                                                        + Add Calendar Rule
                                                                    </Button>
                                                                </Card>
                                                            </GridItem>
                                                        )}

                                                        {hasBranchWorkday && (
                                                            <GridItem span={12}>
                                                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155', padding: '10px' }}>
                                                                    <Grid hasGutter md={6}>
                                                                        <GridItem span={12} lg={7}>
                                                                            <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                                                                <FlexItem>
                                                                                    <Checkbox
                                                                                        id={`opt-rule-workdays-${idx}`}
                                                                                        label="Allow Workdays"
                                                                                        isChecked={opt.workday_rule_workdays !== false}
                                                                                        onChange={(_e, val) => updateChooseOption(opt.id, 'workday_rule_workdays', val)}
                                                                                    />
                                                                                </FlexItem>
                                                                                <FlexItem>
                                                                                    <Checkbox
                                                                                        id={`opt-rule-weekends-${idx}`}
                                                                                        label="Allow Weekends"
                                                                                        isChecked={opt.workday_rule_weekends !== false}
                                                                                        onChange={(_e, val) => updateChooseOption(opt.id, 'workday_rule_weekends', val)}
                                                                                    />
                                                                                </FlexItem>
                                                                                <FlexItem>
                                                                                    <Checkbox
                                                                                        id={`opt-rule-holidays-${idx}`}
                                                                                        label="Allow Holidays"
                                                                                        isChecked={opt.workday_rule_holidays !== false}
                                                                                        onChange={(_e, val) => updateChooseOption(opt.id, 'workday_rule_holidays', val)}
                                                                                    />
                                                                                </FlexItem>
                                                                            </Flex>
                                                                        </GridItem>
                                                                        <GridItem span={12} lg={5}>
                                                                            <FormGroup label="Workday Sensor (Optional Override)" fieldId={`opt-workday-sensor-${idx}`}>
                                                                                <SearchableEntitySelect
                                                                                    value={opt.workday_sensor || ''}
                                                                                    onChange={(val) => updateChooseOption(opt.id, 'workday_sensor', val)}
                                                                                    entities={binarySensors}
                                                                                    placeholder="Auto-detect (binary_sensor.workday)"
                                                                                />
                                                                            </FormGroup>
                                                                        </GridItem>
                                                                    </Grid>
                                                                </Card>
                                                            </GridItem>
                                                        )}

                                                        {opt.enable_otherwise && (
                                                            <GridItem span={12} lg={6}>
                                                                <FormGroup label="⏱️ Fallback ('Otherwise') Time" fieldId={`opt-otherwise-time-${idx}`}>
                                                                    <TimePicker time={opt.otherwise_time || '08:30'} onChange={(_e, t) => updateChooseOption(opt.id, 'otherwise_time', t)} is24Hour />
                                                                </FormGroup>
                                                            </GridItem>
                                                        )}

                                                        {opt.enable_end_time && (
                                                            <GridItem span={12}>
                                                                <Card isFlat style={{ backgroundColor: '#1E1E1E', border: '1px solid var(--pf-v5-global--BorderColor--100)', padding: '10px' }}>
                                                                    <Grid hasGutter md={6}>
                                                                        <GridItem span={12} lg={7}>
                                                                            <Flex spaceItems={{ default: 'spaceItemsMd' }} alignItems={{ default: 'alignItemsCenter' }} flexWrap={{ default: 'wrap' }}>
                                                                                <FlexItem><b>🛑 Close Time:</b></FlexItem>
                                                                                <FlexItem>
                                                                                    <Radio
                                                                                        id={`opt-end-fixed-${idx}`}
                                                                                        name={`opt-end-trig-${idx}`}
                                                                                        label="Fixed Time"
                                                                                        isChecked={opt.end_time_trigger !== 'sun'}
                                                                                        onChange={() => updateChooseOption(opt.id, 'end_time_trigger', 'fixed')}
                                                                                    />
                                                                                </FlexItem>
                                                                                <FlexItem>
                                                                                    <Radio
                                                                                        id={`opt-end-sun-${idx}`}
                                                                                        name={`opt-end-trig-${idx}`}
                                                                                        label="Sun Event"
                                                                                        isChecked={opt.end_time_trigger === 'sun'}
                                                                                        onChange={() => updateChooseOption(opt.id, 'end_time_trigger', 'sun')}
                                                                                    />
                                                                                </FlexItem>
                                                                                {opt.end_time_trigger !== 'sun' ? (
                                                                                    <FlexItem>
                                                                                        <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsXs' }}>
                                                                                            <FlexItem>
                                                                                                <TimePicker time={opt.end_time || '21:00'} onChange={(_e, t) => updateChooseOption(opt.id, 'end_time', t)} is24Hour />
                                                                                            </FlexItem>
                                                                                            {isOvernightBranch && (
                                                                                                <FlexItem>
                                                                                                    <Label color="blue" isCompact icon={<ClockIcon />}>Overnight (+1)</Label>
                                                                                                </FlexItem>
                                                                                            )}
                                                                                        </Flex>
                                                                                    </FlexItem>
                                                                                ) : (
                                                                                    <FlexItem>
                                                                                        <Flex spaceItems={{ default: 'spaceItemsXs' }}>
                                                                                            <FlexItem>
                                                                                                <FormSelect value={opt.end_sun_event || 'sunset'} onChange={(_e, val) => updateChooseOption(opt.id, 'end_sun_event', val)}>
                                                                                                    <FormSelectOption value="sunset" label="🌙 Sunset" />
                                                                                                    <FormSelectOption value="sunrise" label="☀️ Sunrise" />
                                                                                                </FormSelect>
                                                                                            </FlexItem>
                                                                                            <FlexItem>
                                                                                                <FormSelect
                                                                                                    value={endOffset.sign}
                                                                                                    onChange={(_e, sVal) => updateChooseOption(opt.id, 'end_sun_offset', buildOffsetStr(sVal as '+' | '-', endOffset.minutes))}
                                                                                                >
                                                                                                    <FormSelectOption value="+" label="+" />
                                                                                                    <FormSelectOption value="-" label="-" />
                                                                                                </FormSelect>
                                                                                            </FlexItem>
                                                                                            <FlexItem>
                                                                                                <NumberInput
                                                                                                    value={formatNumberValue(endOffset.minutes)}
                                                                                                    min={0}
                                                                                                    max={300}
                                                                                                    onMinus={() => updateChooseOption(opt.id, 'end_sun_offset', buildOffsetStr(endOffset.sign, Math.max(0, endOffset.minutes - 5)))}
                                                                                                    onPlus={() => updateChooseOption(opt.id, 'end_sun_offset', buildOffsetStr(endOffset.sign, endOffset.minutes + 5))}
                                                                                                    onChange={(e) => updateChooseOption(opt.id, 'end_sun_offset', buildOffsetStr(endOffset.sign, Number(e.currentTarget.value) || 0))}
                                                                                                    widthChars={3}
                                                                                                />
                                                                                            </FlexItem>
                                                                                            <FlexItem>
                                                                                                <NumberInput
                                                                                                    value={formatNumberValue(opt.end_solar_elevation)}
                                                                                                    min={-90}
                                                                                                    max={90}
                                                                                                    onMinus={() => updateChooseOption(opt.id, 'end_solar_elevation', Number(opt.end_solar_elevation || 0) - 1)}
                                                                                                    onPlus={() => updateChooseOption(opt.id, 'end_solar_elevation', Number(opt.end_solar_elevation || 0) + 1)}
                                                                                                    onChange={(e) => updateChooseOption(opt.id, 'end_solar_elevation', e.currentTarget.value === '' ? '' : Number(e.currentTarget.value))}
                                                                                                    widthChars={3}
                                                                                                />
                                                                                            </FlexItem>
                                                                                        </Flex>
                                                                                    </FlexItem>
                                                                                )}
                                                                            </Flex>
                                                                        </GridItem>
                                                                        <GridItem span={12} lg={5}>
                                                                            <FormGroup label="End Action Override (Optional)" fieldId={`opt-end-svc-${idx}`}>
                                                                                <FormSelect
                                                                                    id={`opt-end-svc-${idx}`}
                                                                                    value={opt.end_service || ''}
                                                                                    onChange={(_e, val) => updateChooseOption(opt.id, 'end_service', val)}
                                                                                >
                                                                                    <FormSelectOption value="" label="-- Opposite Action (Default) --" />
                                                                                    {domainServices.map((s: any) => (
                                                                                        <FormSelectOption key={s.value} value={s.value} label={s.label} />
                                                                                    ))}
                                                                                </FormSelect>
                                                                            </FormGroup>
                                                                        </GridItem>
                                                                    </Grid>
                                                                </Card>
                                                            </GridItem>
                                                        )}
                                                    </Grid>
                                                </CardBody>
                                            </Card>
                                        );
                                    })}
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* --- REPEAT DAYS & DATE RANGE SELECTOR --- */}
                    <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>
                    <GridItem span={12}>
                        <FormGroup label="Repeat On Days" isRequired fieldId="repeat-days-group">
                            <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-xs">
                                <FlexItem>
                                    <Button variant={isDaily ? 'primary' : 'secondary'} size="sm" onClick={() => setPresetDays('daily')}>Daily</Button>
                                </FlexItem>
                                <FlexItem>
                                    <Button variant={isWeekdaysOnly ? 'primary' : 'secondary'} size="sm" onClick={() => setPresetDays('weekdays')}>Weekdays</Button>
                                </FlexItem>
                                <FlexItem>
                                    <Button variant={isWeekendsOnly ? 'primary' : 'secondary'} size="sm" onClick={() => setPresetDays('weekends')}>Weekends</Button>
                                </FlexItem>
                            </Flex>
                            <Flex spaceItems={{ default: 'spaceItemsMd' }} flexWrap={{ default: 'wrap' }}>
                                {DAYS_OF_WEEK.map(d => (
                                    <FlexItem key={d.key}>
                                        <Checkbox
                                            id={`day-cb-${d.key}`}
                                            label={d.label}
                                            isChecked={formData.days.includes(d.key)}
                                            onChange={(_e, checked) => handleDayChange(d.key, checked)}
                                        />
                                    </FlexItem>
                                ))}
                            </Flex>
                            {errors.days && <FormHelperText><HelperText><HelperTextItem variant="error">{errors.days}</HelperTextItem></HelperText></FormHelperText>}
                        </FormGroup>
                    </GridItem>

                    {/* Specific Date Range Limiter */}
                    <GridItem span={12}>
                        <Checkbox
                            id="enable-date-range"
                            label="📆 Limit Schedule to Specific Date Range (Optional — e.g. Winter / Holiday dates)"
                            isChecked={!!formData.enable_date_range}
                            onChange={(_e, checked) => handleSelectChange(checked, 'enable_date_range')}
                        />
                    </GridItem>
                    {formData.enable_date_range && (
                        <>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Start Date" fieldId="start-date-input">
                                    <TextInput
                                        id="start-date-input"
                                        type="date"
                                        value={formData.start_date || ''}
                                        onChange={(_e, val) => handleSelectChange(val, 'start_date')}
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="End Date" fieldId="end-date-input">
                                    <TextInput
                                        id="end-date-input"
                                        type="date"
                                        value={formData.end_date || ''}
                                        onChange={(_e, val) => handleSelectChange(val, 'end_date')}
                                    />
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    {/* Workday & Calendar Integration (Standard & Dynamic Modes) */}
                    {!isChooseMode && (
                        <>
                            <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>
                            <GridItem span={12}>
                                <Checkbox
                                    id="enable-workday-rules"
                                    name="enable_workday_rules"
                                    label="📅 Enable Workday & Public Holiday Filtering (Optional)"
                                    isChecked={!!formData.enable_workday_rules}
                                    onChange={(_e, checked) => handleSelectChange(checked, 'enable_workday_rules')}
                                />
                            </GridItem>

                            {formData.enable_workday_rules && (
                                <GridItem span={12}>
                                    <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                                        <CardHeader><b>HA Workday & Public Holiday Rules</b></CardHeader>
                                        <CardBody>
                                            <Grid hasGutter md={6}>
                                                <GridItem span={12} lg={7}>
                                                    <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                                        <FlexItem>
                                                            <Checkbox
                                                                id="workday-rule-workdays"
                                                                label="Allow on Workdays"
                                                                isChecked={formData.workday_rule_workdays}
                                                                onChange={(_e, val) => handleSelectChange(val, 'workday_rule_workdays')}
                                                            />
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Checkbox
                                                                id="workday-rule-weekends"
                                                                label="Allow on Weekends"
                                                                isChecked={formData.workday_rule_weekends}
                                                                onChange={(_e, val) => handleSelectChange(val, 'workday_rule_weekends')}
                                                            />
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Checkbox
                                                                id="workday-rule-holidays"
                                                                label="Allow on Public Holidays"
                                                                isChecked={formData.workday_rule_holidays}
                                                                onChange={(_e, val) => handleSelectChange(val, 'workday_rule_holidays')}
                                                            />
                                                        </FlexItem>
                                                    </Flex>
                                                </GridItem>
                                                <GridItem span={12} lg={5}>
                                                    <FormGroup label="Workday Binary Sensor" fieldId="std-workday-sensor">
                                                        <SearchableEntitySelect
                                                            value={formData.workday_sensor || ''}
                                                            onChange={(val) => handleSelectChange(val, 'workday_sensor')}
                                                            entities={binarySensors}
                                                            placeholder="binary_sensor.workday"
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                            </Grid>
                                        </CardBody>
                                    </Card>
                                </GridItem>
                            )}

                            <GridItem span={12}>
                                <Checkbox
                                    id="enable-calendar-rules"
                                    label="🗓️ Filter by Home Assistant Calendar Events (Optional)"
                                    isChecked={(formData.calendar_rules || []).length > 0 || !!formData.calendar_entity}
                                    onChange={(_e, checked) => {
                                        if (checked && (!formData.calendar_rules || formData.calendar_rules.length === 0)) {
                                            addCalendarRule();
                                        } else if (!checked) {
                                            handleSelectChange([], 'calendar_rules');
                                            handleSelectChange('', 'calendar_entity');
                                        }
                                    }}
                                />
                            </GridItem>

                            {((formData.calendar_rules || []).length > 0 || !!formData.calendar_entity) && (
                                <GridItem span={12}>
                                    <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                                        <CardHeader>
                                            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                <FlexItem><b>Calendar Match Rules</b></FlexItem>
                                                <FlexItem>
                                                    <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                        <FlexItem><span style={{ fontSize: '12px' }}>Logic:</span></FlexItem>
                                                        <FlexItem>
                                                            <FormSelect
                                                                value={formData.calendar_logic || 'or'}
                                                                onChange={(_e, val) => handleSelectChange(val, 'calendar_logic')}
                                                            >
                                                                <FormSelectOption value="or" label="Match ANY (OR)" />
                                                                <FormSelectOption value="and" label="Match ALL (AND)" />
                                                            </FormSelect>
                                                        </FlexItem>
                                                    </Flex>
                                                </FlexItem>
                                            </Flex>
                                        </CardHeader>
                                        <CardBody>
                                            {(formData.calendar_rules || []).map((rule, calIdx) => (
                                                <Grid hasGutter md={6} key={rule.id || `std_cal_${calIdx}`} className="pf-v5-u-mb-xs">
                                                    <GridItem span={12} lg={8}>
                                                        <SearchableEntitySelect
                                                            value={rule.entity_id}
                                                            onChange={(val) => updateCalendarRule(calIdx, 'entity_id', val)}
                                                            entities={allEntities.filter(e => e.entity_id.startsWith('calendar.'))}
                                                            placeholder="Select calendar..."
                                                        />
                                                    </GridItem>
                                                    <GridItem span={12} lg={4}>
                                                        <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'nowrap' }}>
                                                            <FlexItem grow={{ default: 'grow' }}>
                                                                <FormSelect
                                                                    value={rule.target_state || 'on'}
                                                                    onChange={(_e, val) => updateCalendarRule(calIdx, 'target_state', val)}
                                                                >
                                                                    <FormSelectOption value="on" label="Active ('on')" />
                                                                    <FormSelectOption value="off" label="Inactive ('off')" />
                                                                </FormSelect>
                                                            </FlexItem>
                                                            <FlexItem>
                                                                <Button variant="plain" onClick={() => removeCalendarRule(calIdx)}><TimesIcon /></Button>
                                                            </FlexItem>
                                                        </Flex>
                                                    </GridItem>
                                                </Grid>
                                            ))}
                                            <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addCalendarRule}>
                                                + Add Calendar Rule
                                            </Button>
                                        </CardBody>
                                    </Card>
                                </GridItem>
                            )}
                        </>
                    )}

                    {/* Navigation Buttons */}
                    <GridItem span={12} className="pf-v5-u-mt-lg">
                        <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }}>
                            <FlexItem><Button variant="secondary" onClick={onPrevious}>Previous: Entity</Button></FlexItem>
                            <FlexItem><Button variant="primary" onClick={onNext} isDisabled={isNextDisabled}>Next: Review</Button></FlexItem>
                        </Flex>
                    </GridItem>
                </Grid>
            </Form>
        </div>
    );
};

export default TimeTab;