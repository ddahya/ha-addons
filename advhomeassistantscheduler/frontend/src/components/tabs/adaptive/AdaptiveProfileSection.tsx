import React, { useState } from 'react';
import {
    Card, CardHeader, CardBody, Grid, GridItem, FormGroup, FormSelect,
    FormSelectOption, NumberInput, TextInput, Checkbox, Button, Label,
    Flex, FlexItem, Divider, FormHelperText, HelperText, HelperTextItem,
    ExpandableSection
} from '@patternfly/react-core';
import { CogIcon } from '@patternfly/react-icons';
import {
    DynamicControlConfig, DynamicProfileType, Entity, HomeSettings
} from '../../../types';
import SearchableEntitySelect from '../../SearchableEntitySelect';
import { WindowCompass } from './WindowCompass';
import { getHouseImageUrl } from '../../../api';

const fmtNum = (val: string | number | undefined | null): number | '' => {
    if (val === undefined || val === null || val === '') return '';
    const n = Number(val);
    return isNaN(n) ? '' : n;
};

interface AdaptiveProfileSectionProps {
    config: DynamicControlConfig;
    profile: DynamicProfileType;
    endService?: string;
    onEndServiceChange: (val: string) => void;
    update: (field: keyof DynamicControlConfig, val: any) => void;
    sensorEntities: Entity[];
    inputNumberEntities: Entity[];
    domainServices: { value: string; label: string }[];
    sunEntity?: Entity;
    homeSettings?: HomeSettings | null;
}

const normAz = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

export const AdaptiveProfileSection: React.FC<AdaptiveProfileSectionProps> = ({
    config,
    profile,
    endService,
    onEndServiceChange,
    update,
    sensorEntities,
    inputNumberEntities,
    domainServices,
    sunEntity,
    homeSettings,
}) => {
    const [showAdvancedMotor, setShowAdvancedMotor] = useState(false);
    const houseRot = homeSettings?.house?.rotation_degrees ?? 0;
    const facadePresets = [
        { label: 'N', az: normAz(houseRot) },
        { label: 'E', az: normAz(houseRot + 90) },
        { label: 'S', az: normAz(houseRot + 180) },
        { label: 'W', az: normAz(houseRot + 270) },
    ];
    return (
        <GridItem span={12}>
            <Card isFlat style={{ border: '1px solid #38BDF8', backgroundColor: '#1E293B' }}>
                <CardHeader>
                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                        <FlexItem><CogIcon style={{ color: '#38BDF8' }} /></FlexItem>
                        <FlexItem><b>1. Control Mode &amp; Behavior</b></FlexItem>
                    </Flex>
                </CardHeader>
                <CardBody>
                    <Grid hasGutter md={6}>
                        <GridItem span={12} lg={8}>
                            <FormGroup label="Control Profile" isRequired fieldId="dyn-profile-select">
                                <FormSelect
                                    id="dyn-profile-select"
                                    value={profile}
                                    onChange={(_e, val) => update('profile', val as DynamicProfileType)}
                                >
                                    <FormSelectOption value="solar_cover" label="☀️ Solar Cover Tracking (Azimuth + Field of View)" />
                                    <FormSelectOption value="climate_adaptive" label="🔥 Adaptive Climate (Comfort / Eco / Away)" />
                                    <FormSelectOption value="proportional" label="📈 Proportional Sensor Scaling (Input → Output)" />
                                    <FormSelectOption value="binary_hysteresis" label="🔁 Hysteresis On / Off Latch" />
                                </FormSelect>
                            </FormGroup>
                        </GridItem>

                        <GridItem span={12} lg={4}>
                            <FormGroup label="Min Change Threshold" fieldId="dyn-move-thresh">
                                <NumberInput
                                    id="dyn-move-thresh"
                                    value={fmtNum(config.movement_threshold ?? (profile === 'climate_adaptive' ? 0.5 : 5))}
                                    min={0}
                                    max={100}
                                    step={profile === 'climate_adaptive' ? 0.5 : 1}
                                    onMinus={() => update('movement_threshold', Math.max(0, Number(config.movement_threshold ?? 5) - (profile === 'climate_adaptive' ? 0.5 : 1)))}
                                    onPlus={() => update('movement_threshold', Number(config.movement_threshold ?? 5) + (profile === 'climate_adaptive' ? 0.5 : 1))}
                                    onChange={(e) => update('movement_threshold', Number(e.currentTarget.value) || 0)}
                                    widthChars={4}
                                />
                            </FormGroup>
                        </GridItem>

                        <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>

                        {profile === 'solar_cover' && (
                            <>
                                {homeSettings && (
                                    <GridItem span={12}>
                                        <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }}>
                                            <FlexItem style={{ fontSize: '12px', color: '#94A3B8' }}>
                                                🏠 Snap to House Facade ({houseRot > 0 ? `+${houseRot}°` : `${houseRot}°`}):
                                            </FlexItem>
                                            {facadePresets.map(fp => (
                                                <FlexItem key={fp.label}>
                                                    <Button
                                                        variant={Number(config.window_azimuth) === fp.az ? 'primary' : 'secondary'}
                                                        size="sm"
                                                        onClick={() => update('window_azimuth', fp.az)}
                                                    >
                                                        {fp.label} ({fp.az}°)
                                                    </Button>
                                                </FlexItem>
                                            ))}
                                        </Flex>
                                    </GridItem>
                                )}
                                <GridItem span={12} lg={7}>
                                    <Grid hasGutter>
                                        <GridItem span={6}>
                                            <FormGroup label="Window Azimuth (°)" fieldId="dyn-win-azi">
                                                <NumberInput
                                                    id="dyn-win-azi"
                                                    value={fmtNum(config.window_azimuth ?? 250)}
                                                    min={0}
                                                    max={360}
                                                    onMinus={() => update('window_azimuth', Math.max(0, Number(config.window_azimuth ?? 250) - 5))}
                                                    onPlus={() => update('window_azimuth', Math.min(360, Number(config.window_azimuth ?? 250) + 5))}
                                                    onChange={(e) => update('window_azimuth', Number(e.currentTarget.value) || 0)}
                                                    widthChars={4}
                                                />
                                                <FormHelperText><HelperText><HelperTextItem>0=N, 90=E, 180=S, 270=W</HelperTextItem></HelperText></FormHelperText>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={6}>
                                            <FormGroup label="Min Sun Elevation (°)" fieldId="dyn-min-el">
                                                <NumberInput
                                                    id="dyn-min-el"
                                                    value={fmtNum(config.min_sun_elevation ?? 6)}
                                                    min={0}
                                                    max={90}
                                                    onMinus={() => update('min_sun_elevation', Math.max(0, Number(config.min_sun_elevation ?? 6) - 1))}
                                                    onPlus={() => update('min_sun_elevation', Math.min(90, Number(config.min_sun_elevation ?? 6) + 1))}
                                                    onChange={(e) => update('min_sun_elevation', Number(e.currentTarget.value) || 0)}
                                                    widthChars={3}
                                                />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={6}>
                                            <FormGroup label="FOV Left (°)" fieldId="dyn-fov-l">
                                                <NumberInput
                                                    id="dyn-fov-l"
                                                    value={fmtNum(config.fov_left ?? 90)}
                                                    min={0}
                                                    max={180}
                                                    onMinus={() => update('fov_left', Math.max(0, Number(config.fov_left ?? 90) - 5))}
                                                    onPlus={() => update('fov_left', Math.min(180, Number(config.fov_left ?? 90) + 5))}
                                                    onChange={(e) => update('fov_left', Number(e.currentTarget.value) || 0)}
                                                    widthChars={4}
                                                />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={6}>
                                            <FormGroup label="FOV Right (°)" fieldId="dyn-fov-r">
                                                <NumberInput
                                                    id="dyn-fov-r"
                                                    value={fmtNum(config.fov_right ?? 90)}
                                                    min={0}
                                                    max={180}
                                                    onMinus={() => update('fov_right', Math.max(0, Number(config.fov_right ?? 90) - 5))}
                                                    onPlus={() => update('fov_right', Math.min(180, Number(config.fov_right ?? 90) + 5))}
                                                    onChange={(e) => update('fov_right', Number(e.currentTarget.value) || 0)}
                                                    widthChars={4}
                                                />
                                            </FormGroup>
                                        </GridItem>
                                    </Grid>
                                </GridItem>
                                <GridItem span={12} lg={5}>
                                    <WindowCompass
                                        windowAzimuth={Number(config.window_azimuth ?? 250)}
                                        fovLeft={Number(config.fov_left ?? 90)}
                                        fovRight={Number(config.fov_right ?? 90)}
                                        minElevation={Number(config.min_sun_elevation ?? 6)}
                                        maxElevation={Number(config.max_sun_elevation ?? 90)}
                                        sunEntity={sunEntity}
                                        houseRotation={houseRot}
                                        customImageUrl={
                                            homeSettings?.house?.use_custom_image && homeSettings?.house?.custom_image_filename
                                                ? getHouseImageUrl(homeSettings.house.custom_image_filename)
                                                : null
                                        }
                                        onChangeAzimuth={(az) => update('window_azimuth', az)}
                                    />
                                </GridItem>
                                <GridItem span={6} lg={4}>
                                    <FormGroup label="Max Sun Elevation (° — Eaves Cutoff)" fieldId="dyn-max-el">
                                        <NumberInput
                                            id="dyn-max-el"
                                            value={fmtNum(config.max_sun_elevation ?? 90)}
                                            min={10}
                                            max={90}
                                            onMinus={() => update('max_sun_elevation', Math.max(10, Number(config.max_sun_elevation ?? 90) - 2))}
                                            onPlus={() => update('max_sun_elevation', Math.min(90, Number(config.max_sun_elevation ?? 90) + 2))}
                                            onChange={(e) => update('max_sun_elevation', Math.min(90, Math.max(10, Number(e.currentTarget.value) || 90)))}
                                            widthChars={3}
                                        />
                                        <FormHelperText><HelperText><HelperTextItem>90° = no cutoff; e.g. 50° keeps blinds open while eaves shade high-sill windows.</HelperTextItem></HelperText></FormHelperText>
                                    </FormGroup>
                                </GridItem>

                                <GridItem span={6} lg={4}>
                                    <FormGroup label="Min Shading Position (% — Daylight Floor)" fieldId="dyn-min-shade-pos">
                                        <NumberInput
                                            id="dyn-min-shade-pos"
                                            value={fmtNum(config.min_shading_position ?? 0)}
                                            min={0}
                                            max={90}
                                            onMinus={() => update('min_shading_position', Math.max(0, Number(config.min_shading_position ?? 0) - 5))}
                                            onPlus={() => update('min_shading_position', Math.min(90, Number(config.min_shading_position ?? 0) + 5))}
                                            onChange={(e) => update('min_shading_position', Math.min(90, Math.max(0, Number(e.currentTarget.value) || 0)))}
                                            widthChars={3}
                                        />
                                        <FormHelperText><HelperText><HelperTextItem>0% = allow full close; e.g. 20% prevents pitch-black room.</HelperTextItem></HelperText></FormHelperText>
                                    </FormGroup>
                                </GridItem>

                                <GridItem span={12} lg={4}>
                                    <FormGroup label="Shading Mode" fieldId="dyn-shading-mode">
                                        <FormSelect
                                            id="dyn-shading-mode"
                                            value={config.shading_mode || 'proportional'}
                                            onChange={(_e, val) => update('shading_mode', val)}
                                        >
                                            <FormSelectOption value="proportional" label="Proportional Sun-Angle Tracking" />
                                            <FormSelectOption value="fixed" label="Fixed Shading Position" />
                                        </FormSelect>
                                    </FormGroup>
                                </GridItem>

                                {config.shading_mode === 'fixed' ? (
                                    <GridItem span={12} lg={4}>
                                        <FormGroup label="Fixed Shading Position (%)" fieldId="dyn-fixed-pos">
                                            <NumberInput
                                                id="dyn-fixed-pos"
                                                value={fmtNum(config.fixed_shading_position ?? 25)}
                                                min={0}
                                                max={100}
                                                onMinus={() => update('fixed_shading_position', Math.max(0, Number(config.fixed_shading_position ?? 25) - 5))}
                                                onPlus={() => update('fixed_shading_position', Math.min(100, Number(config.fixed_shading_position ?? 25) + 5))}
                                                onChange={(e) => update('fixed_shading_position', Number(e.currentTarget.value) || 0)}
                                                widthChars={4}
                                            />
                                        </FormGroup>
                                    </GridItem>
                                ) : (
                                    <GridItem span={12} lg={4}>
                                        <FormGroup label="Window Size Scaling" fieldId="dyn-win-size">
                                            <FormSelect
                                                id="dyn-win-size"
                                                value={config.window_size || 'medium'}
                                                onChange={(_e, val) => update('window_size', val)}
                                            >
                                                <FormSelectOption value="small" label="Small (100% scale)" />
                                                <FormSelectOption value="medium" label="Medium (80% scale)" />
                                                <FormSelectOption value="large" label="Large (70% scale)" />
                                            </FormSelect>
                                        </FormGroup>
                                    </GridItem>
                                )}

                                <GridItem span={12} lg={4}>
                                    <FormGroup label="Open / Unshaded Position (%)" fieldId="dyn-open-pos">
                                        <NumberInput
                                            id="dyn-open-pos"
                                            value={fmtNum(config.open_position ?? 100)}
                                            min={0}
                                            max={100}
                                            onMinus={() => update('open_position', Math.max(0, Number(config.open_position ?? 100) - 5))}
                                            onPlus={() => update('open_position', Math.min(100, Number(config.open_position ?? 100) + 5))}
                                            onChange={(e) => update('open_position', Number(e.currentTarget.value) || 100)}
                                            widthChars={4}
                                        />
                                    </FormGroup>
                                </GridItem>

                                <GridItem span={12}>
                                    <ExpandableSection
                                        isExpanded={showAdvancedMotor}
                                        onToggle={(_e, expanded) => setShowAdvancedMotor(expanded)}
                                        toggleContent={
                                            <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                                <FlexItem style={{ fontSize: '13px', fontWeight: 600 }}>Advanced Motor &amp; Calibration</FlexItem>
                                                <FlexItem>
                                                    <Label isCompact color="grey">
                                                        Evening hold {config.evening_hold_elevation ?? homeSettings?.house?.default_evening_hold_elevation ?? 15}° · Calib {Number(config.calibration_interval_min || 0) > 0 ? `${config.calibration_interval_min}m` : 'off'}{config.virtual_position_helper ? ' · Helper set' : ''}
                                                    </Label>
                                                </FlexItem>
                                            </Flex>
                                        }
                                    >
                                        <Grid hasGutter className="pf-v5-u-mt-sm">
                                            <GridItem span={6} lg={3}>
                                                <FormGroup label="Evening Hold Elev (°)" fieldId="dyn-eve-hold">
                                                    <NumberInput
                                                        id="dyn-eve-hold"
                                                        value={fmtNum(config.evening_hold_elevation ?? homeSettings?.house?.default_evening_hold_elevation ?? 15)}
                                                        min={0}
                                                        max={45}
                                                        onMinus={() => update('evening_hold_elevation', Math.max(0, Number(config.evening_hold_elevation ?? 15) - 1))}
                                                        onPlus={() => update('evening_hold_elevation', Math.min(45, Number(config.evening_hold_elevation ?? 15) + 1))}
                                                        onChange={(e) => update('evening_hold_elevation', Math.max(0, Number(e.currentTarget.value) || 0))}
                                                        widthChars={3}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={6} lg={3}>
                                                <FormGroup label="Recalibration (Min, 0=Off)" fieldId="dyn-calib-min">
                                                    <NumberInput
                                                        id="dyn-calib-min"
                                                        value={fmtNum(config.calibration_interval_min ?? 0)}
                                                        min={0}
                                                        max={720}
                                                        onMinus={() => update('calibration_interval_min', Math.max(0, Number(config.calibration_interval_min || 0) - 30))}
                                                        onPlus={() => update('calibration_interval_min', Math.min(720, Number(config.calibration_interval_min || 0) + 30))}
                                                        onChange={(e) => update('calibration_interval_min', Math.max(0, Number(e.currentTarget.value) || 0))}
                                                        widthChars={4}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={6} lg={2}>
                                                <FormGroup label="Calib Wait (Sec)" fieldId="dyn-calib-timeout">
                                                    <NumberInput
                                                        id="dyn-calib-timeout"
                                                        value={fmtNum(config.calibration_timeout_sec ?? 15)}
                                                        min={5}
                                                        max={90}
                                                        onMinus={() => update('calibration_timeout_sec', Math.max(5, Number(config.calibration_timeout_sec || 15) - 5))}
                                                        onPlus={() => update('calibration_timeout_sec', Math.min(90, Number(config.calibration_timeout_sec || 15) + 5))}
                                                        onChange={(e) => update('calibration_timeout_sec', Number(e.currentTarget.value) || 15)}
                                                        widthChars={3}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={4}>
                                                <FormGroup label="Position Helper (Optional)" fieldId="dyn-vpos-helper">
                                                    <SearchableEntitySelect
                                                        value={config.virtual_position_helper || ''}
                                                        onChange={(val) => update('virtual_position_helper', val)}
                                                        entities={inputNumberEntities}
                                                        placeholder="Tracked internally by default"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                        </Grid>
                                    </ExpandableSection>
                                </GridItem>
                            </>
                        )}

                        {profile === 'climate_adaptive' && (
                            <>
                                <GridItem span={12} lg={3}>
                                    <FormGroup label="HVAC Mode" fieldId="dyn-hvac-mode">
                                        <FormSelect value={config.hvac_mode || 'heat'} onChange={(_e, val) => update('hvac_mode', val)}>
                                            <FormSelectOption value="heat" label="Heat" />
                                            <FormSelectOption value="cool" label="Cool" />
                                            <FormSelectOption value="heat_cool" label="Heat / Cool" />
                                            <FormSelectOption value="auto" label="Auto" />
                                        </FormSelect>
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Comfort Temp (°C)" fieldId="dyn-comfort-t">
                                        <NumberInput
                                            id="dyn-comfort-t"
                                            value={fmtNum(config.comfort_temp ?? 21.5)}
                                            step={0.5}
                                            min={5}
                                            max={35}
                                            onMinus={() => update('comfort_temp', Number(config.comfort_temp ?? 21.5) - 0.5)}
                                            onPlus={() => update('comfort_temp', Number(config.comfort_temp ?? 21.5) + 0.5)}
                                            onChange={(e) => update('comfort_temp', Number(e.currentTarget.value))}
                                            widthChars={4}
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Eco Temp (°C)" fieldId="dyn-eco-t">
                                        <NumberInput
                                            id="dyn-eco-t"
                                            value={fmtNum(config.eco_temp ?? 17.5)}
                                            step={0.5}
                                            min={5}
                                            max={35}
                                            onMinus={() => update('eco_temp', Number(config.eco_temp ?? 17.5) - 0.5)}
                                            onPlus={() => update('eco_temp', Number(config.eco_temp ?? 17.5) + 0.5)}
                                            onChange={(e) => update('eco_temp', Number(e.currentTarget.value))}
                                            widthChars={4}
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={12} lg={3}>
                                    <FormGroup label="Away Offset (°C)" fieldId="dyn-away-off">
                                        <NumberInput
                                            id="dyn-away-off"
                                            value={fmtNum(config.away_offset ?? 2.0)}
                                            step={0.5}
                                            min={0}
                                            max={15}
                                            onMinus={() => update('away_offset', Math.max(0, Number(config.away_offset ?? 2.0) - 0.5))}
                                            onPlus={() => update('away_offset', Number(config.away_offset ?? 2.0) + 0.5)}
                                            onChange={(e) => update('away_offset', Number(e.currentTarget.value))}
                                            widthChars={4}
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={12} lg={5}>
                                    <FormGroup label="Outside Temp Sensor (Optional Cutoff)" fieldId="dyn-out-temp">
                                        <SearchableEntitySelect
                                            value={config.outside_temp_sensor || ''}
                                            onChange={(val) => update('outside_temp_sensor', val)}
                                            entities={sensorEntities}
                                            placeholder="Select outdoor temperature sensor..."
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={12} lg={3}>
                                    <FormGroup label="Outside Cutoff (°C)" fieldId="dyn-out-thresh">
                                        <NumberInput
                                            id="dyn-out-thresh"
                                            value={fmtNum(config.outside_temp_threshold)}
                                            step={0.5}
                                            min={-20}
                                            max={45}
                                            onMinus={() => update('outside_temp_threshold', Number(config.outside_temp_threshold ?? 18) - 0.5)}
                                            onPlus={() => update('outside_temp_threshold', Number(config.outside_temp_threshold ?? 18) + 0.5)}
                                            onChange={(e) => update('outside_temp_threshold', e.currentTarget.value === '' ? '' : Number(e.currentTarget.value))}
                                            widthChars={4}
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={12} lg={4} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '6px' }}>
                                    <Checkbox
                                        id="dyn-turn-off-outside"
                                        label="Turn HVAC completely OFF past outside limit"
                                        isChecked={!!config.turn_off_outside_threshold}
                                        onChange={(_e, val) => update('turn_off_outside_threshold', val)}
                                    />
                                </GridItem>
                            </>
                        )}

                        {profile === 'proportional' && (
                            <>
                                <GridItem span={12} lg={6}>
                                    <FormGroup label="Source Sensor Entity" isRequired fieldId="dyn-prop-src">
                                        <SearchableEntitySelect
                                            value={config.source_entity || ''}
                                            onChange={(val) => update('source_entity', val)}
                                            entities={sensorEntities}
                                            placeholder="e.g. sensor.living_lux, sensor.temp, sensor.excess_solar"
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={12} lg={3}>
                                    <FormGroup label="Idle Output Value (Opt)" fieldId="dyn-prop-idle">
                                        <TextInput
                                            id="dyn-prop-idle"
                                            value={config.idle_output_value !== undefined ? String(config.idle_output_value) : ''}
                                            onChange={(_e, val) => update('idle_output_value', val)}
                                            placeholder="e.g. 0 or 100"
                                        />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={12} lg={3} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '6px' }}>
                                    <Checkbox
                                        id="dyn-prop-invert"
                                        label="Invert Mapping (High In → Low Out)"
                                        isChecked={!!config.invert_output}
                                        onChange={(_e, val) => update('invert_output', val)}
                                    />
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Input Min" fieldId="dyn-in-min">
                                        <TextInput id="dyn-in-min" type="number" value={String(config.input_min ?? 0)} onChange={(_e, val) => update('input_min', Number(val))} />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Input Max" fieldId="dyn-in-max">
                                        <TextInput id="dyn-in-max" type="number" value={String(config.input_max ?? 100)} onChange={(_e, val) => update('input_max', Number(val))} />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Output Min" fieldId="dyn-out-min">
                                        <TextInput id="dyn-out-min" type="number" value={String(config.output_min ?? 0)} onChange={(_e, val) => update('output_min', Number(val))} />
                                    </FormGroup>
                                </GridItem>
                                <GridItem span={6} lg={3}>
                                    <FormGroup label="Output Max" fieldId="dyn-out-max">
                                        <TextInput id="dyn-out-max" type="number" value={String(config.output_max ?? 100)} onChange={(_e, val) => update('output_max', Number(val))} />
                                    </FormGroup>
                                </GridItem>
                            </>
                        )}

                        {profile === 'binary_hysteresis' && (
                            <>
                                <GridItem span={12} lg={7}>
                                    <div style={{ fontSize: '13px', color: 'var(--pf-v5-global--Color--200)' }}>
                                        Runs the Start Service when all Hysteresis Start thresholds are met, and runs the Stop Service when any Stop threshold is crossed.
                                    </div>
                                </GridItem>
                                <GridItem span={12} lg={5}>
                                    <FormGroup label="Stop / Inactive Service Override (Optional)" fieldId="dyn-bin-end-svc">
                                        <FormSelect id="dyn-bin-end-svc" value={endService || ''} onChange={(_e, val) => onEndServiceChange(val)}>
                                            <FormSelectOption value="" label="-- Automatic Opposite Action --" />
                                            {domainServices.map((s) => (
                                                <FormSelectOption key={s.value} value={s.value} label={s.label} />
                                            ))}
                                        </FormSelect>
                                    </FormGroup>
                                </GridItem>
                            </>
                        )}
                    </Grid>
                </CardBody>
            </Card>
        </GridItem>
    );
};
