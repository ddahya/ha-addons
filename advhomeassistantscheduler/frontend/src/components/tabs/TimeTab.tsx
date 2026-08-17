// src/components/tabs/TimeTab.tsx
import React, { FormEvent, ChangeEvent, useMemo } from 'react';
import {
    Form, FormGroup, Checkbox, TimePicker,
    NumberInput, Grid, GridItem, Flex, FlexItem, Divider, Radio,
    FormSelect, FormSelectOption, Button, Card, CardBody, CardHeader,
    FormHelperText, HelperText, HelperTextItem, TextInput
} from '@patternfly/react-core';
import { PlusCircleIcon, TimesIcon } from '@patternfly/react-icons';
import { ScheduleFormData, ALL_DAYS, Entity, DeviceTriggerItem, TimeRangeItem } from '../../types';
import SearchableEntitySelect from '../SearchableEntitySelect';

interface TimeTabProps {
    formData: ScheduleFormData;
    handleCheckboxChange: (checked: boolean, event: FormEvent<HTMLInputElement>) => void;
    handleTimeChange: (time: string, name: keyof ScheduleFormData) => void;
    handleDayChange: (day: string, checked: boolean) => void;
    handleSunOffsetChange: (value: number | undefined, name: 'sun_offset_hours' | 'sun_offset_minutes' | 'end_sun_offset_hours' | 'end_sun_offset_minutes') => void;
    handleSunOffsetSignChange: (value: '+' | '-', name: 'sun_offset_sign' | 'end_sun_offset_sign') => void;
    handleSelectChange: (value: any, name: keyof ScheduleFormData) => void;
    handleChange: (value: any, event: FormEvent<any> | ChangeEvent<any>) => void;
    onPrevious?: () => void;
    onNext?: () => void;
    errors: Record<string, string>;
    isNextDisabled: boolean;
    allEntities: Entity[];
}

const formatNumberInputValue = (value: string | number | undefined | null): number | "" => {
    if (value === undefined || value === null || value === '') { return ""; }
    const num = Number(value);
    return isNaN(num) ? "" : num;
};

const TimeTab: React.FC<TimeTabProps> = ({
    formData,
    handleCheckboxChange,
    handleTimeChange,
    handleDayChange,
    handleSunOffsetChange,
    handleSunOffsetSignChange,
    handleSelectChange,
    handleChange,
    onPrevious,
    onNext,
    isNextDisabled,
    allEntities
}) => {
    const calendarEntities = useMemo(() => {
        return (allEntities || []).filter(e => e.entity_id && e.entity_id.startsWith('calendar.'));
    }, [allEntities]);

    const handleEndSunOffsetNumberChange = (event: FormEvent<HTMLInputElement>) => { 
        const name = event.currentTarget.name as 'end_sun_offset_hours' | 'end_sun_offset_minutes'; 
        const value = event.currentTarget.value === '' ? undefined : parseInt(event.currentTarget.value, 10); 
        handleSunOffsetChange(value, name); 
    };

    const handleEndSunOffsetNumberStep = (newValue: number, name: 'end_sun_offset_hours' | 'end_sun_offset_minutes') => { 
        handleSunOffsetChange(newValue, name); 
    };

    const handleEndSunOffsetSignRadioChange = (event: FormEvent<HTMLInputElement>, checked: boolean) => { 
        if (checked) { handleSunOffsetSignChange(event.currentTarget.value as '+' | '-', 'end_sun_offset_sign'); } 
    };

    const addTimeRange = () => {
        const ranges = formData.time_ranges || [];
        const newTrig: DeviceTriggerItem = { 
            id: Date.now().toString() + '_trig', 
            entity_id: '', 
            operator: '==', 
            to_state: 'on', 
            from_state: '' 
        };
        const newItem: TimeRangeItem = {
            id: Date.now().toString(),
            start_time: '17:00',
            enable_end_time: true,
            end_time: '22:30',
            device_triggers: [newTrig]
        };
        handleSelectChange([...ranges, newItem], 'time_ranges');
    };

    const updateTimeRange = (id: string, field: keyof TimeRangeItem, val: any) => {
        const ranges = (formData.time_ranges || []).map(r => { if (r.id === id) return { ...r, [field]: val }; return r; });
        handleSelectChange(ranges, 'time_ranges');
    };

    const removeTimeRange = (id: string) => {
        const ranges = (formData.time_ranges || []).filter(r => r.id !== id);
        handleSelectChange(ranges, 'time_ranges');
    };

    const addDeviceTriggerToTimeRange = (timeRangeId: string) => {
        const ranges = (formData.time_ranges || []).map(r => {
            if (r.id === timeRangeId) {
                const trigs = r.device_triggers || [];
                const newTrig: DeviceTriggerItem = { id: Date.now().toString(), entity_id: '', operator: '==', to_state: 'on', from_state: '' };
                return { ...r, device_triggers: [...trigs, newTrig] };
            }
            return r;
        });
        handleSelectChange(ranges, 'time_ranges');
    };

    const updateTimeRangeDeviceTrigger = (timeRangeId: string, trigId: string, field: keyof DeviceTriggerItem, val: any) => {
        const ranges = (formData.time_ranges || []).map(r => {
            if (r.id === timeRangeId) {
                const trigs = (r.device_triggers || []).map(t => { if (t.id === trigId) return { ...t, [field]: val }; return t; });
                return { ...r, device_triggers: trigs };
            }
            return r;
        });
        handleSelectChange(ranges, 'time_ranges');
    };

    const removeTimeRangeDeviceTrigger = (timeRangeId: string, trigId: string) => {
        const ranges = (formData.time_ranges || []).map(r => {
            if (r.id === timeRangeId) {
                const trigs = (r.device_triggers || []).filter(t => t.id !== trigId);
                return { ...r, device_triggers: trigs };
            }
            return r;
        });
        handleSelectChange(ranges, 'time_ranges');
    };

    const addDeviceTrigger = () => {
        const triggers = formData.device_triggers || [];
        const newItem: DeviceTriggerItem = { id: Date.now().toString(), entity_id: '', operator: '==', to_state: 'on', from_state: '', entities: [] };
        handleSelectChange([...triggers, newItem], 'device_triggers');
    };

    const updateDeviceTrigger = (id: string, field: keyof DeviceTriggerItem, val: any) => {
        const triggers = (formData.device_triggers || []).map(t => { if (t.id === id) return { ...t, [field]: val }; return t; });
        handleSelectChange(triggers, 'device_triggers');
    };

    const removeDeviceTrigger = (id: string) => {
        const triggers = (formData.device_triggers || []).filter(t => t.id !== id);
        handleSelectChange(triggers, 'device_triggers');
    };

    const setDaysPreset = (days: string[]) => { ALL_DAYS.forEach(d => { const shouldBeChecked = days.includes(d.key); if (formData.days.includes(d.key) !== shouldBeChecked) { handleDayChange(d.key, shouldBeChecked); } }); };
    const selectAllDays = () => setDaysPreset(ALL_DAYS.map(d => d.key));
    const selectWeekdays = () => setDaysPreset(['mon', 'tue', 'wed', 'thu', 'fri']);
    const selectWeekends = () => setDaysPreset(['sat', 'sun']);
    const clearDays = () => setDaysPreset([]);

    const isAnyTriggerActive = formData.trigger_time_active || formData.trigger_sun_active || formData.trigger_device_active || formData.trigger_custom_active;

    return (
        <div className="pf-v5-u-p-lg">
            <Form>
                <Grid hasGutter md={6}>
                    
                    {/* --- 1. ACTIVE TRIGGERS SELECTORS --- */}
                    <GridItem span={12}>
                        <FormGroup fieldId="trigger-mode-picker" label="Active Triggers (Select one or more)" isRequired>
                            <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                <FlexItem>
                                    <Checkbox id="mode-clock" name="trigger_time_active" label="🕒 Specific Time Range" isChecked={formData.trigger_time_active} onChange={(e, checked) => handleCheckboxChange(checked, e)} />
                                </FlexItem>
                                <FlexItem>
                                    <Checkbox id="mode-sun" name="trigger_sun_active" label="☀️ Sunrise/Sunset / Solar Angle" isChecked={formData.trigger_sun_active} onChange={(e, checked) => handleCheckboxChange(checked, e)} />
                                </FlexItem>
                                <FlexItem>
                                    <Checkbox id="mode-state" name="trigger_device_active" label="⚡ Device State / Numeric" isChecked={formData.trigger_device_active} onChange={(e, checked) => handleCheckboxChange(checked, e)} />
                                </FlexItem>
                                <FlexItem>
                                    <Checkbox id="mode-event" name="trigger_custom_active" label="🔌 Custom HA Event" isChecked={formData.trigger_custom_active} onChange={(e, checked) => handleCheckboxChange(checked, e)} />
                                </FlexItem>
                            </Flex>
                        </FormGroup>
                    </GridItem>
                    
                    <GridItem span={12}><Divider className="pf-v5-u-my-sm"/></GridItem>

                    {/* --- 2. PRIMARY TIME WINDOW --- */}
                    {formData.trigger_time_active && (
                        <>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Primary Start Time" isRequired fieldId="start-time">
                                    <TimePicker id="start-time" time={formData.start_time || '09:00'} onChange={(_e, val) => handleTimeChange(val ? val.substring(0, 5) : '09:00', 'start_time')} is24Hour />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Primary End Time" fieldId="end-time">
                                    <TimePicker id="end-time" time={formData.end_time || '17:00'} onChange={(_e, val) => handleTimeChange(val ? val.substring(0, 5) : '17:00', 'end_time')} is24Hour />
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    {/* --- 3. SUN EVENT & SOLAR ELEVATION --- */}
                    {formData.trigger_sun_active && (
                        <>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Sun Event" fieldId="sun-event-select" isRequired>
                                    <FormSelect id="sun-event-select" name="sun_event" value={formData.sun_event || 'sunset'} onChange={(_event, value) => handleSelectChange(value, "sun_event")}>
                                        <FormSelectOption value="sunrise" label="Sunrise" />
                                        <FormSelectOption value="sunset" label="Sunset" />
                                    </FormSelect>
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Solar Elevation Angle (Degrees Optional)" fieldId="solar-elevation-input">
                                    <NumberInput id="solar-elevation-input" value={formatNumberInputValue(formData.solar_elevation)} min={-90} max={90} onMinus={() => handleChange(Number(formData.solar_elevation || 0) - 1, { currentTarget: { name: 'solar_elevation' } } as any)} onChange={(e) => handleChange(e.currentTarget.value, e)} onPlus={() => handleChange(Number(formData.solar_elevation || 0) + 1, { currentTarget: { name: 'solar_elevation' } } as any)} inputName="solar_elevation" widthChars={4} />
                                    <FormHelperText><HelperText><HelperTextItem>e.g., -6° (Civil Twilight)</HelperTextItem></HelperText></FormHelperText>
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    {/* --- 4. PRIMARY DEVICE TRIGGERS BLOCK --- */}
                    {formData.trigger_device_active && (
                        <>
                            {(formData.device_triggers || []).map((trig, idx) => (
                                <React.Fragment key={trig.id}>
                                    <GridItem span={12} lg={4}>
                                        <FormGroup label={`Trigger Entity ${idx + 1}`} fieldId={`evt-entity-${trig.id}`} isRequired>
                                            <SearchableEntitySelect 
                                                value={trig.entity_id}
                                                onChange={(val: string) => updateDeviceTrigger(trig.id, 'entity_id', val)}
                                                entities={allEntities}
                                            />
                                        </FormGroup>
                                    </GridItem>
                                    
                                    <GridItem span={12} lg={2}>
                                        <FormGroup label="Condition" fieldId={`evt-op-${trig.id}`}>
                                            <FormSelect id={`evt-op-${trig.id}`} value={trig.operator || '=='} onChange={(_e, val) => updateDeviceTrigger(trig.id, 'operator', val)}>
                                                <FormSelectOption value="==" label="Is Exactly" />
                                                <FormSelectOption value=">" label="Is Above (>)" />
                                                <FormSelectOption value="<" label="Is Below (<)" />
                                            </FormSelect>
                                        </FormGroup>
                                    </GridItem>

                                    <GridItem span={12} lg={3}>
                                        <FormGroup label="Target Value" fieldId={`evt-to-${trig.id}`}>
                                            <TextInput id={`evt-to-${trig.id}`} value={trig.to_state} onChange={(_e, val) => updateDeviceTrigger(trig.id, 'to_state', val)} placeholder="e.g. on, 20" />
                                        </FormGroup>
                                    </GridItem>
                                    
                                    <GridItem span={12} lg={2}>
                                        {trig.operator === '==' ? (
                                            <FormGroup label="From (Optional)" fieldId={`evt-from-${trig.id}`}>
                                                <TextInput id={`evt-from-${trig.id}`} value={trig.from_state || ''} onChange={(_e, val) => updateDeviceTrigger(trig.id, 'from_state', val)} placeholder="e.g. off" />
                                            </FormGroup>
                                        ) : <div/>}
                                    </GridItem>

                                    <GridItem span={12} lg={1} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '6px' }}>
                                        {(formData.device_triggers || []).length > 1 && (
                                            <Button variant="plain" aria-label="Remove trigger" onClick={() => removeDeviceTrigger(trig.id)}><TimesIcon /></Button>
                                        )}
                                    </GridItem>
                                </React.Fragment>
                            ))}

                            <GridItem span={12}>
                                <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addDeviceTrigger}>Add Another Device Trigger</Button>
                            </GridItem>
                        </>
                    )}

                    {/* --- 5. ADDITIONAL TIME WINDOWS (WITH EMBEDDED DEVICE TRIGGERS) --- */}
                    {formData.trigger_time_active && (
                        <>
                            {(formData.time_ranges || []).map((tr, idx) => (
                                <GridItem span={12} key={tr.id}>
                                    <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                                        <CardHeader actions={{ actions: [<Button key="remove" variant="plain" aria-label="Remove range" onClick={() => removeTimeRange(tr.id)}><TimesIcon /></Button>] }}>
                                            <b>Additional Time Window #{idx + 2}</b>
                                        </CardHeader>
                                        <CardBody>
                                            <Grid hasGutter md={6}>
                                                <GridItem span={6}>
                                                    <FormGroup label="Start Time" isRequired fieldId={`tr-start-${tr.id}`}>
                                                        <TimePicker id={`tr-start-${tr.id}`} time={tr.start_time || '17:00'} onChange={(_e, val) => updateTimeRange(tr.id, 'start_time', val ? val.substring(0,5) : '17:00')} is24Hour />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={6}>
                                                    <FormGroup label="End Time" fieldId={`tr-end-${tr.id}`}>
                                                        <TimePicker id={`tr-end-${tr.id}`} time={tr.end_time || '22:30'} onChange={(_e, val) => updateTimeRange(tr.id, 'end_time', val ? val.substring(0,5) : '22:30')} is24Hour />
                                                    </FormGroup>
                                                </GridItem>

                                                {/* Embedded Device Trigger block specifically for this sub-window */}
                                                {formData.trigger_device_active && (
                                                    <>
                                                        {(tr.device_triggers || []).map((trig, tIdx) => (
                                                            <React.Fragment key={trig.id}>
                                                                <GridItem span={12} lg={4}>
                                                                    <FormGroup label={`Window #${idx + 2} Trigger Entity ${tIdx + 1}`} fieldId={`tr-${tr.id}-evt-entity-${trig.id}`} isRequired>
                                                                        <SearchableEntitySelect 
                                                                            value={trig.entity_id}
                                                                            onChange={(val: string) => updateTimeRangeDeviceTrigger(tr.id, trig.id, 'entity_id', val)}
                                                                            entities={allEntities}
                                                                        />
                                                                    </FormGroup>
                                                                </GridItem>
                                                                <GridItem span={12} lg={2}>
                                                                    <FormGroup label="Condition" fieldId={`tr-${tr.id}-evt-op-${trig.id}`}>
                                                                        <FormSelect id={`tr-${tr.id}-evt-op-${trig.id}`} value={trig.operator || '=='} onChange={(_e, val) => updateTimeRangeDeviceTrigger(tr.id, trig.id, 'operator', val)}>
                                                                            <FormSelectOption value="==" label="Is Exactly" />
                                                                            <FormSelectOption value=">" label="Is Above (>)" />
                                                                            <FormSelectOption value="<" label="Is Below (<)" />
                                                                        </FormSelect>
                                                                    </FormGroup>
                                                                </GridItem>
                                                                <GridItem span={12} lg={3}>
                                                                    <FormGroup label="Target Value" fieldId={`tr-${tr.id}-evt-to-${trig.id}`}>
                                                                        <TextInput id={`tr-${tr.id}-evt-to-${trig.id}`} value={trig.to_state} onChange={(_e, val) => updateTimeRangeDeviceTrigger(tr.id, trig.id, 'to_state', val)} placeholder="e.g. on, 20" />
                                                                    </FormGroup>
                                                                </GridItem>
                                                                <GridItem span={12} lg={2}>
                                                                    {trig.operator === '==' ? (
                                                                        <FormGroup label="From (Optional)" fieldId={`tr-${tr.id}-evt-from-${trig.id}`}>
                                                                            <TextInput id={`tr-${tr.id}-evt-from-${trig.id}`} value={trig.from_state || ''} onChange={(_e, val) => updateTimeRangeDeviceTrigger(tr.id, trig.id, 'from_state', val)} placeholder="e.g. off" />
                                                                        </FormGroup>
                                                                    ) : <div/>}
                                                                </GridItem>
                                                                <GridItem span={12} lg={1} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '6px' }}>
                                                                    {(tr.device_triggers || []).length > 1 && (
                                                                        <Button variant="plain" aria-label="Remove trigger" onClick={() => removeTimeRangeDeviceTrigger(tr.id, trig.id)}><TimesIcon /></Button>
                                                                    )}
                                                                </GridItem>
                                                            </React.Fragment>
                                                        ))}

                                                        <GridItem span={12}>
                                                            <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={() => addDeviceTriggerToTimeRange(tr.id)}>
                                                                Add Device Trigger for Window #{idx + 2}
                                                            </Button>
                                                        </GridItem>
                                                    </>
                                                )}
                                            </Grid>
                                        </CardBody>
                                    </Card>
                                </GridItem>
                            ))}

                            <GridItem span={12}>
                                <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addTimeRange}>Add Another Time Window (Multi-Window)</Button>
                            </GridItem>
                        </>
                    )}

                    {/* --- 6. AUTO-OFF DELAY & COOLDOWN TIMERS --- */}
                    {formData.trigger_device_active && (
                        <>
                            <GridItem span={12}><Divider className="pf-v5-u-my-sm"/></GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Auto-off Delay (Seconds)" fieldId="auto-off-delay">
                                    <NumberInput id="auto-off-delay" value={formatNumberInputValue(formData.auto_off_delay)} min={0} max={86400} onMinus={() => handleChange(Math.max(0, Number(formData.auto_off_delay || 0) - 5), { currentTarget: { name: 'auto_off_delay' } } as any)} onChange={(e) => handleChange(e.currentTarget.value, e)} onPlus={() => handleChange(Number(formData.auto_off_delay || 0) + 5, { currentTarget: { name: 'auto_off_delay' } } as any)} inputName="auto_off_delay" widthChars={6} />
                                    <FormHelperText><HelperText><HelperTextItem>Turns OFF after this many seconds of inactivity. Resets if re-triggered!</HelperTextItem></HelperText></FormHelperText>
                                </FormGroup>
                            </GridItem>

                            <GridItem span={12} lg={6}>
                                <FormGroup label="Trigger Cooldown / Throttle (Seconds)" fieldId="cooldown-seconds">
                                    <NumberInput id="cooldown-seconds" value={formatNumberInputValue(formData.cooldown_seconds)} min={0} max={86400} onMinus={() => handleChange(Math.max(0, Number(formData.cooldown_seconds || 0) - 30), { currentTarget: { name: 'cooldown_seconds' } } as any)} onChange={(e) => handleChange(e.currentTarget.value, e)} onPlus={() => handleChange(Number(formData.cooldown_seconds || 0) + 30, { currentTarget: { name: 'cooldown_seconds' } } as any)} inputName="cooldown_seconds" widthChars={6} />
                                    <FormHelperText><HelperText><HelperTextItem>Prevents re-triggering more than once during this window</HelperTextItem></HelperText></FormHelperText>
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    {/* --- 7. END TIME ACTION (FIXED TIME VS SUN EVENT) --- */}
                    {(formData.trigger_time_active || formData.trigger_sun_active) && (
                        <>
                            <GridItem span={12}><Divider className="pf-v5-u-my-md"/></GridItem>
                            <GridItem span={12}>
                                <FormGroup label="End Time Action" fieldId="end-time-group"> 
                                    <Checkbox 
                                        id="enable-end-time" 
                                        name="enable_end_time" 
                                        label="Enable End Time Action (Automatically executes inverse action, e.g. Open Covers / Turn Off)" 
                                        isChecked={formData.enable_end_time} 
                                        onChange={(event, checked) => handleCheckboxChange(checked, event)} 
                                        className="pf-v5-u-mb-sm"
                                    /> 
                                </FormGroup> 
                            </GridItem>

                            {formData.enable_end_time && ( 
                                <>
                                    <GridItem span={12}>
                                        <FormGroup label="End Time Trigger Mode" fieldId="end-time-trigger-type" isStack>
                                            <Flex spaceItems={{ default: 'spaceItemsMd' }}>
                                                <FlexItem>
                                                    <Radio 
                                                        id="end-trigger-fixed-time" 
                                                        name="end_time_trigger" 
                                                        label="Fixed Time" 
                                                        value="fixed" 
                                                        isChecked={formData.end_time_trigger !== 'sun'} 
                                                        onChange={(event, checked) => { if(checked) handleChange('fixed', event); }}
                                                    />
                                                </FlexItem>
                                                <FlexItem>
                                                    <Radio 
                                                        id="end-trigger-sun-event" 
                                                        name="end_time_trigger" 
                                                        label="Sun Event (Sunrise / Sunset)" 
                                                        value="sun" 
                                                        isChecked={formData.end_time_trigger === 'sun'} 
                                                        onChange={(event, checked) => { if(checked) handleChange('sun', event); }}
                                                    />
                                                </FlexItem>
                                            </Flex>
                                        </FormGroup>
                                    </GridItem>

                                    {formData.end_time_trigger === 'sun' ? (
                                        <>
                                            <GridItem span={12} lg={6}>
                                                <FormGroup label="End Sun Event" fieldId="end-sun-event-select" isRequired>
                                                    <FormSelect id="end-sun-event-select" name="end_sun_event" value={formData.end_sun_event || 'sunset'} onChange={(_event, value) => handleSelectChange(value, "end_sun_event")}>
                                                        <FormSelectOption value="sunrise" label="Sunrise" />
                                                        <FormSelectOption value="sunset" label="Sunset" />
                                                    </FormSelect>
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={6}>
                                                <FormGroup label="End Sun Offset" fieldId="end-sun-offset-group">
                                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm'}}>
                                                        <FlexItem> 
                                                            <Radio id="end-offset-sign-plus" name="end_sun_offset_sign_radio" value="+" label="+" isChecked={formData.end_sun_offset_sign === '+'} onChange={handleEndSunOffsetSignRadioChange} /> 
                                                            <Radio id="end-offset-sign-minus" name="end_sun_offset_sign_radio" value="-" label="-" isChecked={formData.end_sun_offset_sign === '-'} onChange={handleEndSunOffsetSignRadioChange} className="pf-v5-u-ml-sm" /> 
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <NumberInput id="end-sun-offset-hours" value={formatNumberInputValue(formData.end_sun_offset_hours)} min={0} max={23} onMinus={() => handleEndSunOffsetNumberStep(Math.max(0, Number(formData.end_sun_offset_hours || 0) - 1), 'end_sun_offset_hours')} onChange={handleEndSunOffsetNumberChange} onPlus={() => handleEndSunOffsetNumberStep(Math.min(23, Number(formData.end_sun_offset_hours || 0) + 1), 'end_sun_offset_hours')} inputName="end_sun_offset_hours" widthChars={4} /> H
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <NumberInput id="end-sun-offset-minutes" value={formatNumberInputValue(formData.end_sun_offset_minutes)} min={0} max={59} onMinus={() => handleEndSunOffsetNumberStep(Math.max(0, Number(formData.end_sun_offset_minutes || 0) - 1), 'end_sun_offset_minutes')} onChange={handleEndSunOffsetNumberChange} onPlus={() => handleEndSunOffsetNumberStep(Math.min(59, Number(formData.end_sun_offset_minutes || 0) + 1), 'end_sun_offset_minutes')} inputName="end_sun_offset_minutes" widthChars={4} /> M
                                                        </FlexItem>
                                                    </Flex>
                                                    <FormHelperText>
                                                        <HelperText>
                                                            <HelperTextItem>{`Offset relative to end ${formData.end_sun_event || 'event'}`}</HelperTextItem>
                                                        </HelperText>
                                                    </FormHelperText>
                                                </FormGroup>
                                            </GridItem>
                                        </>
                                    ) : (
                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="End Time" isRequired fieldId="end-time">
                                                <TimePicker id="end-time" time={formData.end_time || '17:00'} onChange={(_e, val) => handleTimeChange(val ? val.substring(0, 5) : '17:00', 'end_time')} is24Hour />
                                            </FormGroup>
                                        </GridItem>
                                    )}
                                </>
                            )}
                        </>
                    )}

                    {/* --- 8. MODE 4: CUSTOM EVENT --- */}
                    {formData.trigger_custom_active && (
                        <>
                            <GridItem span={12}>
                                <FormGroup label="Custom Event Type" isRequired fieldId="event-type">
                                    <TextInput id="custom-event-type" name="event_type" value={formData.event_type || ''} onChange={(_e, val) => handleChange(val, _e as any)} placeholder="e.g., zha_event, deconz_event" />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12}>
                                <FormGroup label="Event Data Filter (JSON)" fieldId="event-data-filter">
                                    <TextInput id="event-data-filter" name="event_data_filter" value={formData.event_data_filter || ''} onChange={(_e, val) => handleChange(val, _e as any)} placeholder='e.g., {"command": "toggle"}' />
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    {/* --- 9. WORKDAY & CALENDAR FILTERS --- */}
                    <GridItem span={12}><Divider className="pf-v5-u-my-md"/></GridItem>

                    <GridItem span={12}>
                        <FormGroup label="HA Workday & Public Holiday Rules" fieldId="workday-rules-group">
                            <Flex spaceItems={{ default: 'spaceItemsLg' }}>
                                <FlexItem>
                                    <Checkbox id="rule-workdays" name="workday_rule_workdays" label="Allow on Normal Workdays" isChecked={formData.workday_rule_workdays} onChange={(e, checked) => handleCheckboxChange(checked, e)} />
                                </FlexItem>
                                <FlexItem>
                                    <Checkbox id="rule-weekends" name="workday_rule_weekends" label="Allow on Weekends" isChecked={formData.workday_rule_weekends} onChange={(e, checked) => handleCheckboxChange(checked, e)} />
                                </FlexItem>
                                <FlexItem>
                                    <Checkbox id="rule-holidays" name="workday_rule_holidays" label="Allow on Public Holidays" isChecked={formData.workday_rule_holidays} onChange={(e, checked) => handleCheckboxChange(checked, e)} />
                                </FlexItem>
                            </Flex>
                        </FormGroup>
                    </GridItem>

                    <GridItem span={12}>
                        <FormGroup label="HA Calendar Restriction (Auto-Pulled from HA)" fieldId="calendar-entity-input">
                            <SearchableEntitySelect 
                                value={formData.calendar_entity || ''}
                                onChange={(val: string) => handleSelectChange(val, 'calendar_entity')}
                                entities={calendarEntities}
                                placeholder="Select HA calendar entity (optional)..."
                            />
                            <FormHelperText><HelperText><HelperTextItem>Only run when this calendar entity is active ('on')</HelperTextItem></HelperText></FormHelperText>
                        </FormGroup>
                    </GridItem>

                    <GridItem span={12}>
                        <Checkbox id="boot-catchup-toggle" name="boot_catchup_enabled" label="🔄 Enable Boot/Restart State Catch-Up" isChecked={formData.boot_catchup_enabled !== false} onChange={(e, checked) => handleCheckboxChange(checked, e)} description="Enforces schedule target state immediately if system restarts inside an active schedule window." />
                    </GridItem>

                    {/* --- 10. REPEAT ON DAYS --- */}
                    {isAnyTriggerActive && (
                        <>
                            <GridItem span={12}><Divider className="pf-v5-u-my-md"/></GridItem>
                            <GridItem span={12}>
                                <FormGroup label="Repeat On Days" fieldId="days-selection" isStack isRequired>
                                    <Flex spaceItems={{ default: 'spaceItemsSm' }} className="pf-v5-u-mb-sm"> 
                                        <FlexItem><Button variant="secondary" size="sm" onClick={selectAllDays}>Daily</Button></FlexItem> 
                                        <FlexItem><Button variant="secondary" size="sm" onClick={selectWeekdays}>Weekdays</Button></FlexItem> 
                                        <FlexItem><Button variant="secondary" size="sm" onClick={selectWeekends}>Weekends</Button></FlexItem> 
                                        <FlexItem><Button variant="link" size="sm" onClick={clearDays}>Clear All</Button></FlexItem> 
                                    </Flex>
                                    <Flex spaceItems={{ default: 'spaceItemsSm' }} flexWrap={{ default: 'wrap' }}>
                                        {ALL_DAYS.map(day => ( 
                                            <FlexItem key={day.key}> 
                                                <Checkbox id={`day-${day.key}`} name={`day-${day.key}`} label={day.label} isChecked={formData.days.includes(day.key)} onChange={(_event, checked) => handleDayChange(day.key, checked)} /> 
                                            </FlexItem> 
                                        ))}
                                    </Flex>
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    <GridItem span={12} className="pf-v5-u-mt-xl"> 
                        <Flex justifyContent={{ default: 'justifyContentSpaceBetween'}}> 
                            <FlexItem> {onPrevious && <Button variant="secondary" onClick={onPrevious}>Previous: Entity</Button>} </FlexItem> 
                            <FlexItem> {onNext && <Button variant="primary" onClick={onNext} isDisabled={isNextDisabled}>Next: Review</Button>} </FlexItem> 
                        </Flex> 
                    </GridItem>
                </Grid>
            </Form>
        </div>
    );
};

export default TimeTab;