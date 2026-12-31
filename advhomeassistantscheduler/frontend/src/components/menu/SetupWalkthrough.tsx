import React, { useState, useMemo } from 'react';
import {
    Card, CardBody, Title, Button, Checkbox, FormGroup, NumberInput,
    Radio, Flex, FlexItem, Grid, GridItem, Alert, Label, Divider, Spinner, TextInput
} from '@patternfly/react-core';
import { HomeSettings, Entity, PvCalibrationResult } from '../../types';
import { calibratePvFromHistory } from '../../api';
import SearchableEntitySelect from '../SearchableEntitySelect';
import { HouseRotationCompass } from './HouseRotationCompass';

interface SetupWalkthroughProps {
    settings: HomeSettings;
    allEntities: Entity[];
    onApply: (next: HomeSettings) => Promise<void>;
    onCancel?: () => void;
}

type StepKey = 'features' | 'house' | 'weather' | 'solar' | 'review';

export const SetupWalkthrough: React.FC<SetupWalkthroughProps> = ({
    settings,
    allEntities,
    onApply,
    onCancel,
}) => {
    const [draft, setDraft] = useState<HomeSettings>(() => JSON.parse(JSON.stringify(settings)));
    const [stepIdx, setStepIdx] = useState(0);
    const [isSaving, setIsSaving] = useState(false);
    const [isCalibrating, setIsCalibrating] = useState(false);
    const [calibResult, setCalibResult] = useState<PvCalibrationResult | null>(null);
    const [calibError, setCalibError] = useState<string | null>(null);

    const sunEntity = useMemo(() => allEntities.find(e => e.entity_id === 'sun.sun'), [allEntities]);
    const weatherEntities = useMemo(() => allEntities.filter(e => e.entity_id.startsWith('weather.')), [allEntities]);
    const sensorEntities = useMemo(
        () => allEntities.filter(e => e.entity_id.startsWith('sensor.') || e.entity_id.startsWith('input_number.')),
        [allEntities]
    );
    const binaryOrSensorEntities = useMemo(
        () => allEntities.filter(e => e.entity_id.startsWith('binary_sensor.') || e.entity_id.startsWith('sensor.')),
        [allEntities]
    );
    const switchEntities = useMemo(
        () => allEntities.filter(e => e.entity_id.startsWith('input_boolean.') || e.entity_id.startsWith('switch.')),
        [allEntities]
    );

    const activeSteps: StepKey[] = useMemo(() => {
        const list: StepKey[] = ['features'];
        if (draft.enabled_features.cover_sun_tracking || draft.enabled_features.global_pause) list.push('house');
        if (draft.enabled_features.weather) list.push('weather');
        if (draft.enabled_features.solar_pv || draft.enabled_features.solar_forecast) list.push('solar');
        list.push('review');
        return list;
    }, [draft.enabled_features]);

    const currentStep: StepKey = activeSteps[Math.min(stepIdx, activeSteps.length - 1)] || 'features';

    const stepLabels: Record<StepKey, string> = {
        features: '1. Choose Features',
        house: '2. House & Defaults',
        weather: '3. Weather & Temp',
        solar: '4. Solar PV & Forecast',
        review: 'Review & Apply',
    };

    const sensorsToCreate = useMemo(() => {
        const list: string[] = [];
        const pvManaged = draft.enabled_features.solar_pv && draft.solar_pv.sensor_mode === 'managed' && !!draft.solar_pv.inverter_power_entity;
        if (pvManaged && draft.managed_sensors.pv_clear_sky) list.push('sensor.adv_scheduler_pv_clear_sky');
        if (pvManaged && draft.managed_sensors.pv_utilization) list.push('sensor.adv_scheduler_pv_utilization');
        const hasAnySunshine = pvManaged
            || (draft.enabled_features.solar_pv && !!(draft.solar_pv.existing_utilization_entity || draft.solar_pv.existing_sunny_entity))
            || (draft.enabled_features.weather && !!(draft.weather.weather_entity || draft.weather.lux_entity));
        if (hasAnySunshine && draft.sunshine.create_unified_sunny_sensor && draft.managed_sensors.sunny) {
            list.push('binary_sensor.adv_scheduler_sunny');
        }
        return list;
    }, [draft]);

    const handleCalibrate = async () => {
        if (!draft.solar_pv.inverter_power_entity) return;
        setIsCalibrating(true);
        setCalibError(null);
        setCalibResult(null);
        try {
            const res = await calibratePvFromHistory({
                inverter_power_entity: draft.solar_pv.inverter_power_entity,
                days: 7,
                min_elevation_deg: draft.solar_pv.min_elevation_deg,
                elevation_exponent: draft.solar_pv.elevation_exponent,
            });
            setCalibResult(res);
            if (res.ok && res.peak_power_w && res.shape_points) {
                setDraft(prev => ({
                    ...prev,
                    solar_pv: {
                        ...prev.solar_pv,
                        peak_power_w: res.peak_power_w!,
                        shape_points: res.shape_points!,
                        last_calibrated_utc: res.calibrated_utc || new Date().toISOString(),
                    },
                }));
            }
        } catch (err: any) {
            setCalibError(err.message || 'Auto-calibration failed.');
        } finally {
            setIsCalibrating(false);
        }
    };

    const handleFinish = async () => {
        setIsSaving(true);
        try {
            await onApply({ ...draft, setup_completed: true });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <div>
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-md">
                <FlexItem>
                    <Title headingLevel="h2">🪄 Guided Setup Walkthrough</Title>
                    <div style={{ fontSize: '13px', color: '#94A3B8' }}>
                        Enable only what your home uses — disabled features stay hidden and create zero HA entities.
                    </div>
                </FlexItem>
                <FlexItem>
                    <Flex spaceItems={{ default: 'spaceItemsXs' }}>
                        {activeSteps.map((st, idx) => (
                            <FlexItem key={st}>
                                <Label
                                    isCompact
                                    color={idx === stepIdx ? 'blue' : idx < stepIdx ? 'green' : 'grey'}
                                    style={{ cursor: 'pointer' }}
                                    onClick={() => setStepIdx(idx)}
                                >
                                    {stepLabels[st]}
                                </Label>
                            </FlexItem>
                        ))}
                    </Flex>
                </FlexItem>
            </Flex>

            <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                <CardBody>
                    {currentStep === 'features' && (
                        <Grid hasGutter>
                            <GridItem span={12}>
                                <Title headingLevel="h3" className="pf-v5-u-mb-sm">Which features do you want to enable?</Title>
                                <div style={{ fontSize: '12px', color: '#94A3B8', marginBottom: '12px' }}>
                                    You can turn any of these on or off later from the Menu tab. Standard schedules, Adaptive Climate, Scaling, and Hysteresis are always available.
                                </div>
                            </GridItem>
                            <GridItem span={12}>
                                <Checkbox
                                    id="wiz-feat-cover"
                                    label="🪟 Window & Cover Sun Tracking"
                                    description="House orientation compass & shared defaults (movement threshold, evening hold, manual shading ceiling)."
                                    isChecked={draft.enabled_features.cover_sun_tracking}
                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, cover_sun_tracking: checked } }))}
                                />
                            </GridItem>
                            <GridItem span={12}>
                                <Checkbox
                                    id="wiz-feat-weather"
                                    label="🌤️ Weather & Outdoor Temperature"
                                    description="Connect a Home Assistant weather.* entity or outdoor temp/lux sensor (great for outdoor temperature gates and non-solar sunshine detection)."
                                    isChecked={draft.enabled_features.weather}
                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, weather: checked } }))}
                                />
                            </GridItem>
                            <GridItem span={12}>
                                <Checkbox
                                    id="wiz-feat-pv"
                                    label="☀️ Solar PV Sunshine Detection"
                                    description="Use your solar inverter output for instant cloud detection (auto-create calibrated sensors or pick your existing ones)."
                                    isChecked={draft.enabled_features.solar_pv}
                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, solar_pv: checked } }))}
                                />
                            </GridItem>
                            <GridItem span={12}>
                                <Checkbox
                                    id="wiz-feat-forecast"
                                    label="📈 Solar Forecast Boost (e.g. Solcast)"
                                    description="Pick a daily solar forecast sensor for pre-emptive shading on hot sunny days."
                                    isChecked={draft.enabled_features.solar_forecast}
                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, solar_forecast: checked } }))}
                                />
                            </GridItem>
                            <GridItem span={12}>
                                <Checkbox
                                    id="wiz-feat-pause"
                                    label="🎉 Global Pause / Guest Mode"
                                    description="Share a single input_boolean or switch (e.g. Guest / Party Mode) across schedules."
                                    isChecked={draft.enabled_features.global_pause}
                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, global_pause: checked } }))}
                                />
                            </GridItem>
                        </Grid>
                    )}

                    {currentStep === 'house' && (
                        <Grid hasGutter>
                            <GridItem span={12} lg={7}>
                                <Grid hasGutter>
                                    {draft.enabled_features.cover_sun_tracking && (
                                        <>
                                            <GridItem span={6}>
                                                <FormGroup label="House Rotation (° from True North)" fieldId="wiz-rot">
                                                    <NumberInput
                                                        id="wiz-rot"
                                                        value={draft.house.rotation_degrees}
                                                        min={-180}
                                                        max={180}
                                                        onMinus={() => setDraft(p => ({ ...p, house: { ...p.house, rotation_degrees: Math.max(-180, p.house.rotation_degrees - 1) } }))}
                                                        onPlus={() => setDraft(p => ({ ...p, house: { ...p.house, rotation_degrees: Math.min(180, p.house.rotation_degrees + 1) } }))}
                                                        onChange={(e) => setDraft(p => ({ ...p, house: { ...p.house, rotation_degrees: Number(e.currentTarget.value) || 0 } }))}
                                                        widthChars={4}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={6}>
                                                <FormGroup label="Default Min Movement (%)" fieldId="wiz-move">
                                                    <NumberInput
                                                        id="wiz-move"
                                                        value={draft.house.default_movement_threshold}
                                                        min={0}
                                                        max={50}
                                                        onMinus={() => setDraft(p => ({ ...p, house: { ...p.house, default_movement_threshold: Math.max(0, p.house.default_movement_threshold - 1) } }))}
                                                        onPlus={() => setDraft(p => ({ ...p, house: { ...p.house, default_movement_threshold: Math.min(50, p.house.default_movement_threshold + 1) } }))}
                                                        onChange={(e) => setDraft(p => ({ ...p, house: { ...p.house, default_movement_threshold: Number(e.currentTarget.value) || 0 } }))}
                                                        widthChars={4}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={6}>
                                                <FormGroup label="Evening Hold Elevation (°)" fieldId="wiz-eve">
                                                    <NumberInput
                                                        id="wiz-eve"
                                                        value={draft.house.default_evening_hold_elevation}
                                                        min={0}
                                                        max={45}
                                                        onMinus={() => setDraft(p => ({ ...p, house: { ...p.house, default_evening_hold_elevation: Math.max(0, p.house.default_evening_hold_elevation - 1) } }))}
                                                        onPlus={() => setDraft(p => ({ ...p, house: { ...p.house, default_evening_hold_elevation: Math.min(45, p.house.default_evening_hold_elevation + 1) } }))}
                                                        onChange={(e) => setDraft(p => ({ ...p, house: { ...p.house, default_evening_hold_elevation: Number(e.currentTarget.value) || 0 } }))}
                                                        widthChars={4}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={6}>
                                                <FormGroup label="Default Override Pause (Min)" fieldId="wiz-ovr">
                                                    <NumberInput
                                                        id="wiz-ovr"
                                                        value={draft.house.default_manual_override_minutes}
                                                        min={0}
                                                        max={1440}
                                                        onMinus={() => setDraft(p => ({ ...p, house: { ...p.house, default_manual_override_minutes: Math.max(0, p.house.default_manual_override_minutes - 15) } }))}
                                                        onPlus={() => setDraft(p => ({ ...p, house: { ...p.house, default_manual_override_minutes: Math.min(1440, p.house.default_manual_override_minutes + 15) } }))}
                                                        onChange={(e) => setDraft(p => ({ ...p, house: { ...p.house, default_manual_override_minutes: Number(e.currentTarget.value) || 0 } }))}
                                                        widthChars={4}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12}>
                                                <Checkbox
                                                    id="wiz-ceil"
                                                    label="Manual close acts as shading ceiling by default"
                                                    isChecked={draft.house.default_manual_close_acts_as_ceiling}
                                                    onChange={(_e, checked) => setDraft(p => ({ ...p, house: { ...p.house, default_manual_close_acts_as_ceiling: checked } }))}
                                                />
                                            </GridItem>
                                        </>
                                    )}
                                    {draft.enabled_features.global_pause && (
                                        <GridItem span={12}>
                                            <FormGroup label="Global Pause / Guest Mode Switch" fieldId="wiz-pause">
                                                <SearchableEntitySelect
                                                    value={draft.global_pause.pause_entity}
                                                    onChange={(val) => setDraft(p => ({ ...p, global_pause: { ...p.global_pause, pause_entity: val } }))}
                                                    entities={switchEntities.length ? switchEntities : allEntities}
                                                    placeholder="e.g. input_boolean.guest_party_mode"
                                                />
                                            </FormGroup>
                                        </GridItem>
                                    )}
                                </Grid>
                            </GridItem>
                            {draft.enabled_features.cover_sun_tracking && (
                                <GridItem span={12} lg={5}>
                                    <HouseRotationCompass
                                        rotationDegrees={draft.house.rotation_degrees}
                                        sunEntity={sunEntity}
                                        onChangeRotation={(deg) => setDraft(p => ({ ...p, house: { ...p.house, rotation_degrees: deg } }))}
                                    />
                                </GridItem>
                            )}
                        </Grid>
                    )}

                    {currentStep === 'weather' && (
                        <Grid hasGutter>
                            <GridItem span={12}>
                                <Title headingLevel="h3">🌤️ Weather &amp; Outdoor Temperature</Title>
                            </GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Home Assistant Weather Entity" fieldId="wiz-weather-ent">
                                    <SearchableEntitySelect
                                        value={draft.weather.weather_entity}
                                        onChange={(val) => setDraft(p => ({ ...p, weather: { ...p.weather, weather_entity: val } }))}
                                        entities={weatherEntities.length ? weatherEntities : allEntities}
                                        placeholder="e.g. weather.home"
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Dedicated Outdoor Temp Sensor (Optional)" fieldId="wiz-out-temp">
                                    <SearchableEntitySelect
                                        value={draft.weather.outdoor_temp_entity}
                                        onChange={(val) => setDraft(p => ({ ...p, weather: { ...p.weather, outdoor_temp_entity: val } }))}
                                        entities={sensorEntities}
                                        placeholder="Leave blank to use weather entity temperature"
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Outdoor Lux / Illuminance Sensor (Optional)" fieldId="wiz-lux-ent">
                                    <SearchableEntitySelect
                                        value={draft.weather.lux_entity}
                                        onChange={(val) => setDraft(p => ({ ...p, weather: { ...p.weather, lux_entity: val } }))}
                                        entities={sensorEntities}
                                        placeholder="Optional lux sensor..."
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12} lg={6}>
                                <FormGroup label="Max Cloud Cover % for Sunny" fieldId="wiz-cloud">
                                    <NumberInput
                                        id="wiz-cloud"
                                        value={draft.weather.cloud_cover_threshold}
                                        min={0}
                                        max={100}
                                        onMinus={() => setDraft(p => ({ ...p, weather: { ...p.weather, cloud_cover_threshold: Math.max(0, p.weather.cloud_cover_threshold - 5) } }))}
                                        onPlus={() => setDraft(p => ({ ...p, weather: { ...p.weather, cloud_cover_threshold: Math.min(100, p.weather.cloud_cover_threshold + 5) } }))}
                                        onChange={(e) => setDraft(p => ({ ...p, weather: { ...p.weather, cloud_cover_threshold: Number(e.currentTarget.value) || 0 } }))}
                                        widthChars={4}
                                    />
                                </FormGroup>
                            </GridItem>
                            <GridItem span={12}>
                                <Checkbox
                                    id="wiz-create-sunny"
                                    label="Create managed binary_sensor.adv_scheduler_sunny in Home Assistant"
                                    description="Uncheck if you prefer to reference your existing weather/lux entities directly without creating any new HA sensor."
                                    isChecked={draft.sunshine.create_unified_sunny_sensor}
                                    onChange={(_e, checked) => setDraft(p => ({
                                        ...p,
                                        sunshine: { ...p.sunshine, create_unified_sunny_sensor: checked },
                                        managed_sensors: { ...p.managed_sensors, sunny: checked },
                                    }))}
                                />
                            </GridItem>
                        </Grid>
                    )}

                    {currentStep === 'solar' && (
                        <Grid hasGutter>
                            {draft.enabled_features.solar_pv && (
                                <>
                                    <GridItem span={12}>
                                        <Title headingLevel="h3">☀️ Solar PV Sunshine Detection</Title>
                                    </GridItem>
                                    <GridItem span={12}>
                                        <Flex spaceItems={{ default: 'spaceItemsLg' }}>
                                            <FlexItem>
                                                <Radio
                                                    id="wiz-pv-managed"
                                                    name="wiz-pv-mode"
                                                    label="Auto-create & manage sensors (Recommended)"
                                                    description="Scheduler creates & updates sensor.adv_scheduler_pv_clear_sky and sensor.adv_scheduler_pv_utilization."
                                                    isChecked={draft.solar_pv.sensor_mode === 'managed'}
                                                    onChange={() => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sensor_mode: 'managed' } }))}
                                                />
                                            </FlexItem>
                                            <FlexItem>
                                                <Radio
                                                    id="wiz-pv-existing"
                                                    name="wiz-pv-mode"
                                                    label="Use my own existing HA sensors"
                                                    description="Pick your existing utilization / sunny sensors. Creates zero new PV sensors."
                                                    isChecked={draft.solar_pv.sensor_mode === 'existing'}
                                                    onChange={() => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sensor_mode: 'existing' } }))}
                                                />
                                            </FlexItem>
                                        </Flex>
                                    </GridItem>

                                    {draft.solar_pv.sensor_mode === 'managed' ? (
                                        <>
                                            <GridItem span={12} lg={8}>
                                                <FormGroup label="Solar Inverter Power Sensor (W)" fieldId="wiz-inv-ent">
                                                    <SearchableEntitySelect
                                                        value={draft.solar_pv.inverter_power_entity}
                                                        onChange={(val) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, inverter_power_entity: val } }))}
                                                        entities={sensorEntities}
                                                        placeholder="e.g. sensor.inverter_input_power"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={4} style={{ display: 'flex', alignItems: 'flex-end' }}>
                                                <Button
                                                    variant="secondary"
                                                    isDisabled={!draft.solar_pv.inverter_power_entity || isCalibrating}
                                                    onClick={handleCalibrate}
                                                    style={{ width: '100%' }}
                                                >
                                                    {isCalibrating ? <><Spinner size="sm" /> Calibrating...</> : '✨ Auto-Calibrate (7 Days)'}
                                                </Button>
                                            </GridItem>
                                            {calibError && (
                                                <GridItem span={12}><Alert variant="danger" isInline title={calibError} /></GridItem>
                                            )}
                                            {calibResult?.ok && (
                                                <GridItem span={12}>
                                                    <Alert
                                                        variant="success"
                                                        isInline
                                                        title={`Calibrated! Peak ${calibResult.peak_power_w} W across ${calibResult.buckets_calibrated} sun-angle sectors (${calibResult.samples_used} samples).`}
                                                    />
                                                </GridItem>
                                            )}
                                            <GridItem span={6} lg={4}>
                                                <FormGroup label="Peak Clear-Sky Power (W)" fieldId="wiz-peak">
                                                    <TextInput
                                                        id="wiz-peak"
                                                        type="number"
                                                        value={String(draft.solar_pv.peak_power_w)}
                                                        onChange={(_e, v) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, peak_power_w: Number(v) || 3800 } }))}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={6} lg={4}>
                                                <FormGroup label="Sunny Start (%)" fieldId="wiz-pv-start">
                                                    <TextInput
                                                        id="wiz-pv-start"
                                                        type="number"
                                                        value={String(draft.solar_pv.sunny_start_pct)}
                                                        onChange={(_e, v) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sunny_start_pct: Number(v) || 65 } }))}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={6} lg={4}>
                                                <FormGroup label="Sunny Stop (%)" fieldId="wiz-pv-stop">
                                                    <TextInput
                                                        id="wiz-pv-stop"
                                                        type="number"
                                                        value={String(draft.solar_pv.sunny_stop_pct)}
                                                        onChange={(_e, v) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sunny_stop_pct: Number(v) || 40 } }))}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                        </>
                                    ) : (
                                        <>
                                            <GridItem span={12} lg={6}>
                                                <FormGroup label="Existing PV Utilization Sensor (%)" fieldId="wiz-ex-util">
                                                    <SearchableEntitySelect
                                                        value={draft.solar_pv.existing_utilization_entity}
                                                        onChange={(val) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, existing_utilization_entity: val } }))}
                                                        entities={sensorEntities}
                                                        placeholder="e.g. sensor.pv_utilization"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={6}>
                                                <FormGroup label="Existing PV Sunny Sensor (Optional)" fieldId="wiz-ex-sun">
                                                    <SearchableEntitySelect
                                                        value={draft.solar_pv.existing_sunny_entity}
                                                        onChange={(val) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, existing_sunny_entity: val } }))}
                                                        entities={binaryOrSensorEntities}
                                                        placeholder="e.g. binary_sensor.pv_sunny"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                        </>
                                    )}

                                    {draft.enabled_features.weather && (
                                        <GridItem span={12}>
                                            <Checkbox
                                                id="wiz-fb-weather"
                                                label="Use Solar PV as primary sunshine detector and automatically fall back to Weather if inverter goes unavailable"
                                                isChecked={draft.sunshine.fallback_to_weather}
                                                onChange={(_e, checked) => setDraft(p => ({ ...p, sunshine: { ...p.sunshine, primary_source: 'pv', fallback_to_weather: checked } }))}
                                            />
                                        </GridItem>
                                    )}
                                </>
                            )}

                            {draft.enabled_features.solar_forecast && (
                                <>
                                    <GridItem span={12}><Divider /></GridItem>
                                    <GridItem span={12} lg={8}>
                                        <FormGroup label="📈 Solar Forecast Sensor (e.g. Solcast Remaining Today)" fieldId="wiz-fc-ent">
                                            <SearchableEntitySelect
                                                value={draft.solar_forecast.forecast_entity}
                                                onChange={(val) => setDraft(p => ({ ...p, solar_forecast: { ...p.solar_forecast, forecast_entity: val } }))}
                                                entities={sensorEntities}
                                                placeholder="e.g. sensor.solcast_pv_forecast_forecast_remaining_today"
                                            />
                                        </FormGroup>
                                    </GridItem>
                                    <GridItem span={12} lg={4}>
                                        <FormGroup label="Default Boost Threshold (kWh)" fieldId="wiz-fc-th">
                                            <TextInput
                                                id="wiz-fc-th"
                                                type="number"
                                                value={String(draft.solar_forecast.default_threshold)}
                                                onChange={(_e, v) => setDraft(p => ({ ...p, solar_forecast: { ...p.solar_forecast, default_threshold: Number(v) || 20 } }))}
                                            />
                                        </FormGroup>
                                    </GridItem>
                                </>
                            )}
                        </Grid>
                    )}

                    {currentStep === 'review' && (
                        <div>
                            <Title headingLevel="h3" className="pf-v5-u-mb-md">Review Your Setup</Title>
                            <Grid hasGutter>
                                <GridItem span={12} lg={6}>
                                    <div style={{ fontWeight: 600, marginBottom: '6px' }}>Enabled Features</div>
                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }}>
                                        {draft.enabled_features.cover_sun_tracking && <FlexItem><Label color="blue">🪟 Cover Sun Tracking ({draft.house.rotation_degrees}°)</Label></FlexItem>}
                                        {draft.enabled_features.weather && <FlexItem><Label color="cyan">🌤️ Weather ({draft.weather.weather_entity || 'no entity'})</Label></FlexItem>}
                                        {draft.enabled_features.solar_pv && <FlexItem><Label color="gold">☀️ Solar PV ({draft.solar_pv.sensor_mode})</Label></FlexItem>}
                                        {draft.enabled_features.solar_forecast && <FlexItem><Label color="purple">📈 Solar Forecast</Label></FlexItem>}
                                        {draft.enabled_features.global_pause && <FlexItem><Label color="orange">🎉 Global Pause</Label></FlexItem>}
                                    </Flex>
                                </GridItem>
                                <GridItem span={12} lg={6}>
                                    <div style={{ fontWeight: 600, marginBottom: '6px' }}>HA Virtual Sensors to Create &amp; Manage</div>
                                    {sensorsToCreate.length === 0 ? (
                                        <div style={{ fontSize: '13px', color: '#94A3B8' }}>
                                            None — zero new HA entities will be created.
                                        </div>
                                    ) : (
                                        <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: '#E2E8F0' }}>
                                            {sensorsToCreate.map(s => <li key={s}><code>{s}</code></li>)}
                                        </ul>
                                    )}
                                </GridItem>
                            </Grid>
                        </div>
                    )}

                    <Divider className="pf-v5-u-my-md" />
                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }}>
                        <FlexItem>
                            {stepIdx > 0 ? (
                                <Button variant="secondary" onClick={() => setStepIdx(stepIdx - 1)}>Back</Button>
                            ) : onCancel ? (
                                <Button variant="link" onClick={onCancel}>Cancel</Button>
                            ) : <span />}
                        </FlexItem>
                        <FlexItem>
                            {stepIdx < activeSteps.length - 1 ? (
                                <Button variant="primary" onClick={() => setStepIdx(stepIdx + 1)}>Next</Button>
                            ) : (
                                <Button variant="primary" isDisabled={isSaving} onClick={handleFinish}>
                                    {isSaving ? 'Applying...' : 'Finish & Save Home Settings'}
                                </Button>
                            )}
                        </FlexItem>
                    </Flex>
                </CardBody>
            </Card>
        </div>
    );
};
