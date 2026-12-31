import React, { useState, useMemo } from 'react';
import {
    Card, CardBody, Grid, GridItem, FormGroup, NumberInput, TextInput,
    Checkbox, TimePicker, Flex, FlexItem, Divider, Label, ExpandableSection, Button
} from '@patternfly/react-core';
import { ShieldAltIcon, BoltIcon, ClockIcon } from '@patternfly/react-icons';
import { DynamicControlConfig, Entity, HomeSettings } from '../../../types';
import SearchableEntitySelect from '../../SearchableEntitySelect';

const fmtNum = (val: string | number | undefined | null): number | '' => {
    if (val === undefined || val === null || val === '') return '';
    const n = Number(val);
    return isNaN(n) ? '' : n;
};

interface AdaptiveOverridesSectionProps {
    config: DynamicControlConfig;
    update: (field: keyof DynamicControlConfig, val: any) => void;
    onChangeConfig?: (next: DynamicControlConfig) => void;
    allEntities: Entity[];
    presenceCandidates: Entity[];
    homeSettings?: HomeSettings | null;
}

export const AdaptiveOverridesSection: React.FC<AdaptiveOverridesSectionProps> = ({
    config,
    update,
    onChangeConfig,
    allEntities,
    presenceCandidates,
    homeSettings,
}) => {
    const [presencePickerVal, setPresencePickerVal] = useState('');

    const activeLabels = useMemo(() => {
        const list: string[] = [];
        if (config.pause_entity) list.push('Force Pause');
        if (config.manual_override_enabled !== false) list.push('Manual Override');
        if (config.enable_alarm_control) list.push('Alarm Gate');
        if (config.resident_sensor) list.push('Resident Sleep');
        if ((config.presence_entities || []).length > 0) list.push('Presence');
        return list;
    }, [config]);

    const [isExpanded, setIsExpanded] = useState<boolean>(false);

    const addPresenceEntity = (eid: string) => {
        if (!eid) return;
        const curr = config.presence_entities || [];
        if (!curr.includes(eid)) {
            update('presence_entities', [...curr, eid]);
        }
        setPresencePickerVal('');
    };

    const removePresenceEntity = (eid: string) => {
        update('presence_entities', (config.presence_entities || []).filter(p => p !== eid));
    };

    return (
        <GridItem span={12}>
            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                <CardBody>
                    <ExpandableSection
                        isExpanded={isExpanded}
                        onToggle={(_e, expanded) => setIsExpanded(expanded)}
                        toggleContent={
                            <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                <FlexItem><ShieldAltIcon style={{ color: '#F59E0B' }} /></FlexItem>
                                <FlexItem><b>3. Overrides &amp; Safety (Optional)</b></FlexItem>
                                <FlexItem>
                                    <Label isCompact color={activeLabels.length > 0 ? 'gold' : 'grey'}>
                                        {activeLabels.length > 0 ? `${activeLabels.length} active: ${activeLabels.join(', ')}` : 'None configured'}
                                    </Label>
                                </FlexItem>
                            </Flex>
                        }
                    >
                        {homeSettings && onChangeConfig && (
                            <Flex
                                justifyContent={{ default: 'justifyContentSpaceBetween' }}
                                alignItems={{ default: 'alignItemsCenter' }}
                                className="pf-v5-u-mt-sm pf-v5-u-p-sm"
                                style={{ backgroundColor: '#0F172A', border: '1px solid #334155', borderRadius: '8px' }}
                            >
                                <FlexItem style={{ fontSize: '12px', color: '#CBD5E1' }}>
                                    🏠 <b>Home Defaults:</b> {homeSettings.house.default_movement_threshold}% min move · {homeSettings.house.default_evening_hold_elevation}° evening hold · {homeSettings.house.default_manual_override_minutes}m override · Ceiling {homeSettings.house.default_manual_close_acts_as_ceiling ? 'ON' : 'OFF'}
                                    {homeSettings.enabled_features.global_pause && homeSettings.global_pause.pause_entity ? ` · Pause: ${homeSettings.global_pause.pause_entity}` : ''}
                                </FlexItem>
                                <FlexItem>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => onChangeConfig({
                                            ...config,
                                            movement_threshold: homeSettings.house.default_movement_threshold,
                                            evening_hold_elevation: homeSettings.house.default_evening_hold_elevation,
                                            manual_override_minutes: homeSettings.house.default_manual_override_minutes,
                                            drive_time_seconds: homeSettings.house.default_drive_time_seconds,
                                            manual_close_acts_as_ceiling: homeSettings.house.default_manual_close_acts_as_ceiling,
                                            pause_entity: homeSettings.enabled_features.global_pause ? homeSettings.global_pause.pause_entity : config.pause_entity,
                                            pause_state: homeSettings.enabled_features.global_pause ? homeSettings.global_pause.pause_state : config.pause_state,
                                        })}
                                    >
                                        Apply Home Defaults
                                    </Button>
                                </FlexItem>
                            </Flex>
                        )}
                        <Grid hasGutter md={6} className="pf-v5-u-mt-md">
                            {/* Force Pause */}
                            <GridItem span={12} lg={7}>
                                <FormGroup label="⏸️ Force Pause Entity (e.g. Party / Guest Toggle)" fieldId="dyn-pause-ent">
                                    <SearchableEntitySelect
                                        value={config.pause_entity || ''}
                                        onChange={(val) => update('pause_entity', val)}
                                        entities={allEntities}
                                        placeholder="Select input_boolean / switch to pause automation..."
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={5}>
                                <FormGroup label="Pause When State Equals" fieldId="dyn-pause-state">
                                    <TextInput id="dyn-pause-state" value={config.pause_state || 'on'} onChange={(_e, val) => update('pause_state', val)} placeholder="on" />
                                </FormGroup>
                            </GridItem>

                            <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>

                            {/* Manual Override */}
                            <GridItem span={12}>
                                <Checkbox
                                    id="dyn-man-override"
                                    label="🖐️ Pause Automation on Manual Override (Detect wall switch / app changes)"
                                    isChecked={config.manual_override_enabled !== false}
                                    onChange={(_e, checked) => update('manual_override_enabled', checked)}
                                />
                            </GridItem>
                            {config.manual_override_enabled !== false && (
                                <>
                                    <GridItem span={12} lg={4}>
                                        <FormGroup label="Pause Duration (Min, 0 = Until Reset)" fieldId="dyn-man-mins">
                                            <NumberInput
                                                id="dyn-man-mins"
                                                value={fmtNum(config.manual_override_minutes ?? 60)}
                                                min={0}
                                                max={1440}
                                                onMinus={() => update('manual_override_minutes', Math.max(0, Number(config.manual_override_minutes ?? 60) - 15))}
                                                onPlus={() => update('manual_override_minutes', Math.min(1440, Number(config.manual_override_minutes ?? 60) + 15))}
                                                onChange={(e) => update('manual_override_minutes', Math.max(0, Number(e.currentTarget.value) || 0))}
                                                widthChars={5}
                                            />
                                        </FormGroup>
                                    </GridItem>
                                    <GridItem span={12} lg={4}>
                                        <FormGroup label="Motor Drive Grace Period (Sec)" fieldId="dyn-drive-sec">
                                            <NumberInput
                                                id="dyn-drive-sec"
                                                value={fmtNum(config.drive_time_seconds ?? 45)}
                                                min={5}
                                                max={180}
                                                onMinus={() => update('drive_time_seconds', Math.max(5, Number(config.drive_time_seconds ?? 45) - 5))}
                                                onPlus={() => update('drive_time_seconds', Math.min(180, Number(config.drive_time_seconds ?? 45) + 5))}
                                                onChange={(e) => update('drive_time_seconds', Number(e.currentTarget.value) || 45)}
                                                widthChars={4}
                                            />
                                        </FormGroup>
                                    </GridItem>
                                    <GridItem span={12} lg={4}>
                                        <FormGroup label="Daily Reset Time (Optional)" fieldId="dyn-man-reset">
                                            <TimePicker
                                                time={config.manual_override_reset_time || ''}
                                                onChange={(_e, t) => update('manual_override_reset_time', t)}
                                                is24Hour
                                            />
                                        </FormGroup>
                                    </GridItem>
                                    <GridItem span={12}>
                                        <Checkbox
                                            id="dyn-manual-ceiling"
                                            label="🎚️ Manual Close Acts as Shading Ceiling (never open higher while sun is active; still opens when sun clears)"
                                            isChecked={!!config.manual_close_acts_as_ceiling}
                                            onChange={(_e, checked) => update('manual_close_acts_as_ceiling', checked)}
                                        />
                                    </GridItem>
                                </>
                            )}

                            <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>

                            {/* Alarm Control Gate */}
                            <GridItem span={12}>
                                <Checkbox
                                    id="dyn-enable-alarm"
                                    label="🚨 Only Run When Alarm Matches State (e.g. Armed Away)"
                                    isChecked={!!config.enable_alarm_control}
                                    onChange={(_e, checked) => update('enable_alarm_control', checked)}
                                />
                            </GridItem>
                            {config.enable_alarm_control && (
                                <>
                                    <GridItem span={12} lg={7}>
                                        <FormGroup label="Alarm Entity" fieldId="dyn-alarm-ent">
                                            <SearchableEntitySelect
                                                value={config.alarm_entity || ''}
                                                onChange={(val) => update('alarm_entity', val)}
                                                entities={allEntities}
                                                placeholder="e.g. sensor.ultrasync_area1state"
                                            />
                                        </FormGroup>
                                    </GridItem>
                                    <GridItem span={12} lg={5}>
                                        <FormGroup label="Required Alarm State" fieldId="dyn-alarm-req">
                                            <TextInput id="dyn-alarm-req" value={config.alarm_required_state || 'Armed Away'} onChange={(_e, val) => update('alarm_required_state', val)} />
                                        </FormGroup>
                                    </GridItem>
                                </>
                            )}

                            {/* Resident Sleep Sensor */}
                            <GridItem span={12} lg={5}>
                                <FormGroup label="😴 Resident Asleep Sensor (Privacy Hold)" fieldId="dyn-res-sensor">
                                    <SearchableEntitySelect
                                        value={config.resident_sensor || ''}
                                        onChange={(val) => update('resident_sensor', val)}
                                        entities={allEntities}
                                        placeholder="Optional sleep / bed occupancy sensor..."
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={3}>
                                <FormGroup label="Asleep State" fieldId="dyn-res-state">
                                    <TextInput id="dyn-res-state" value={config.resident_sleep_state || 'on'} onChange={(_e, val) => update('resident_sleep_state', val)} placeholder="on" />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={4}>
                                <FormGroup label="Sleep Hold Position % (Covers)" fieldId="dyn-res-pos">
                                    <TextInput id="dyn-res-pos" type="number" value={config.resident_sleep_position !== undefined ? String(config.resident_sleep_position) : ''} onChange={(_e, val) => update('resident_sleep_position', val)} placeholder="e.g. 0 (closed)" />
                                </FormGroup>
                            </GridItem>

                            {/* Presence / Occupancy */}
                            <GridItem span={12}>
                                <FormGroup label="👥 Presence / Occupancy Entities (Comfort vs. Away)" fieldId="dyn-presence-picker">
                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }} className="pf-v5-u-mb-xs">
                                        {(config.presence_entities || []).map(p => (
                                            <FlexItem key={p}>
                                                <Label color="cyan" icon={<BoltIcon />} onClose={() => removePresenceEntity(p)}>
                                                    {p}
                                                </Label>
                                            </FlexItem>
                                        ))}
                                    </Flex>
                                    <SearchableEntitySelect
                                        value={presencePickerVal}
                                        onChange={(val) => addPresenceEntity(val)}
                                        entities={presenceCandidates}
                                        placeholder="+ Add person, device_tracker, or occupancy sensor..."
                                    />
                                </FormGroup>
                            </GridItem>

                            <GridItem span={12}>
                                <div style={{ fontSize: '12px', color: 'var(--pf-v5-global--Color--200)' }}>
                                    <ClockIcon /> <b>Priority order:</b> Force Pause → Tab 1 Safety Guards → Manual Override → Alarm / Sleep / Presence → Thresholds → Control Profile.
                                </div>
                            </GridItem>
                        </Grid>
                    </ExpandableSection>
                </CardBody>
            </Card>
        </GridItem>
    );
};
