import React, { useState } from 'react';
import {
    Card, CardHeader, CardBody, Grid, GridItem, FormGroup, FormSelect,
    FormSelectOption, NumberInput, TextInput, Checkbox, TimePicker,
    Button, Flex, FlexItem, Divider
} from '@patternfly/react-core';
import { FilterIcon, PlusCircleIcon, TimesIcon } from '@patternfly/react-icons';
import { DynamicControlConfig, HysteresisRuleItem, Entity, HomeSettings } from '../../../types';
import SearchableEntitySelect from '../../SearchableEntitySelect';

const fmtNum = (val: string | number | undefined | null): number | '' => {
    if (val === undefined || val === null || val === '') return '';
    const n = Number(val);
    return isNaN(n) ? '' : n;
};

interface AdaptiveThresholdsSectionProps {
    config: DynamicControlConfig;
    update: (field: keyof DynamicControlConfig, val: any) => void;
    onChangeConfig?: (next: DynamicControlConfig) => void;
    addHysteresisRule: () => void;
    addManagedSunshineRule?: () => void;
    updateHysteresisRule: (ruleIdx: number, field: keyof HysteresisRuleItem, val: any) => void;
    removeHysteresisRule: (ruleIdx: number) => void;
    sensorEntities: Entity[];
    homeSettings?: HomeSettings | null;
}

export const AdaptiveThresholdsSection: React.FC<AdaptiveThresholdsSectionProps> = ({
    config,
    update,
    onChangeConfig,
    addHysteresisRule,
    addManagedSunshineRule,
    updateHysteresisRule,
    removeHysteresisRule,
    sensorEntities,
    homeSettings,
}) => {
    const [expandedFallbacks, setExpandedFallbacks] = useState<Record<number, boolean>>({});
    const showForecastSection = !homeSettings || homeSettings.enabled_features.solar_forecast || Boolean(config.forecast_boost_enabled);
    return (
        <GridItem span={12}>
            <Card isFlat style={{ border: '1px solid #38BDF8', backgroundColor: '#1E1E1E' }}>
                <CardHeader>
                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                        <FlexItem><FilterIcon style={{ color: '#38BDF8' }} /></FlexItem>
                        <FlexItem><b>2. Active Window, Thresholds &amp; Forecast Boost</b></FlexItem>
                    </Flex>
                </CardHeader>
                <CardBody>
                    <Grid hasGutter md={6} className="pf-v5-u-mb-md">
                        <GridItem span={6} lg={3}>
                            <FormGroup label="Active Window Start" fieldId="dyn-win-start">
                                <TimePicker
                                    time={config.active_start_time || '09:00'}
                                    onChange={(_e, t) => update('active_start_time', t)}
                                    is24Hour
                                />
                            </FormGroup>
                        </GridItem>
                        <GridItem span={6} lg={3}>
                            <FormGroup label="Active Window End" fieldId="dyn-win-end">
                                <TimePicker
                                    time={config.active_end_time || '21:00'}
                                    onChange={(_e, t) => update('active_end_time', t)}
                                    is24Hour
                                />
                            </FormGroup>
                        </GridItem>
                        <GridItem span={12} lg={3}>
                            <FormGroup label="Evaluation Interval (Sec)" fieldId="dyn-poll-sec">
                                <NumberInput
                                    id="dyn-poll-sec"
                                    value={fmtNum(config.poll_interval_seconds ?? 300)}
                                    min={15}
                                    max={3600}
                                    onMinus={() => update('poll_interval_seconds', Math.max(15, Number(config.poll_interval_seconds || 300) - 30))}
                                    onPlus={() => update('poll_interval_seconds', Math.min(3600, Number(config.poll_interval_seconds || 300) + 30))}
                                    onChange={(e) => update('poll_interval_seconds', Math.max(15, Number(e.currentTarget.value) || 300))}
                                    widthChars={5}
                                />
                            </FormGroup>
                        </GridItem>
                        <GridItem span={12} lg={3} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '6px' }}>
                            <Checkbox
                                id="dyn-daylight-only"
                                label="☀️ Daylight Only"
                                isChecked={!!config.active_only_daylight}
                                onChange={(_e, checked) => update('active_only_daylight', checked)}
                            />
                        </GridItem>
                    </Grid>

                    <Divider className="pf-v5-u-mb-md" />

                    {(config.hysteresis_rules || []).map((hr, idx) => (
                        <Grid hasGutter md={6} key={hr.id || `hyst_${idx}`} className="pf-v5-u-mb-sm">
                            <GridItem span={12} lg={4}>
                                <FormGroup label={`Sensor ${idx + 1}`} fieldId={`hyst-ent-${idx}`}>
                                    <SearchableEntitySelect
                                        value={hr.entity_id}
                                        onChange={(val) => updateHysteresisRule(idx, 'entity_id', val)}
                                        entities={sensorEntities}
                                        placeholder="e.g. sensor.inverter_active_power, dining temp"
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={3}>
                                <FormGroup label="Direction" fieldId={`hyst-dir-${idx}`}>
                                    <FormSelect value={hr.direction || 'above'} onChange={(_e, val) => updateHysteresisRule(idx, 'direction', val)}>
                                        <FormSelectOption value="above" label="Above (Start ≥ / Stop ≤)" />
                                        <FormSelectOption value="below" label="Below (Start ≤ / Stop ≥)" />
                                    </FormSelect>
                                </FormGroup>
                            </GridItem>
                            <GridItem span={6} lg={2}>
                                <FormGroup label="Start Threshold" fieldId={`hyst-start-${idx}`}>
                                    <TextInput
                                        id={`hyst-start-${idx}`}
                                        type="number"
                                        step="any"
                                        value={String(hr.start_threshold ?? '')}
                                        onChange={(_e, val) => updateHysteresisRule(idx, 'start_threshold', val)}
                                        placeholder="1600"
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={6} lg={3}>
                                <FormGroup label="Stop Threshold" fieldId={`hyst-stop-${idx}`}>
                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'nowrap' }}>
                                        <FlexItem grow={{ default: 'grow' }}>
                                            <TextInput
                                                id={`hyst-stop-${idx}`}
                                                type="number"
                                                step="any"
                                                value={String(hr.stop_threshold ?? '')}
                                                onChange={(_e, val) => updateHysteresisRule(idx, 'stop_threshold', val)}
                                                placeholder="700"
                                            />
                                        </FlexItem>
                                        <FlexItem>
                                            <Button variant="plain" aria-label="Remove hysteresis rule" onClick={() => removeHysteresisRule(idx)}>
                                                <TimesIcon />
                                            </Button>
                                        </FlexItem>
                                    </Flex>
                                </FormGroup>
                            </GridItem>
                            {(hr.fallback_entity_id || expandedFallbacks[idx]) ? (
                                <GridItem span={12}>
                                    <FormGroup label={`Fallback Sensor ${idx + 1} (Optional — used if primary is unavailable)`} fieldId={`hyst-fb-${idx}`}>
                                        <SearchableEntitySelect
                                            value={hr.fallback_entity_id || ''}
                                            onChange={(val) => updateHysteresisRule(idx, 'fallback_entity_id', val)}
                                            entities={sensorEntities}
                                            placeholder="Optional backup sensor..."
                                        />
                                    </FormGroup>
                                </GridItem>
                            ) : (
                                <GridItem span={12}>
                                    <Button
                                        variant="link"
                                        isInline
                                        style={{ fontSize: '12px', padding: 0 }}
                                        onClick={() => setExpandedFallbacks(prev => ({ ...prev, [idx]: true }))}
                                    >
                                        + Add fallback sensor for Rule {idx + 1}
                                    </Button>
                                </GridItem>
                            )}
                        </Grid>
                    ))}

                    <Flex spaceItems={{ default: 'spaceItemsMd' }} className="pf-v5-u-mb-md" flexWrap={{ default: 'wrap' }}>
                        <FlexItem>
                            <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addHysteresisRule}>
                                + Add Activation Sensor Gate (Temp, Solar, Lux)
                            </Button>
                        </FlexItem>
                        {homeSettings?.enabled_features.solar_pv && addManagedSunshineRule && (
                            <FlexItem>
                                <Button variant="link" isInline onClick={addManagedSunshineRule}>
                                    ☀️ + Add Home Sunshine Rule
                                </Button>
                            </FlexItem>
                        )}
                    </Flex>

                    {showForecastSection && (
                    <div style={{ borderTop: '1px solid var(--pf-v5-global--BorderColor--100)', paddingTop: '0.75rem', marginBottom: '1rem' }}>
                        <Checkbox
                            id="dyn-forecast-boost-switch"
                            label="Forecast Pre-Emptive Boost (shift start threshold earlier on predicted hot/sunny days)"
                            isChecked={Boolean(config.forecast_boost_enabled)}
                            onChange={(_e, checked) => {
                                if (checked && onChangeConfig && homeSettings?.enabled_features.solar_forecast) {
                                    onChangeConfig({
                                        ...config,
                                        forecast_boost_enabled: true,
                                        forecast_entity_id: config.forecast_entity_id || homeSettings.solar_forecast.forecast_entity || '',
                                        forecast_threshold: config.forecast_threshold ?? homeSettings.solar_forecast.default_threshold ?? 22,
                                    });
                                } else {
                                    update('forecast_boost_enabled', checked);
                                }
                            }}
                            className="pf-v5-u-mb-sm"
                        />
                        {config.forecast_boost_enabled && (
                            <Grid hasGutter md={6} className="pf-v5-u-mt-xs">
                                <GridItem span={12} lg={6}>
                                    <FormGroup label="Forecast Sensor (Solcast / Weather Underground)" fieldId="dyn-forecast-ent">
                                        <SearchableEntitySelect
                                            value={config.forecast_entity_id || ''}
                                            onChange={(val) => update('forecast_entity_id', val)}
                                            entities={sensorEntities}
                                            placeholder="e.g. sensor.solcast_pv_forecast_forecast_today"
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Activate When ≥" fieldId="dyn-forecast-thresh">
                                        <TextInput
                                            id="dyn-forecast-thresh"
                                            type="number"
                                            step="any"
                                            value={String(config.forecast_threshold ?? '')}
                                            onChange={(_e, val) => update('forecast_threshold', val)}
                                            placeholder="22"
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Start Offset (e.g. -2.5)" fieldId="dyn-forecast-offset">
                                        <TextInput
                                            id="dyn-forecast-offset"
                                            type="number"
                                            step="any"
                                            value={String(config.forecast_threshold_offset ?? '')}
                                            onChange={(_e, val) => update('forecast_threshold_offset', val)}
                                            placeholder="-2.5"
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={12}>
                                    <FormGroup label="Target Sensor to Shift (Optional — defaults to temperature rules)" fieldId="dyn-forecast-target">
                                        <SearchableEntitySelect
                                            value={config.forecast_target_entity_id || ''}
                                            onChange={(val) => update('forecast_target_entity_id', val)}
                                            entities={sensorEntities}
                                            placeholder="Leave blank to shift temperature rules automatically"
                                        />
                                    </FormGroup>
                                </GridItem>
                            </Grid>
                        )}
                    </div>
                    )}

                    <Grid hasGutter md={6}>
                        <GridItem span={12} lg={6}>
                            <FormGroup label="⏳ Start Stability Wait (Sec — ignore brief spikes)" fieldId="dyn-start-wait">
                                <NumberInput
                                    id="dyn-start-wait"
                                    value={fmtNum(config.start_wait_seconds ?? 0)}
                                    min={0}
                                    max={1800}
                                    onMinus={() => update('start_wait_seconds', Math.max(0, Number(config.start_wait_seconds || 0) - 30))}
                                    onPlus={() => update('start_wait_seconds', Math.min(1800, Number(config.start_wait_seconds || 0) + 30))}
                                    onChange={(e) => update('start_wait_seconds', Math.max(0, Number(e.currentTarget.value) || 0))}
                                    widthChars={5}
                                />
                            </FormGroup>
                        </GridItem>
                        <GridItem span={12} lg={6}>
                            <FormGroup label="⏳ Stop Stability Wait (Sec — ignore passing clouds)" fieldId="dyn-stop-wait">
                                <NumberInput
                                    id="dyn-stop-wait"
                                    value={fmtNum(config.stop_wait_seconds ?? 0)}
                                    min={0}
                                    max={1800}
                                    onMinus={() => update('stop_wait_seconds', Math.max(0, Number(config.stop_wait_seconds || 0) - 30))}
                                    onPlus={() => update('stop_wait_seconds', Math.min(1800, Number(config.stop_wait_seconds || 0) + 30))}
                                    onChange={(e) => update('stop_wait_seconds', Math.max(0, Number(e.currentTarget.value) || 0))}
                                    widthChars={5}
                                />
                            </FormGroup>
                        </GridItem>
                    </Grid>
                </CardBody>
            </Card>
        </GridItem>
    );
};
