// scheduler_unified/frontend/src/components/ScheduleModal.tsx
import React, { useState, useEffect, useCallback, ChangeEvent, FormEvent } from 'react';
import { Modal, ModalVariant, Button, Tabs, Tab, TabTitleText, Alert, Flex, FlexItem, Tooltip } from '@patternfly/react-core';
import { ExpandIcon, CompressIcon } from '@patternfly/react-icons';
import { Schedule, ScheduleFormData, Entity, ActionItem, DeviceTriggerItem, TimeRangeItem } from '../types';
import EntityTab from './tabs/EntityTab';
import TimeTab from './tabs/TimeTab';
import ReviewTab from './tabs/ReviewTab';
import { fetchEntities as apiFetchEntities, fetchEntityDetails as apiFetchEntityDetails } from '../api';

interface ScheduleModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (scheduleData: Omit<Schedule, 'id' | 'enabled'>, id?: string) => Promise<void>;
    scheduleToEdit: Schedule | null;
    isDuplicating: boolean;
    allEntities: Entity[];
    availableCategories: string[];
}

const DEFAULT_FORM_DATA: ScheduleFormData = {
    name: '',
    category: '',
    cooldown_seconds: 0,
    workday_rule_workdays: true,
    workday_rule_weekends: true,
    workday_rule_holidays: true,
    workday_sensor: 'binary_sensor.workday',
    calendar_entity: '',
    boot_catchup_enabled: true,
    solar_elevation: '',
    time_ranges: [],

    domain: 'light',
    entities: [],
    service: '',
    additional_actions: [],
    swing_mode: '',
    trigger_time_active: true,
    trigger_sun_active: false,
    trigger_device_active: false,
    trigger_custom_active: false,
    event_type: '',
    event_data_filter: '',
    device_triggers: [
        { id: '1', entity_id: '', operator: '==', to_state: 'on', from_state: '', entities: [] }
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
    availableCategories
}) => {
    const [activeTabKey, setActiveTabKey] = useState<string | number>(0);
    const [formData, setFormData] = useState<ScheduleFormData>(DEFAULT_FORM_DATA);
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [isLoadingEntities, setIsLoadingEntities] = useState(false);
    const [entityAttributes, setEntityAttributes] = useState<Record<string, any> | null>(null);
    const [formErrors, setFormErrors] = useState<Record<string, string>>({});
    const [isMaximized, setIsMaximized] = useState(false);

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

                const determinedConditionType = scheduleToEdit.condition_type 
                    ? scheduleToEdit.condition_type 
                    : (scheduleToEdit.condition ? 'template' : 'simple');

                let initialTriggers: DeviceTriggerItem[] = scheduleToEdit.device_triggers && scheduleToEdit.device_triggers.length > 0
                    ? scheduleToEdit.device_triggers
                    : [{ 
                        id: '1', 
                        entity_id: scheduleToEdit.event_builder_entity || '', 
                        operator: '==', 
                        to_state: scheduleToEdit.event_builder_to_state || 'on', 
                        from_state: scheduleToEdit.event_builder_from_state || '',
                        entities: []
                      }];

                const timeActive = !!(scheduleToEdit.trigger_time_active ?? (scheduleToEdit.trigger_type === 'time' && !scheduleToEdit.sun_event));
                const sunActive = !!(scheduleToEdit.trigger_sun_active ?? (scheduleToEdit.trigger_type === 'time' && !!scheduleToEdit.sun_event));
                const devActive = !!(scheduleToEdit.trigger_device_active ?? (scheduleToEdit.trigger_type === 'event' && (!scheduleToEdit.event_type || scheduleToEdit.event_type === 'state_changed')));
                const custActive = !!(scheduleToEdit.trigger_custom_active ?? (scheduleToEdit.trigger_type === 'event' && scheduleToEdit.event_type && scheduleToEdit.event_type !== 'state_changed'));

                setFormData({
                    name: scheduleToEdit.name || '',
                    category: scheduleToEdit.category || '',
                    cooldown_seconds: scheduleToEdit.cooldown_seconds ?? 0,
                    workday_rule_workdays: scheduleToEdit.workday_rule_workdays !== false,
                    workday_rule_weekends: scheduleToEdit.workday_rule_weekends !== false,
                    workday_rule_holidays: scheduleToEdit.workday_rule_holidays !== false,
                    workday_sensor: scheduleToEdit.workday_sensor || 'binary_sensor.workday',
                    calendar_entity: scheduleToEdit.calendar_entity || '',
                    boot_catchup_enabled: scheduleToEdit.boot_catchup_enabled !== false,
                    solar_elevation: scheduleToEdit.solar_elevation ?? '',
                    time_ranges: scheduleToEdit.time_ranges || [],

                    domain: scheduleToEdit.domain || scheduleToEdit.service?.split('.')[0] || 'light',
                    entities: scheduleToEdit.entities ? scheduleToEdit.entities.split(',').map(e => e.trim()).filter(e => e) : [],
                    service: scheduleToEdit.service || '',
                    additional_actions: scheduleToEdit.additional_actions || [],
                    swing_mode: scheduleToEdit.swing_mode || '',
                    
                    trigger_time_active: timeActive,
                    trigger_sun_active: sunActive,
                    trigger_device_active: devActive,
                    trigger_custom_active: custActive,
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
                    condition_type: determinedConditionType,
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
                setFormData(DEFAULT_FORM_DATA);
            }
            setActiveTabKey(0);
            setSaveError(null);
            setEntityAttributes(null);
            setFormErrors({});
        }
    }, [isOpen, scheduleToEdit]);

    useEffect(() => {
        if (!isOpen) return;

        const errors: Record<string, string> = {};
        if (!formData.name.trim()) errors.name = 'Schedule name is required.';
        if (!formData.domain) errors.domain = 'A domain must be selected.';
        if (formData.entities.length === 0) errors.entities = 'At least one entity must be selected.';
        if (!formData.service) errors.service = 'A service must be selected.';

        if (!formData.trigger_time_active && !formData.trigger_sun_active && !formData.trigger_device_active && !formData.trigger_custom_active) {
             errors.triggers = 'At least one trigger must be enabled.';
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

    const fetchDomainEntities = useCallback(async (domain: string) => {
        if (!domain) return;
        setIsLoadingEntities(true);
        try {
            const entities = await apiFetchEntities(domain);
            entities.sort((a, b) => (a.attributes?.friendly_name || a.entity_id).localeCompare(b.attributes?.friendly_name || b.entity_id));
            setFormData((prev) => ({ ...prev, _entities: entities }));
        } catch (error) {
            setSaveError(`Failed to load entities for ${domain}.`);
            setFormData((prev) => ({ ...prev, _entities: [], entities: [] }));
        } finally {
            setIsLoadingEntities(false);
        }
    }, []);

    useEffect(() => {
        if (isOpen && formData.domain) {
            fetchDomainEntities(formData.domain);
        }
    }, [isOpen, formData.domain, fetchDomainEntities]);

    const fetchPresetModes = useCallback(async (entityIds: string[], currentService: string, currentDomain: string) => {
        const firstEntityId = entityIds.length > 0 ? entityIds[0] : null;
        const targetService = `${currentDomain}.set_preset_mode`;
        if (!firstEntityId || currentService !== targetService) {
            setFormData((prev) => ({ ...prev, _preset_modes: [], preset_mode: '' }));
            return;
        }
        try {
            const entityDetails = await apiFetchEntityDetails(firstEntityId);
            const modes = entityDetails?.attributes?.preset_modes || [];
            setFormData((prev) => ({
                ...prev,
                _preset_modes: modes,
                preset_mode: modes.length > 0 ? (prev.preset_mode && modes.includes(prev.preset_mode) ? prev.preset_mode : modes[0]) : ''
            }));
        } catch (error) {
            setSaveError(`Failed to load preset modes for ${firstEntityId}.`);
            setFormData((prev) => ({ ...prev, _preset_modes: [], preset_mode: '' }));
        }
    }, []);

    useEffect(() => {
        if (isOpen) {
            fetchPresetModes(formData.entities, formData.service, formData.domain);
        }
    }, [isOpen, formData.entities, formData.service, formData.domain, fetchPresetModes]);

    const handleTabClick = (_event: React.MouseEvent<HTMLElement, MouseEvent> | React.KeyboardEvent | MouseEvent, tabIndex: string | number) => {
        setActiveTabKey(tabIndex);
    };

    const isTabValid = (tabIndex: number): boolean => {
        if (tabIndex === 1) {
            return !formErrors.name && !formErrors.entities && !formErrors.service;
        }
        if (tabIndex === 2) {
            return Object.keys(formErrors).length === 0;
        }
        return true;
    };

    const handleNext = () => setActiveTabKey(prev => {
        const next = typeof prev === 'number' ? Math.min(prev + 1, 2) : 1;
        if (!isTabValid(prev as number + 1)) return prev;
        return next;
    });

    const handlePrevious = () => setActiveTabKey(prev => (typeof prev === 'number' ? Math.max(prev - 1, 0) : 0));

    const handleChange = (value: string | number | boolean, event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement> | FormEvent<HTMLInputElement>) => {
        const target = event.currentTarget || (event as ChangeEvent).target;
        const name = target.name as keyof ScheduleFormData;
        if (!name) return;
        
        setFormData(prev => {
            const newState = { ...prev, [name]: value };
            if (name === 'domain') {
                newState.entities = [];
                newState.service = '';
                newState._entities = [];
                newState.position = 0;
                newState.temperature = '';
                newState.preset_mode = '';
                newState._preset_modes = [];
            }
            return newState;
        });
    };

    const handleSelectChange = (value: string | string[] | DeviceTriggerItem[] | ActionItem[] | TimeRangeItem[], name: string) => {
        const fieldName = name as keyof ScheduleFormData;
        setFormData(prev => ({ ...prev, [fieldName]: value }));
    };
    
    const handleCheckboxChange = (checked: boolean, event: FormEvent<HTMLInputElement>) => {
        const { name } = event.currentTarget;
        setFormData(prev => ({ ...prev, [name]: checked }));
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

    const handleSunOffsetChange = (value: number | undefined, name: 'sun_offset_hours' | 'sun_offset_minutes' | 'end_sun_offset_hours' | 'end_sun_offset_minutes') => {
        let processedValue: number | string = value ?? 0;
        if (name.endsWith('_hours')) processedValue = Math.max(0, Math.min(23, Number(processedValue)));
        if (name.endsWith('_minutes')) processedValue = Math.max(0, Math.min(59, Number(processedValue)));
        setFormData((prev: ScheduleFormData) => ({ ...prev, [name]: processedValue }));
    };

    const handleSunOffsetSignChange = (value: '+' | '-', name: 'sun_offset_sign' | 'end_sun_offset_sign') => {
        setFormData((prev: ScheduleFormData) => ({ ...prev, [name]: value }));
    };

    const handleSubmit = async () => {
        if (Object.keys(formErrors).length > 0) {
            setSaveError(`Please fix validation errors.`);
            return;
        }
        setIsSaving(true);
        setSaveError(null);

        let finalCondition = formData.condition?.trim() || "";
        if (formData.condition_type === 'simple') {
            const conditionParts: string[] = [];
            
            if (formData.enable_condition_time && formData.condition_time_start && formData.condition_time_end) {
                const s = formData.condition_time_start;
                const e = formData.condition_time_end;
                if (s <= e) {
                    conditionParts.push(`('${s}' <= now().strftime('%H:%M') and now().strftime('%H:%M') <= '${e}')`);
                } else {
                    conditionParts.push(`(now().strftime('%H:%M') >= '${s}' or now().strftime('%H:%M') <= '${e}')`);
                }
            }
            
            if (formData.enable_condition_state && formData.condition_entity && formData.condition_state) {
                conditionParts.push(`is_state('${formData.condition_entity}', '${formData.condition_state}')`);
            }
            
            if (conditionParts.length > 0) {
                finalCondition = `{{ ${conditionParts.join(' and ')} }}`;
            } else {
                finalCondition = "";
            }
        }

        const sun_offset = formData.sun_event ? `${formData.sun_offset_sign}${String(formData.sun_offset_hours || 0).padStart(2, '0')}:${String(formData.sun_offset_minutes || 0).padStart(2, '0')}` : undefined;
        
        const end_time_value = formData.enable_end_time && (formData.end_time_trigger === 'fixed' || !formData.end_time_trigger) ? (formData.end_time || '17:00') : undefined;
        const end_time_trigger_value = formData.enable_end_time ? (formData.end_time_trigger || 'fixed') : undefined;
        const end_sun_event_value = formData.enable_end_time && formData.end_time_trigger === 'sun' ? (formData.end_sun_event || 'sunset') : undefined;
        const end_sun_offset_value = formData.enable_end_time && formData.end_time_trigger === 'sun' ? `${formData.end_sun_offset_sign}${String(formData.end_sun_offset_hours || 0).padStart(2, '0')}:${String(formData.end_sun_offset_minutes || 0).padStart(2, '0')}` : undefined;
            
        const autoOffDelayVal = formData.auto_off_delay === '' || formData.auto_off_delay === undefined ? undefined : Number(formData.auto_off_delay);
        const cooldownVal = formData.cooldown_seconds === '' || formData.cooldown_seconds === undefined ? undefined : Number(formData.cooldown_seconds);
        const solarElevVal = formData.solar_elevation === '' || formData.solar_elevation === undefined ? undefined : Number(formData.solar_elevation);

        const schedulePayload: Omit<Schedule, 'id' | 'enabled'> = {
            domain: formData.domain,
            name: formData.name.trim(),
            category: formData.category ? formData.category.trim() : "",
            cooldown_seconds: cooldownVal,
            
            workday_rule_workdays: formData.workday_rule_workdays,
            workday_rule_weekends: formData.workday_rule_weekends,
            workday_rule_holidays: formData.workday_rule_holidays,
            workday_sensor: formData.workday_sensor || undefined,
            calendar_entity: formData.calendar_entity ? formData.calendar_entity.trim() : "",
            boot_catchup_enabled: formData.boot_catchup_enabled,
            solar_elevation: solarElevVal,

            start_time: formData.start_time,
            entities: formData.entities.join(','),
            service: formData.service,
            days: formData.days.join(','),
            
            trigger_time_active: formData.trigger_time_active,
            trigger_sun_active: formData.trigger_sun_active,
            trigger_device_active: formData.trigger_device_active,
            trigger_custom_active: formData.trigger_custom_active,
            time_ranges: formData.time_ranges && formData.time_ranges.length > 0 ? formData.time_ranges : undefined,

            additional_actions: formData.additional_actions && formData.additional_actions.length > 0 ? formData.additional_actions : undefined,
            swing_mode: formData.service === 'climate.set_swing_mode' ? formData.swing_mode?.trim() : undefined,

            condition: finalCondition || undefined,
            condition_type: formData.condition_type, 
            enable_condition_time: formData.enable_condition_time,
            enable_condition_state: formData.enable_condition_state,

            device_triggers: formData.trigger_device_active ? formData.device_triggers : undefined,
            device_trigger_logic: formData.trigger_device_active ? formData.device_trigger_logic : undefined,
            event_type: formData.trigger_custom_active ? formData.event_type.trim() : undefined, 
            event_data_filter: formData.trigger_custom_active ? formData.event_data_filter.trim() : undefined,

            auto_off_delay: autoOffDelayVal && !isNaN(autoOffDelayVal) ? autoOffDelayVal : undefined,
            sun_event: formData.sun_event || undefined,
            sun_offset: sun_offset,
            enable_end_time: formData.enable_end_time,
            end_time: end_time_value,
            end_time_trigger: end_time_trigger_value,
            end_sun_event: end_sun_event_value,
            end_sun_offset: end_sun_offset_value,
            enable_date_range: formData.enable_date_range,
            start_date: formData.enable_date_range ? formData.start_date || undefined : undefined,
            end_date: formData.enable_date_range ? formData.end_date || undefined : undefined,
        };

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
            width={isMaximized ? '96vw' : '85vw'}
            title={modalTitle}
            isOpen={isOpen}
            onClose={onClose}
            actions={[
                <Button key="save" variant="primary" onClick={handleSubmit} isDisabled={isSaving || activeTabKey !== 2 || Object.keys(formErrors).length > 0} isLoading={isSaving}> Save </Button>,
                <Button key="cancel" variant="link" onClick={onClose} isDisabled={isSaving}> Cancel </Button>
            ]}
        >
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-xs">
                <FlexItem grow={{ default: 'grow' }}>
                    {saveError && ( <Alert variant="danger" isInline isPlain title={saveError} actionClose={<Button variant="plain" aria-label="Dismiss error" onClick={() => setSaveError(null)}>X</Button>} /> )}
                </FlexItem>
                <FlexItem>
                    <Tooltip content={isMaximized ? "Restore size" : "Maximize window"}>
                        <Button 
                            variant="plain" 
                            size="sm" 
                            onClick={() => setIsMaximized(!isMaximized)} 
                            aria-label={isMaximized ? "Restore size" : "Maximize window"}
                        >
                            {isMaximized ? <CompressIcon /> : <ExpandIcon />}
                        </Button>
                    </Tooltip>
                </FlexItem>
            </Flex>

            <Tabs activeKey={activeTabKey} onSelect={handleTabClick} isBox unmountOnExit>
                <Tab eventKey={0} title={<TabTitleText>1. Entity & Action</TabTitleText>}>
                     <EntityTab 
                        formData={formData} 
                        handleChange={handleChange} 
                        handleSelectChange={handleSelectChange} 
                        isLoadingEntities={isLoadingEntities} 
                        onNext={handleNext} 
                        errors={formErrors} 
                        isNextDisabled={!isTabValid(1)} 
                        availableCategories={availableCategories} 
                     />
                </Tab>
                <Tab eventKey={1} title={<TabTitleText>2. Triggers</TabTitleText>}>
                    <TimeTab 
                        formData={formData} 
                        handleChange={handleChange} 
                        handleCheckboxChange={handleCheckboxChange} 
                        handleTimeChange={handleTimeChange} 
                        handleDayChange={handleDayChange} 
                        handleSunOffsetChange={handleSunOffsetChange} 
                        handleSunOffsetSignChange={handleSunOffsetSignChange} 
                        handleSelectChange={handleSelectChange} 
                        onPrevious={handlePrevious} 
                        onNext={handleNext} 
                        errors={formErrors} 
                        isNextDisabled={!isTabValid(2)} 
                        allEntities={allEntities} 
                    />
                </Tab>
                <Tab eventKey={2} title={<TabTitleText>3. Options & Review</TabTitleText>}>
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
                                let actionsObj: { [key: string]: any } = {};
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
                     />
                </Tab>
            </Tabs>
        </Modal>
    );
};

export default ScheduleModal;