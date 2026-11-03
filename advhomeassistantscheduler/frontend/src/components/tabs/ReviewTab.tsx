// scheduler_unified/frontend/src/components/tabs/ReviewTab.tsx
import React, { ChangeEvent, FormEvent, useMemo, useState, useEffect } from 'react';
import {
    Form, FormGroup, TextArea, NumberInput, Grid, GridItem,
    DescriptionList, DescriptionListGroup, DescriptionListTerm, DescriptionListDescription,
    Button, Flex, FlexItem, Divider, Title, Label,
    FormHelperText, HelperText, HelperTextItem, Text, Checkbox
} from '@patternfly/react-core';
import { ClockIcon, RedoIcon } from '@patternfly/react-icons';
import { ScheduleFormData, DOMAIN_SERVICES, Entity, HaServicesCatalog } from '../../types';
import { formatTime, formatDays } from '../../utils/time';

const formatNumberInputValue = (value: string | number | undefined | null): number | "" => {
    if (value === undefined || value === null || value === '') return "";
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
    handleSelectChange: (value: any, name: string) => void;
    handleCheckboxChange?: (checked: boolean, event: FormEvent<HTMLInputElement>) => void;
    onPrevious?: () => void;
    isSaving: boolean;
    entityAttributes: Record<string, any> | null;
    onAttributeClick: (key: string) => void;
    allEntities: Entity[];
    haServicesCatalog: HaServicesCatalog;
}

const ReviewTab: React.FC<ReviewTabProps> = ({
    formData,
    handleChange,
    handleSelectChange,
    onPrevious,
    isSaving,
    entityAttributes,
    onAttributeClick,
    allEntities,
    haServicesCatalog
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

    const displayDays = useMemo(() => formatDays(formData.days), [formData.days]);
    
    const entityNames = useMemo(() => { 
        if (!formData.entities || formData.entities.length === 0) return 'Service-level / None'; 
        return formData.entities.map(id => { 
            const entity = allEntities.find((e: any) => e.entity_id === id); 
            return entity?.attributes?.friendly_name || id; 
        }).join(', '); 
    }, [formData.entities, allEntities]);

    const serviceName = useMemo(() => { 
        const domainInfo = haServicesCatalog?.domains?.[formData.domain] || DOMAIN_SERVICES[formData.domain]?.services || []; 
        const serviceInfo = domainInfo.find((s: any) => s.value === formData.service); 
        return serviceInfo?.label || formData.service || 'N/A'; 
    }, [haServicesCatalog, formData.domain, formData.service]);

    const isOvernightStandard = useMemo(() => {
        if (!formData.start_time || !formData.end_time || !formData.enable_end_time) return false;
        return formData.end_time <= formData.start_time;
    }, [formData.start_time, formData.end_time, formData.enable_end_time]);

    return (
         <div className="pf-v5-u-p-lg">
            <Grid hasGutter>
                <GridItem span={12}>
                      <Title headingLevel="h2" size="xl" className="pf-v5-u-mb-md">Schedule Summary Review</Title>
                      <DescriptionList isCompact columnModifier={{ default: '2Col' }}>
                         <DescriptionListGroup><DescriptionListTerm>Name</DescriptionListTerm><DescriptionListDescription>{formData.name || '(Not Set)'}</DescriptionListDescription></DescriptionListGroup>
                         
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

                         <DescriptionListGroup><DescriptionListTerm>Master Action</DescriptionListTerm><DescriptionListDescription>{serviceName}</DescriptionListDescription></DescriptionListGroup>
                         <DescriptionListGroup><DescriptionListTerm>Master Target Entities</DescriptionListTerm><DescriptionListDescription>{entityNames}</DescriptionListDescription></DescriptionListGroup>

                         {formData.use_choose_mode ? (
                             <DescriptionListGroup>
                                 <DescriptionListTerm>Choose Mode Branches</DescriptionListTerm>
                                 <DescriptionListDescription>
                                     <ul style={{ paddingLeft: '1rem', margin: 0 }}>
                                         {(formData.choose_options || []).map((opt) => {
                                             const isOvernight = opt.enable_end_time && opt.end_time && opt.start_time && opt.end_time <= opt.start_time;
                                             return (
                                                 <li key={opt.id} style={{ marginBottom: '6px' }}>
                                                     <b>{opt.name}:</b> {opt.service ? `[Action: ${opt.service}] ` : ''}
                                                     {opt.sun_event ? `Sun ${opt.sun_event}` : opt.start_time}
                                                     {opt.enable_end_time ? ` → Close ${opt.end_time || opt.end_sun_event}` : ''}
                                                     {opt.end_service ? ` [Close Action: ${opt.end_service}]` : ''}
                                                     {isOvernight ? ' (Overnight +1d)' : ''}
                                                     {opt.condition_rules && opt.condition_rules.length > 0 && ` (${opt.condition_rules.length} condition rule(s))`}
                                                     {opt.condition_template && ` [Custom Template]`}
                                                 </li>
                                             );
                                         })}
                                     </ul>
                                 </DescriptionListDescription>
                             </DescriptionListGroup>
                         ) : (
                             <DescriptionListGroup>
                                 <DescriptionListTerm>Triggers & Start Time</DescriptionListTerm>
                                 <DescriptionListDescription>
                                     {formData.trigger_sun_active ? (formData.sun_event ? `Sun ${formData.sun_event}` : 'Sun Event') : formatTime(formData.start_time)}
                                     {formData.enable_end_time && (
                                         <span> &rarr; End {formatTime(formData.end_time)} {isOvernightStandard && <Label isCompact color="blue" icon={<ClockIcon />}>Overnight</Label>}</span>
                                     )}
                                     {formData.end_service && <span> [End Action: {formData.end_service}]</span>}
                                 </DescriptionListDescription>
                             </DescriptionListGroup>
                         )}

                         <DescriptionListGroup>
                             <DescriptionListTerm>Repeat Days</DescriptionListTerm>
                             <DescriptionListDescription>
                                 <Flex spaceItems={{ default: 'spaceItemsXs' }} display={{ default: 'inlineFlex'}} flexWrap={{ default: 'wrap' }}>
                                     {displayDays.map(day => (<FlexItem key={day}><Label color="blue">{day}</Label></FlexItem>))}
                                 </Flex>
                             </DescriptionListDescription>
                         </DescriptionListGroup>

                         <DescriptionListGroup>
                             <DescriptionListTerm>Boot Catch-Up</DescriptionListTerm>
                             <DescriptionListDescription>
                                 <Label color={formData.boot_catchup_enabled !== false ? "green" : "grey"}>
                                     {formData.boot_catchup_enabled !== false ? "🔄 Enabled" : "Disabled"}
                                 </Label>
                             </DescriptionListDescription>
                         </DescriptionListGroup>

                         {formData.enable_retry && (
                             <DescriptionListGroup>
                                 <DescriptionListTerm>State Verification & Retry</DescriptionListTerm>
                                 <DescriptionListDescription>
                                     <Label color="gold" icon={<RedoIcon />}>
                                         {formData.retry_attempts || 1}x Retry after {formData.retry_delay || 30}s
                                     </Label>
                                 </DescriptionListDescription>
                             </DescriptionListGroup>
                         )}

                         {formData.ai_config?.enabled && (
                             <DescriptionListGroup><DescriptionListTerm>AI Vision Analysis</DescriptionListTerm><DescriptionListDescription><Label color="blue">🤖 Enabled ({formData.ai_config.provider_type})</Label></DescriptionListDescription></DescriptionListGroup>
                         )}

                         {formData.notification_config?.enabled && (
                             <DescriptionListGroup><DescriptionListTerm>Mobile Notification</DescriptionListTerm><DescriptionListDescription><Label color="gold">📱 {formData.notification_config.service}</Label></DescriptionListDescription></DescriptionListGroup>
                         )}

                         {formData.entity_guards && formData.entity_guards.length > 0 && (
                             <DescriptionListGroup>
                                 <DescriptionListTerm>Safety Guards / Interlocks</DescriptionListTerm>
                                 <DescriptionListDescription>
                                     <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }}>
                                         {formData.entity_guards.map(g => (
                                             <FlexItem key={g.id}>
                                                 <Label color="gold">🛡️ {g.target_entity.split('.')[1]} &rarr; {g.guard_sensor.split('.')[1] || g.guard_sensor} ({g.allowed_state})</Label>
                                             </FlexItem>
                                         ))}
                                     </Flex>
                                 </DescriptionListDescription>
                             </DescriptionListGroup>
                         )}
                    </DescriptionList>
                </GridItem>

                <GridItem span={12}><Divider className="pf-v5-u-my-lg"/></GridItem>

                {/* --- OPERATIONAL TUNING & ADVANCED OPTIONS --- */}
                <GridItem span={12}>
                     <Title headingLevel="h2" size="xl" className="pf-v5-u-mb-md">Operational Options & Payload</Title>
                     <Form>
                        <Grid hasGutter md={6}>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Cooldown Throttle (Seconds between runs)" fieldId="cooldown-input">
                                    <NumberInput
                                        id="cooldown-input"
                                        value={formatNumberInputValue(formData.cooldown_seconds ?? 0)}
                                        min={0}
                                        max={3600}
                                        onMinus={() => handleNumberInputStep(Math.max(0, Number(formData.cooldown_seconds || 0) - 5), 'cooldown_seconds')}
                                        onChange={handleNumberInputChange}
                                        onPlus={() => handleNumberInputStep(Number(formData.cooldown_seconds || 0) + 5, 'cooldown_seconds')}
                                        inputName="cooldown_seconds"
                                        widthChars={5}
                                    />
                                </FormGroup>
                            </GridItem>

                            <GridItem span={12} lg={6}>
                                <FormGroup label="Random Delay Window (Minutes)" fieldId="random-window-input">
                                    <NumberInput
                                        id="random-window-input"
                                        value={formatNumberInputValue(formData.random_window)}
                                        min={0}
                                        max={1440}
                                        onMinus={() => handleNumberInputStep(Math.max(0, Number(formData.random_window || 0) - 1), 'random_window')}
                                        onChange={handleNumberInputChange}
                                        onPlus={() => handleNumberInputStep(Math.min(1440, Number(formData.random_window || 0) + 1), 'random_window')}
                                        inputName="random_window"
                                        widthChars={5}
                                    />
                                </FormGroup>
                            </GridItem>

                            {/* --- VERIFICATION & RETRY ON MISSED COMMANDS --- */}
                            <GridItem span={12}>
                                <Checkbox
                                    id="enable-retry-toggle"
                                    label="🔁 Enable Verification & Retry on missed commands"
                                    isChecked={formData.enable_retry}
                                    onChange={(_e, checked) => handleSelectChange(checked, 'enable_retry')}
                                    description="After sending commands, the scheduler pauses to allow physical travel, then inspects live entity states. If an RFLink or wireless command was missed, it automatically resends the command strictly to the unreached entities."
                                />
                            </GridItem>

                            {formData.enable_retry && (
                                <>
                                    <GridItem span={12} lg={6}>
                                        <FormGroup label="Verification Delay (Seconds to wait before inspecting state)" fieldId="retry-delay-input">
                                            <NumberInput
                                                id="retry-delay-input"
                                                value={formatNumberInputValue(formData.retry_delay ?? 30)}
                                                min={5}
                                                max={120}
                                                onMinus={() => handleNumberInputStep(Math.max(5, Number(formData.retry_delay || 30) - 5), 'retry_delay')}
                                                onChange={handleNumberInputChange}
                                                onPlus={() => handleNumberInputStep(Math.min(120, Number(formData.retry_delay || 30) + 5), 'retry_delay')}
                                                inputName="retry_delay"
                                                widthChars={4}
                                            />
                                            <FormHelperText>
                                                <HelperText><HelperTextItem>Give covers enough time to travel to their destination before checking state (default: 30s).</HelperTextItem></HelperText>
                                            </FormHelperText>
                                        </FormGroup>
                                    </GridItem>

                                    <GridItem span={12} lg={6}>
                                        <FormGroup label="Max Retry Attempts" fieldId="retry-attempts-input">
                                            <NumberInput
                                                id="retry-attempts-input"
                                                value={formatNumberInputValue(formData.retry_attempts ?? 1)}
                                                min={1}
                                                max={3}
                                                onMinus={() => handleNumberInputStep(Math.max(1, Number(formData.retry_attempts || 1) - 1), 'retry_attempts')}
                                                onChange={handleNumberInputChange}
                                                onPlus={() => handleNumberInputStep(Math.min(3, Number(formData.retry_attempts || 1) + 1), 'retry_attempts')}
                                                inputName="retry_attempts"
                                                widthChars={3}
                                            />
                                            <FormHelperText>
                                                <HelperText><HelperTextItem>Number of times to re-check and resend to unreached devices (1 to 3 attempts).</HelperTextItem></HelperText>
                                            </FormHelperText>
                                        </FormGroup>
                                    </GridItem>
                                </>
                            )}

                            <GridItem span={12}>
                                <Checkbox
                                    id="boot-catchup-toggle"
                                    label="🔄 Boot Catch-Up (Enforce schedule state if Home Assistant restarts inside an active window)"
                                    isChecked={formData.boot_catchup_enabled !== false}
                                    onChange={(_e, checked) => handleSelectChange(checked, 'boot_catchup_enabled')}
                                    description="If enabled and Home Assistant reboots during an active daytime/heating window, the scheduler checks your devices and automatically triggers the start action if they are not already in the target state."
                                />
                            </GridItem>

                            <GridItem span={12}>
                                <Checkbox
                                    id="silent-log-toggle"
                                    label="🤫 Silent Logging (Do not flood traces with routine scheduled executions)"
                                    isChecked={formData.silent_log}
                                    onChange={(_e, checked) => handleSelectChange(checked, 'silent_log')}
                                />
                            </GridItem>

                            <GridItem span={12}>
                                <FormGroup label="Custom Actions Payload (JSON - Merged with Service Call)" fieldId="actions-input">
                                     <TextArea
                                        id="actions-input"
                                        name="actions"
                                        value={formData.actions || ''}
                                        validated={jsonError ? 'error' : 'default'}
                                        onChange={(_event, value) => handleChange(value, _event as ChangeEvent<HTMLTextAreaElement>)}
                                        rows={3}
                                        placeholder='e.g. {"brightness_pct": 80, "transition": 3}'
                                     />
                                     <FormHelperText>
                                         <HelperText>{jsonError ? (<HelperTextItem variant="error">{jsonError}</HelperTextItem>) : (<HelperTextItem>Optional JSON dictionary sent directly to Home Assistant when the service is called.</HelperTextItem>)}</HelperText>
                                     </FormHelperText>
                                </FormGroup>
                                {suggestedAttributes.length > 0 && (
                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }} className="pf-v5-u-mt-sm">
                                        <FlexItem><Text component="small" style={{ fontWeight: 'bold' }}>Entity Attribute Suggestions:</Text></FlexItem>
                                        {suggestedAttributes.map(key => (
                                            <FlexItem key={key}><Button variant="link" isInline onClick={() => onAttributeClick(key)}>{key}</Button></FlexItem>
                                        ))}
                                    </Flex>
                                )}
                            </GridItem>
                        </Grid>
                    </Form>
                 </GridItem>
                 
                 <GridItem span={12} className="pf-v5-u-mt-xl">
                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween'}}>
                        <FlexItem>
                            {onPrevious && <Button variant="secondary" onClick={onPrevious} isDisabled={isSaving}>Previous: Triggers & Conditions</Button>}
                        </FlexItem>
                    </Flex>
                 </GridItem>
            </Grid>
        </div>
    );
};

export default ReviewTab;