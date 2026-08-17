// src/components/tabs/ReviewTab.tsx
import React, { ChangeEvent, FormEvent, useMemo, useState, useEffect } from 'react';
import {
    Form, FormGroup, TextInput, TextArea, NumberInput, Grid, GridItem,
    DescriptionList, DescriptionListGroup, DescriptionListTerm, DescriptionListDescription,
    Button, Flex, FlexItem, Divider, Title, Label,
    FormHelperText, HelperText, HelperTextItem, Text,
    TimePicker, Checkbox, Radio
} from '@patternfly/react-core';
import { ScheduleFormData, DomainServiceInfo, DOMAIN_SERVICES, Entity } from '../../types';
import { formatTime, formatDays } from '../../utils/time';
import SearchableEntitySelect from '../SearchableEntitySelect';

const formatNumberInputValue = (value: string | number | undefined | null): number | "" => {
    if (value === undefined || value === null || value === '') { return ""; }
    const num = Number(value);
    return isNaN(num) ? "" : num;
};

const ATTRIBUTE_BLOCKLIST = [
    'friendly_name', 'icon', 'device_class', 'supported_features',
    'entity_picture', 'assumed_state', 'unit_of_measurement',
];

interface ReviewTabProps {
    formData: ScheduleFormData;
    handleChange: (value: any, event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement> | FormEvent<HTMLInputElement>) => void;
    handleSelectChange: (value: string | string[], name: string) => void;
    handleCheckboxChange: (checked: boolean, event: FormEvent<HTMLInputElement>) => void;
    onPrevious?: () => void;
    isSaving: boolean;
    entityAttributes: Record<string, any> | null;
    onAttributeClick: (key: string) => void;
    allEntities: Entity[];
}

const ReviewTab: React.FC<ReviewTabProps> = ({
    formData, handleChange, handleSelectChange, handleCheckboxChange, onPrevious, isSaving, entityAttributes, onAttributeClick, allEntities
}) => {
    const [jsonError, setJsonError] = useState<string | null>(null);

    useEffect(() => {
        if (formData.actions && formData.actions.trim() !== '') {
            try { JSON.parse(formData.actions); setJsonError(null); } catch (e: any) { setJsonError(`Invalid JSON syntax: ${e.message}`); }
        } else { setJsonError(null); }
    }, [formData.actions]);

    const handleNumberInputChange = (event: FormEvent<HTMLInputElement>) => { handleChange(event.currentTarget.value, event); };
    const handleNumberInputStep = (newValue: number, name: keyof ScheduleFormData) => { const syntheticEvent = { currentTarget: { name } } as FormEvent<HTMLInputElement>; handleChange(newValue, syntheticEvent); };

    const suggestedAttributes = useMemo(() => {
        if (!entityAttributes) return [];
        return Object.keys(entityAttributes).filter(key => !ATTRIBUTE_BLOCKLIST.includes(key)).sort();
    }, [entityAttributes]);

    const triggerSummaryText = useMemo(() => {
        const parts = [];
        if (formData.trigger_time_active) parts.push(formatTime(formData.start_time));
        if (formData.trigger_sun_active) {
            const eventName = (formData.sun_event || 'sunset').charAt(0).toUpperCase() + (formData.sun_event || 'sunset').slice(1);
            parts.push(eventName);
        }
        if (formData.trigger_device_active) {
            const cnt = formData.device_triggers?.length || 0;
            parts.push(`${cnt} Device Event${cnt !== 1 ? 's' : ''}`);
        }
        if (formData.trigger_custom_active) {
            parts.push(`HA Event (${formData.event_type})`);
        }
        return parts.join(' AND ') || 'None';
    }, [formData]);

    const displayDays = useMemo(() => formatDays(formData.days), [formData.days]);
    
    const entityNames = useMemo(() => { 
        if (!formData.entities || formData.entities.length === 0) return 'N/A'; 
        return formData.entities.map(id => { 
            const entity = allEntities.find((e: any) => e.entity_id === id); 
            return entity?.attributes?.friendly_name || id; 
        }).join(', '); 
    }, [formData.entities, allEntities]);

    const serviceName = useMemo(() => { 
        const domainInfo: DomainServiceInfo | undefined = DOMAIN_SERVICES[formData.domain]; 
        const serviceInfo = domainInfo?.services.find((s: { value: string; label: string }) => s.value === formData.service); 
        return serviceInfo?.label || formData.service || 'N/A'; 
    }, [formData.domain, formData.service]);

    const displayCondition = useMemo(() => {
        if (formData.condition_type === 'simple') {
            const parts = [];
            if (formData.enable_condition_time && formData.condition_time_start && formData.condition_time_end) {
                parts.push(`Between ${formatTime(formData.condition_time_start)} and ${formatTime(formData.condition_time_end)}`);
            }
            if (formData.enable_condition_state && formData.condition_entity && formData.condition_state) {
                const friendlyName = allEntities.find(e => e.entity_id === formData.condition_entity)?.attributes?.friendly_name || formData.condition_entity;
                parts.push(`${friendlyName} is '${formData.condition_state}'`);
            }
            return parts.length > 0 ? parts.join(' AND ') : null;
        }
        return formData.condition;
    }, [formData.condition_type, formData.enable_condition_time, formData.condition_time_start, formData.condition_time_end, formData.enable_condition_state, formData.condition_entity, formData.condition_state, formData.condition, allEntities]);

    const insertTemplateSnippet = (snippet: string) => {
        const newCond = (formData.condition || '') + snippet;
        handleChange(newCond, { currentTarget: { name: 'condition' } } as any);
    };

    return (
         <div className="pf-v5-u-p-lg">
            <Grid hasGutter>
                <GridItem span={12}>
                      <Title headingLevel="h2" size="xl" className="pf-v5-u-mb-md">Review Schedule</Title>
                      <DescriptionList isCompact columnModifier={{ default: '2Col' }}>
                         <DescriptionListGroup><DescriptionListTerm>Name</DescriptionListTerm><DescriptionListDescription>{formData.name || '(Not Set)'}</DescriptionListDescription></DescriptionListGroup>
                         
                         {/* DYNAMIC CATEGORY DISPLAY (NO PHANTOM 'GENERAL') */}
                         <DescriptionListGroup>
                             <DescriptionListTerm>Category / Tag</DescriptionListTerm>
                             <DescriptionListDescription>
                                 {formData.category ? (
                                     <Label color="purple">{formData.category}</Label>
                                 ) : (
                                     <span style={{ color: 'var(--pf-v5-global--Color--200)' }}>None</span>
                                 )}
                             </DescriptionListDescription>
                         </DescriptionListGroup>

                         <DescriptionListGroup><DescriptionListTerm>Entities</DescriptionListTerm><DescriptionListDescription>{entityNames}</DescriptionListDescription></DescriptionListGroup>
                         <DescriptionListGroup><DescriptionListTerm>Action</DescriptionListTerm><DescriptionListDescription>{serviceName}</DescriptionListDescription></DescriptionListGroup>
                         <DescriptionListGroup><DescriptionListTerm>Active Triggers</DescriptionListTerm><DescriptionListDescription><Label color="green">{triggerSummaryText}</Label></DescriptionListDescription></DescriptionListGroup>
                         
                         {formData.calendar_entity && (
                             <DescriptionListGroup><DescriptionListTerm>Calendar Restriction</DescriptionListTerm><DescriptionListDescription><Label color="blue">{formData.calendar_entity}</Label></DescriptionListDescription></DescriptionListGroup>
                         )}

                         {(formData.trigger_time_active || formData.trigger_sun_active) && (
                             <DescriptionListGroup>
                                 <DescriptionListTerm>Repeat Days</DescriptionListTerm>
                                 <DescriptionListDescription>
                                     <Flex spaceItems={{ default: 'spaceItemsXs' }} display={{ default: 'inlineFlex'}} flexWrap={{ default: 'wrap' }}>
                                         {displayDays.map(day => (<FlexItem key={day}><Label color="blue">{day}</Label></FlexItem>))}
                                     </Flex>
                                 </DescriptionListDescription>
                             </DescriptionListGroup>
                         )}

                         {Number(formData.auto_off_delay || 0) > 0 && (
                             <DescriptionListGroup><DescriptionListTerm>Auto-off Timer</DescriptionListTerm><DescriptionListDescription><Label color="orange">{formData.auto_off_delay} sec delay</Label></DescriptionListDescription></DescriptionListGroup>
                         )}

                         {displayCondition && (<DescriptionListGroup><DescriptionListTerm>Condition</DescriptionListTerm><DescriptionListDescription>{displayCondition}</DescriptionListDescription></DescriptionListGroup>)}
                    </DescriptionList>
                </GridItem>

                <GridItem span={12}><Divider className="pf-v5-u-my-lg"/></GridItem>

                 <GridItem span={12}>
                     <Title headingLevel="h2" size="xl" className="pf-v5-u-mb-md">Optional Restrictions & Conditions</Title>
                     <Form>
                        <Grid hasGutter md={6}>

                            <GridItem span={12}>
                                <FormGroup label="Condition Style" fieldId="cond-style-toggle">
                                    <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                                        <FlexItem><Radio id="style-simple" name="cond_style_radio" label="Visual Conditions (No Code)" isChecked={formData.condition_type === 'simple'} onChange={() => handleChange('simple', { currentTarget: { name: 'condition_type' } } as any)} /></FlexItem>
                                        <FlexItem><Radio id="style-template" name="cond_style_radio" label="Advanced Jinja2 Template" isChecked={formData.condition_type === 'template'} onChange={() => handleChange('template', { currentTarget: { name: 'condition_type' } } as any)} /></FlexItem>
                                    </Flex>
                                </FormGroup>
                            </GridItem>

                            {/* --- VISUAL CONDITIONS --- */}
                            {formData.condition_type === 'simple' ? (
                                <>
                                    <GridItem span={12}>
                                        <Checkbox 
                                            id="enable-cond-time" 
                                            name="enable_condition_time" 
                                            label="🌙 Restrict execution to a specific Time Window" 
                                            isChecked={formData.enable_condition_time} 
                                            onChange={(e, checked) => handleCheckboxChange(checked, e)} 
                                        />
                                    </GridItem>

                                    {formData.enable_condition_time && (
                                        <>
                                            <GridItem span={12} lg={6}>
                                                <FormGroup label="Start Time" fieldId="cond-time-start">
                                                    <TimePicker id="cond-time-start" time={formData.condition_time_start || '23:00'} onChange={(_e, val) => handleSelectChange(val ? val.substring(0,5) : '23:00', 'condition_time_start')} is24Hour />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={6}>
                                                <FormGroup label="End Time" fieldId="cond-time-end">
                                                    <TimePicker id="cond-time-end" time={formData.condition_time_end || '03:00'} onChange={(_e, val) => handleSelectChange(val ? val.substring(0,5) : '03:00', 'condition_time_end')} is24Hour />
                                                </FormGroup>
                                            </GridItem>
                                        </>
                                    )}

                                    <GridItem span={12}><Divider className="pf-v5-u-my-xs"/></GridItem>

                                    <GridItem span={12}>
                                        <Checkbox 
                                            id="enable-cond-state" 
                                            name="enable_condition_state" 
                                            label="📺 Restrict execution based on a Device / Entity state" 
                                            isChecked={formData.enable_condition_state} 
                                            onChange={(e, checked) => handleCheckboxChange(checked, e)} 
                                        />
                                    </GridItem>

                                    {formData.enable_condition_state && (
                                        <>
                                            <GridItem span={12} lg={8}>
                                                <FormGroup label="If Entity..." fieldId="cond-entity">
                                                    <SearchableEntitySelect 
                                                        value={formData.condition_entity || ''}
                                                        onChange={(val: string) => handleSelectChange(val, 'condition_entity')}
                                                        entities={allEntities}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={4}>
                                                <FormGroup label="...is in State" fieldId="cond-state">
                                                    <TextInput id="cond-state" name="condition_state" value={formData.condition_state || ''} onChange={(_e, val) => handleChange(val, _e as any)} placeholder="e.g., playing, on, home" />
                                                </FormGroup>
                                            </GridItem>
                                        </>
                                    )}
                                </>
                            ) : (
                                <GridItem span={12}>
                                    <FormGroup label="Condition (Jinja2 Template)" fieldId="condition-input">
                                        <TextInput type="text" id="condition-input" name="condition" value={formData.condition || ''} onChange={(_event, value) => handleChange(value, _event as ChangeEvent<HTMLInputElement>)} placeholder="e.g., {{ is_state('sun.sun', 'below_horizon') }}" />
                                        
                                        <Flex spaceItems={{ default: 'spaceItemsXs' }} className="pf-v5-u-mt-xs">
                                            <FlexItem><Text component="small"><b>Syntax Snippets:</b></Text></FlexItem>
                                            <FlexItem><Button variant="link" isInline onClick={() => insertTemplateSnippet("{{ is_state('entity_id', 'on') }}")}>is_state()</Button></FlexItem>
                                            <FlexItem><Button variant="link" isInline onClick={() => insertTemplateSnippet("{{ states('sensor.temp') | float > 20 }}")}>Numeric Check</Button></FlexItem>
                                        </Flex>
                                    </FormGroup>
                                </GridItem>
                            )}

                             <GridItem span={12} lg={6}>
                                 <FormGroup label="Random Delay Window (Minutes)" fieldId="random-window-input">
                                    <NumberInput id="random-window-input" value={formatNumberInputValue(formData.random_window)} min={0} max={1440} onMinus={() => handleNumberInputStep(Math.max(0, Number(formData.random_window || 0) - 1), 'random_window')} onChange={handleNumberInputChange} onPlus={() => handleNumberInputStep(Math.min(1440, Number(formData.random_window || 0) + 1), 'random_window')} inputName="random_window" widthChars={5} />
                                </FormGroup>
                            </GridItem>
                             
                             <GridItem span={12}>
                                <FormGroup label="Custom Actions (Advanced - JSON)" fieldId="actions-input">
                                     <TextArea id="actions-input" name="actions" value={formData.actions || ''} validated={jsonError ? 'error' : 'default'} onChange={(_event, value) => handleChange(value, _event as ChangeEvent<HTMLTextAreaElement>)} rows={3} placeholder='e.g., {"brightness_pct": 80}' />
                                     <FormHelperText>
                                         <HelperText>{jsonError ? (<HelperTextItem variant="error">{jsonError}</HelperTextItem>) : (<HelperTextItem>Optional valid JSON object merged directly with service call.</HelperTextItem>)}</HelperText>
                                     </FormHelperText>
                                </FormGroup>
                                {suggestedAttributes.length > 0 && (
                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }} className="pf-v5-u-mt-sm">
                                        <FlexItem><Text component="small"><b>Attribute Suggestions:</b></Text></FlexItem>
                                        {suggestedAttributes.map(key => (
                                            <FlexItem key={key}><Button variant="link" isInline onClick={() => onAttributeClick(key)}>{key}</Button></FlexItem>
                                        ))}
                                    </Flex>
                                )}
                            </GridItem>
                        </Grid>
                    </Form>
                 </GridItem>
                 <GridItem span={12} className="pf-v5-u-mt-xl"> <Flex justifyContent={{ default: 'justifyContentSpaceBetween'}}> <FlexItem> {onPrevious && <Button variant="secondary" onClick={onPrevious} isDisabled={isSaving}>Previous: Trigger</Button>} </FlexItem> </Flex> </GridItem>
            </Grid>
        </div>
    );
};

export default ReviewTab;