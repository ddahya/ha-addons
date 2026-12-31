import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
    Card, CardBody, Title, Button, Checkbox, FormGroup, NumberInput, TextInput,
    Radio, FormSelect, FormSelectOption, Flex, FlexItem, Grid, GridItem,
    Alert, Label, Divider, Spinner, Switch
} from '@patternfly/react-core';
import {
    HomeSettings, ManagedSensorStatus, LiveSensorSummary, Entity,
    SafetyOverviewResponse, PvCalibrationResult
} from '../../types';
import {
    calibratePvFromHistory, fetchSafetyOverview, clearDeferredGuard,
    uploadHouseImage, deleteHouseImage, getHouseImageUrl
} from '../../api';
import SearchableEntitySelect from '../SearchableEntitySelect';
import { HouseRotationCompass } from './HouseRotationCompass';
import { SetupWalkthrough } from './SetupWalkthrough';

export type MenuSectionKey =
    | 'house'
    | 'weather_solar'
    | 'sensors'
    | 'safety'
    | 'walkthrough'
    | 'tools'
    | 'backup';

interface MenuWorkspaceProps {
    settings: HomeSettings;
    managedSensors: ManagedSensorStatus[];
    liveSummary: LiveSensorSummary | null;
    allEntities: Entity[];
    initialSection?: MenuSectionKey;
    onSaveSettings: (next: HomeSettings) => Promise<void>;
    onOpenTagOverrides: () => void;
    onOpenEntityExplorer: () => void;
    onOpenEventViewer: () => void;
    onOpenLogViewer: () => void;
    onOpenImport: () => void;
    onExportAll: () => void;
    onReloadFromDisk: () => void;
    onRestartApp: () => void;
    addAlert: (title: string, variant: 'success' | 'danger' | 'info') => void;
}

const SIDEBAR_ITEMS: { key: MenuSectionKey; icon: string; label: string }[] = [
    { key: 'house', icon: '🏠', label: 'House & Defaults' },
    { key: 'weather_solar', icon: '☀️', label: 'Weather & Solar' },
    { key: 'sensors', icon: '📡', label: 'Managed Sensors' },
    { key: 'safety', icon: '🛡️', label: 'Safety & Timers' },
    { key: 'walkthrough', icon: '🪄', label: 'Setup Walkthrough' },
    { key: 'tools', icon: '🔍', label: 'HA Tools & Logs' },
    { key: 'backup', icon: '💾', label: 'Backup & Restore' },
];

export const MenuWorkspace: React.FC<MenuWorkspaceProps> = ({
    settings,
    managedSensors,
    liveSummary,
    allEntities,
    initialSection = 'house',
    onSaveSettings,
    onOpenTagOverrides,
    onOpenEntityExplorer,
    onOpenEventViewer,
    onOpenLogViewer,
    onOpenImport,
    onExportAll,
    onReloadFromDisk,
    onRestartApp,
    addAlert,
}) => {
    const [activeSection, setActiveSection] = useState<MenuSectionKey>(initialSection);
    const [draft, setDraft] = useState<HomeSettings>(() => JSON.parse(JSON.stringify(settings)));
    const [isSaving, setIsSaving] = useState(false);
    const [isCalibrating, setIsCalibrating] = useState(false);
    const [calibResult, setCalibResult] = useState<PvCalibrationResult | null>(null);
    const [calibError, setCalibError] = useState<string | null>(null);
    const [safetyData, setSafetyData] = useState<SafetyOverviewResponse | null>(null);
    const [loadingSafety, setLoadingSafety] = useState(false);
    const [imageVersion, setImageVersion] = useState<number>(() => Date.now());
    const [isUploadingImage, setIsUploadingImage] = useState(false);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        setDraft(JSON.parse(JSON.stringify(settings)));
    }, [settings]);

    useEffect(() => {
        setActiveSection(initialSection);
    }, [initialSection]);

    const loadSafety = async () => {
        setLoadingSafety(true);
        try {
            const data = await fetchSafetyOverview();
            setSafetyData(data);
        } catch (err: any) {
            addAlert(err.message || 'Failed to load safety overview.', 'danger');
        } finally {
            setLoadingSafety(false);
        }
    };

    useEffect(() => {
        if (activeSection === 'safety') {
            loadSafety();
        }
    }, [activeSection]);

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

    const handleSave = async (customDraft?: HomeSettings) => {
        setIsSaving(true);
        try {
            await onSaveSettings(customDraft || draft);
        } finally {
            setIsSaving(false);
        }
    };

    const handleToggleManagedSensor = async (sensor: ManagedSensorStatus, nextEnabled: boolean) => {
        if (!nextEnabled && sensor.used_by.length > 0) {
            const names = sensor.used_by.map(u => u.name).join(', ');
            const ok = window.confirm(
                `Warning: '${sensor.entity_id}' is currently referenced by ${sensor.used_by.length} schedule(s):\n${names}\n\nRemoving it will delete this virtual sensor from Home Assistant. Continue?`
            );
            if (!ok) return;
        }
        const next: HomeSettings = {
            ...draft,
            managed_sensors: {
                ...draft.managed_sensors,
                [sensor.key]: nextEnabled,
            },
            sunshine: sensor.key === 'sunny'
                ? { ...draft.sunshine, create_unified_sunny_sensor: nextEnabled }
                : draft.sunshine,
        };
        setDraft(next);
        await handleSave(next);
    };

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

    const handleClearGuard = async (entityId: string) => {
        try {
            await clearDeferredGuard(entityId);
            addAlert(`Cleared deferred guard for ${entityId}.`, 'info');
            loadSafety();
        } catch (err: any) {
            addAlert(err.message || 'Failed to clear deferred guard.', 'danger');
        }
    };

    const handleHouseImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setIsUploadingImage(true);
        try {
            const res = await uploadHouseImage(file);
            setDraft(res.settings);
            setImageVersion(Date.now());
            await onSaveSettings(res.settings);
        } catch (err: any) {
            addAlert(err.message || 'Failed to upload house image.', 'danger');
        } finally {
            setIsUploadingImage(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    const handleHouseImageDelete = async () => {
        setIsUploadingImage(true);
        try {
            const res = await deleteHouseImage();
            setDraft(res.settings);
            setImageVersion(Date.now());
            await onSaveSettings(res.settings);
        } catch (err: any) {
            addAlert(err.message || 'Failed to remove house image.', 'danger');
        } finally {
            setIsUploadingImage(false);
        }
    };

    const activeHouseImageUrl =
        draft.house.use_custom_image && draft.house.custom_image_filename
            ? getHouseImageUrl(imageVersion)
            : null;

    return (
        <div style={{
            display: 'flex',
            gap: '18px',
            alignItems: 'stretch',
            minHeight: 'calc(100vh - 180px)',
            backgroundColor: '#0F172A',
            border: '1px solid #1E293B',
            borderRadius: '12px',
            padding: '16px',
        }}>
            {/* Left Sidebar Navigation */}
            <div style={{
                width: '230px',
                flexShrink: 0,
                borderRight: '1px solid #1E293B',
                paddingRight: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
            }}>
                {SIDEBAR_ITEMS.map(item => {
                    const isActive = activeSection === item.key;
                    const activeSensorCount = item.key === 'sensors' ? managedSensors.filter(s => s.active).length : 0;
                    return (
                        <button
                            key={item.key}
                            type="button"
                            onClick={() => setActiveSection(item.key)}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '8px',
                                border: isActive ? '1px solid rgba(245, 158, 11, 0.45)' : '1px solid transparent',
                                backgroundColor: isActive ? 'rgba(245, 158, 11, 0.14)' : 'transparent',
                                color: isActive ? '#FCD34D' : '#CBD5E1',
                                fontWeight: isActive ? 600 : 400,
                                fontSize: '13.5px',
                                textAlign: 'left',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                            }}
                        >
                            <span><span style={{ marginRight: '8px' }}>{item.icon}</span>{item.label}</span>
                            {item.key === 'sensors' && activeSensorCount > 0 && (
                                <Label isCompact color="blue">{activeSensorCount}</Label>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* Right Content Pane */}
            <div style={{ flex: 1, minWidth: 0, paddingLeft: '4px' }}>
                {activeSection === 'house' && (
                    <div>
                        <Title headingLevel="h2" className="pf-v5-u-mb-xs">House Orientation &amp; Shared Defaults</Title>
                        <div style={{ fontSize: '13px', color: '#94A3B8', marginBottom: '16px' }}>
                            Configure your house rotation and shared defaults so individual room schedules stay clean and uncluttered.
                        </div>

                        <Grid hasGutter>
                            <GridItem span={12} lg={7}>
                                <Grid hasGutter>
                                    <GridItem span={12}>
                                        <Switch
                                            id="hs-feat-cover"
                                            label="Window & Cover Sun Tracking features enabled"
                                            isChecked={draft.enabled_features.cover_sun_tracking}
                                            onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, cover_sun_tracking: checked } }))}
                                        />
                                    </GridItem>

                                    <GridItem span={6}>
                                        <FormGroup label="House Rotation (Degrees)" fieldId="hs-rot">
                                            <NumberInput
                                                id="hs-rot"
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
                                        <FormGroup label="Default Movement Threshold (%)" fieldId="hs-move">
                                            <NumberInput
                                                id="hs-move"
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
                                        <FormGroup label="Evening Hold Elevation (°)" fieldId="hs-eve">
                                            <NumberInput
                                                id="hs-eve"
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
                                        <FormGroup label="Default Override Pause (Min)" fieldId="hs-ovr">
                                            <NumberInput
                                                id="hs-ovr"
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
                                        <Switch
                                            id="hs-ceiling"
                                            label="Manual Close Acts as Shading Ceiling (default)"
                                            isChecked={draft.house.default_manual_close_acts_as_ceiling}
                                            onChange={(_e, checked) => setDraft(p => ({ ...p, house: { ...p.house, default_manual_close_acts_as_ceiling: checked } }))}
                                        />
                                    </GridItem>

                                    <GridItem span={12}><Divider /></GridItem>

                                    <GridItem span={12}>
                                        <Switch
                                            id="hs-feat-pause"
                                            label="Global Pause / Guest Mode Switch"
                                            isChecked={draft.enabled_features.global_pause}
                                            onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, global_pause: checked } }))}
                                        />
                                    </GridItem>

                                    {draft.enabled_features.global_pause && (
                                        <>
                                            <GridItem span={8}>
                                                <FormGroup label="Global Pause Entity" fieldId="hs-pause-ent">
                                                    <SearchableEntitySelect
                                                        value={draft.global_pause.pause_entity}
                                                        onChange={(val) => setDraft(p => ({ ...p, global_pause: { ...p.global_pause, pause_entity: val } }))}
                                                        entities={switchEntities.length ? switchEntities : allEntities}
                                                        placeholder="e.g. input_boolean.guest_party_mode"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={4}>
                                                <FormGroup label="Pause State" fieldId="hs-pause-st">
                                                    <TextInput
                                                        id="hs-pause-st"
                                                        value={draft.global_pause.pause_state}
                                                        onChange={(_e, v) => setDraft(p => ({ ...p, global_pause: { ...p.global_pause, pause_state: v } }))}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                        </>
                                    )}
                                </Grid>
                            </GridItem>

                            <GridItem span={12} lg={5}>
                                <HouseRotationCompass
                                    rotationDegrees={draft.house.rotation_degrees}
                                    sunEntity={sunEntity}
                                    customImageUrl={activeHouseImageUrl}
                                    onChangeRotation={(deg) => setDraft(p => ({ ...p, house: { ...p.house, rotation_degrees: deg } }))}
                                />
                                <div style={{
                                    marginTop: '10px',
                                    padding: '10px 12px',
                                    borderRadius: '8px',
                                    backgroundColor: '#1E293B',
                                    border: '1px solid #334155',
                                }}>
                                    <div style={{ fontSize: '12px', fontWeight: 600, marginBottom: '6px', color: '#E2E8F0' }}>
                                        Compass House Graphic
                                    </div>
                                    <Flex spaceItems={{ default: 'spaceItemsMd' }} className="pf-v5-u-mb-sm">
                                        <FlexItem>
                                            <Radio
                                                id="hs-img-standard"
                                                name="hs-img-mode"
                                                label="Standard outline"
                                                isChecked={!draft.house.use_custom_image}
                                                onChange={() => setDraft(p => ({ ...p, house: { ...p.house, use_custom_image: false } }))}
                                            />
                                        </FlexItem>
                                        <FlexItem>
                                            <Radio
                                                id="hs-img-custom"
                                                name="hs-img-mode"
                                                label="Uploaded house image"
                                                isDisabled={!draft.house.custom_image_filename}
                                                isChecked={Boolean(draft.house.use_custom_image && draft.house.custom_image_filename)}
                                                onChange={() => setDraft(p => ({ ...p, house: { ...p.house, use_custom_image: true } }))}
                                            />
                                        </FlexItem>
                                    </Flex>
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                                        style={{ display: 'none' }}
                                        onChange={handleHouseImageUpload}
                                    />
                                    <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                                        <FlexItem>
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                isDisabled={isUploadingImage}
                                                onClick={() => fileInputRef.current?.click()}
                                            >
                                                {isUploadingImage ? 'Uploading...' : '📤 Upload House Image'}
                                            </Button>
                                        </FlexItem>
                                        {draft.house.custom_image_filename && (
                                            <FlexItem>
                                                <Button
                                                    variant="link"
                                                    isDanger
                                                    size="sm"
                                                    isDisabled={isUploadingImage}
                                                    onClick={handleHouseImageDelete}
                                                >
                                                    Remove
                                                </Button>
                                            </FlexItem>
                                        )}
                                    </Flex>
                                </div>
                            </GridItem>
                        </Grid>

                        <Flex justifyContent={{ default: 'justifyContentFlexEnd' }} className="pf-v5-u-mt-lg">
                            <Button variant="primary" isDisabled={isSaving} onClick={() => handleSave()}>
                                {isSaving ? 'Saving...' : 'Save Home Settings'}
                            </Button>
                        </Flex>
                    </div>
                )}

                {activeSection === 'weather_solar' && (
                    <div>
                        <Title headingLevel="h2" className="pf-v5-u-mb-xs">Weather, Solar PV &amp; Sunshine Logic</Title>
                        <div style={{ fontSize: '13px', color: '#94A3B8', marginBottom: '16px' }}>
                            Enable Weather, Solar PV, or both. When both are enabled, Solar PV drives instant sunshine detection while Weather provides outdoor temperature and automatic fallback if your inverter is offline.
                        </div>

                        <Grid hasGutter>
                            {/* Weather Card */}
                            <GridItem span={12}>
                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                    <CardBody>
                                        <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-sm">
                                            <FlexItem><b>🌤️ Weather &amp; Outdoor Temperature</b></FlexItem>
                                            <FlexItem>
                                                <Switch
                                                    id="ws-weather-on"
                                                    label={draft.enabled_features.weather ? 'Enabled' : 'Disabled'}
                                                    isChecked={draft.enabled_features.weather}
                                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, weather: checked } }))}
                                                />
                                            </FlexItem>
                                        </Flex>
                                        {draft.enabled_features.weather && (
                                            <Grid hasGutter className="pf-v5-u-mt-sm">
                                                <GridItem span={12} lg={6}>
                                                    <FormGroup label="HA Weather Entity" fieldId="ws-w-ent">
                                                        <SearchableEntitySelect
                                                            value={draft.weather.weather_entity}
                                                            onChange={(val) => setDraft(p => ({ ...p, weather: { ...p.weather, weather_entity: val } }))}
                                                            entities={weatherEntities.length ? weatherEntities : allEntities}
                                                            placeholder="e.g. weather.home"
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={6}>
                                                    <FormGroup label="Outdoor Temperature Sensor (Optional)" fieldId="ws-t-ent">
                                                        <SearchableEntitySelect
                                                            value={draft.weather.outdoor_temp_entity}
                                                            onChange={(val) => setDraft(p => ({ ...p, weather: { ...p.weather, outdoor_temp_entity: val } }))}
                                                            entities={sensorEntities}
                                                            placeholder="Blank = use weather entity temperature"
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={6}>
                                                    <FormGroup label="Outdoor Lux Sensor (Optional)" fieldId="ws-lux-ent">
                                                        <SearchableEntitySelect
                                                            value={draft.weather.lux_entity}
                                                            onChange={(val) => setDraft(p => ({ ...p, weather: { ...p.weather, lux_entity: val } }))}
                                                            entities={sensorEntities}
                                                            placeholder="Optional illuminance sensor..."
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={6}>
                                                    <FormGroup label="Max Cloud Cover % for Sunny" fieldId="ws-cloud">
                                                        <NumberInput
                                                            id="ws-cloud"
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
                                            </Grid>
                                        )}
                                    </CardBody>
                                </Card>
                            </GridItem>

                            {/* Solar PV Card */}
                            <GridItem span={12}>
                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                    <CardBody>
                                        <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-sm">
                                            <FlexItem><b>☀️ Solar PV Sunshine Detection</b></FlexItem>
                                            <FlexItem>
                                                <Switch
                                                    id="ws-pv-on"
                                                    label={draft.enabled_features.solar_pv ? 'Enabled' : 'Disabled'}
                                                    isChecked={draft.enabled_features.solar_pv}
                                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, solar_pv: checked } }))}
                                                />
                                            </FlexItem>
                                        </Flex>

                                        {draft.enabled_features.solar_pv && (
                                            <Grid hasGutter className="pf-v5-u-mt-sm">
                                                <GridItem span={12}>
                                                    <Flex spaceItems={{ default: 'spaceItemsLg' }}>
                                                        <FlexItem>
                                                            <Radio
                                                                id="ws-pv-managed"
                                                                name="ws-pv-mode"
                                                                label="Scheduler creates & manages PV sensors"
                                                                isChecked={draft.solar_pv.sensor_mode === 'managed'}
                                                                onChange={() => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sensor_mode: 'managed' } }))}
                                                            />
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Radio
                                                                id="ws-pv-existing"
                                                                name="ws-pv-mode"
                                                                label="Use my own existing HA sensors"
                                                                isChecked={draft.solar_pv.sensor_mode === 'existing'}
                                                                onChange={() => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sensor_mode: 'existing' } }))}
                                                            />
                                                        </FlexItem>
                                                    </Flex>
                                                </GridItem>

                                                {draft.solar_pv.sensor_mode === 'managed' ? (
                                                    <>
                                                        <GridItem span={12} lg={8}>
                                                            <FormGroup label="Inverter Power Sensor (W)" fieldId="ws-inv">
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
                                                                {isCalibrating ? <><Spinner size="sm" /> Calibrating...</> : '✨ Auto-Calibrate (7d)'}
                                                            </Button>
                                                        </GridItem>
                                                        {calibError && <GridItem span={12}><Alert variant="danger" isInline title={calibError} /></GridItem>}
                                                        {calibResult?.ok && (
                                                            <GridItem span={12}>
                                                                <Alert
                                                                    variant="success"
                                                                    isInline
                                                                    title={`Calibrated! Peak ${calibResult.peak_power_w} W across ${calibResult.buckets_calibrated} azimuth sectors (${calibResult.samples_used} samples). Click Save below to apply.`}
                                                                />
                                                            </GridItem>
                                                        )}
                                                        <GridItem span={6} lg={3}>
                                                            <FormGroup label="Peak Clear-Sky (W)" fieldId="ws-peak">
                                                                <TextInput id="ws-peak" type="number" value={String(draft.solar_pv.peak_power_w)} onChange={(_e, v) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, peak_power_w: Number(v) || 3800 } }))} />
                                                            </FormGroup>
                                                        </GridItem>
                                                        <GridItem span={6} lg={3}>
                                                            <FormGroup label="Power Floor (W)" fieldId="ws-floor">
                                                                <TextInput id="ws-floor" type="number" value={String(draft.solar_pv.min_power_w)} onChange={(_e, v) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, min_power_w: Number(v) || 300 } }))} />
                                                            </FormGroup>
                                                        </GridItem>
                                                        <GridItem span={6} lg={3}>
                                                            <FormGroup label="Sunny Start (%)" fieldId="ws-start">
                                                                <TextInput id="ws-start" type="number" value={String(draft.solar_pv.sunny_start_pct)} onChange={(_e, v) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sunny_start_pct: Number(v) || 65 } }))} />
                                                            </FormGroup>
                                                        </GridItem>
                                                        <GridItem span={6} lg={3}>
                                                            <FormGroup label="Sunny Stop (%)" fieldId="ws-stop">
                                                                <TextInput id="ws-stop" type="number" value={String(draft.solar_pv.sunny_stop_pct)} onChange={(_e, v) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, sunny_stop_pct: Number(v) || 40 } }))} />
                                                            </FormGroup>
                                                        </GridItem>
                                                    </>
                                                ) : (
                                                    <>
                                                        <GridItem span={12} lg={6}>
                                                            <FormGroup label="Existing Utilization Sensor (%)" fieldId="ws-ex-u">
                                                                <SearchableEntitySelect
                                                                    value={draft.solar_pv.existing_utilization_entity}
                                                                    onChange={(val) => setDraft(p => ({ ...p, solar_pv: { ...p.solar_pv, existing_utilization_entity: val } }))}
                                                                    entities={sensorEntities}
                                                                    placeholder="e.g. sensor.pv_utilization"
                                                                />
                                                            </FormGroup>
                                                        </GridItem>
                                                        <GridItem span={12} lg={6}>
                                                            <FormGroup label="Existing Sunny Sensor (Optional)" fieldId="ws-ex-s">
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
                                            </Grid>
                                        )}
                                    </CardBody>
                                </Card>
                            </GridItem>

                            {/* Combined Sunshine Priority + Solar Forecast */}
                            {(draft.enabled_features.solar_pv || draft.enabled_features.weather) && (
                                <GridItem span={12}>
                                    <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                        <CardBody>
                                            <Title headingLevel="h4" className="pf-v5-u-mb-sm">⚡ Combined Sunshine Priority</Title>
                                            <Grid hasGutter>
                                                <GridItem span={12} lg={6}>
                                                    <FormGroup label="Primary Sunshine Source" fieldId="ws-primary">
                                                        <FormSelect
                                                            id="ws-primary"
                                                            value={draft.sunshine.primary_source}
                                                            onChange={(_e, v) => setDraft(p => ({ ...p, sunshine: { ...p.sunshine, primary_source: v as any } }))}
                                                        >
                                                            <FormSelectOption value="pv" label="☀️ Solar PV (Recommended when solar enabled)" />
                                                            <FormSelectOption value="weather" label="🌤️ Weather Entity (Condition & Cloud Cover)" />
                                                            <FormSelectOption value="lux" label="💡 Outdoor Lux Sensor" />
                                                        </FormSelect>
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={6} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '8px' }}>
                                                    <Checkbox
                                                        id="ws-fb"
                                                        label="Fallback to Weather if Solar PV sensor is unavailable"
                                                        isChecked={draft.sunshine.fallback_to_weather}
                                                        onChange={(_e, checked) => setDraft(p => ({ ...p, sunshine: { ...p.sunshine, fallback_to_weather: checked } }))}
                                                    />
                                                    <Checkbox
                                                        id="ws-unified"
                                                        label="Create unified binary_sensor.adv_scheduler_sunny in HA"
                                                        isChecked={draft.sunshine.create_unified_sunny_sensor}
                                                        onChange={(_e, checked) => setDraft(p => ({
                                                            ...p,
                                                            sunshine: { ...p.sunshine, create_unified_sunny_sensor: checked },
                                                            managed_sensors: { ...p.managed_sensors, sunny: checked },
                                                        }))}
                                                    />
                                                </GridItem>
                                            </Grid>
                                        </CardBody>
                                    </Card>
                                </GridItem>
                            )}

                            {/* Forecast Boost */}
                            <GridItem span={12}>
                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                    <CardBody>
                                        <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                            <FlexItem><b>📈 Solar Forecast Boost (e.g. Solcast)</b></FlexItem>
                                            <FlexItem>
                                                <Switch
                                                    id="ws-fc-on"
                                                    label={draft.enabled_features.solar_forecast ? 'Enabled' : 'Disabled'}
                                                    isChecked={draft.enabled_features.solar_forecast}
                                                    onChange={(_e, checked) => setDraft(p => ({ ...p, enabled_features: { ...p.enabled_features, solar_forecast: checked } }))}
                                                />
                                            </FlexItem>
                                        </Flex>
                                        {draft.enabled_features.solar_forecast && (
                                            <Grid hasGutter className="pf-v5-u-mt-sm">
                                                <GridItem span={8}>
                                                    <FormGroup label="Forecast Sensor" fieldId="ws-fc-ent">
                                                        <SearchableEntitySelect
                                                            value={draft.solar_forecast.forecast_entity}
                                                            onChange={(val) => setDraft(p => ({ ...p, solar_forecast: { ...p.solar_forecast, forecast_entity: val } }))}
                                                            entities={sensorEntities}
                                                            placeholder="e.g. sensor.solcast_pv_forecast_forecast_remaining_today"
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={4}>
                                                    <FormGroup label="Default Threshold (kWh)" fieldId="ws-fc-th">
                                                        <TextInput id="ws-fc-th" type="number" value={String(draft.solar_forecast.default_threshold)} onChange={(_e, v) => setDraft(p => ({ ...p, solar_forecast: { ...p.solar_forecast, default_threshold: Number(v) || 20 } }))} />
                                                    </FormGroup>
                                                </GridItem>
                                            </Grid>
                                        )}
                                    </CardBody>
                                </Card>
                            </GridItem>
                        </Grid>

                        <Flex justifyContent={{ default: 'justifyContentFlexEnd' }} className="pf-v5-u-mt-lg">
                            <Button variant="primary" isDisabled={isSaving} onClick={() => handleSave()}>
                                {isSaving ? 'Saving & Syncing Sensors...' : 'Save Weather & Solar Settings'}
                            </Button>
                        </Flex>
                    </div>
                )}

                {activeSection === 'sensors' && (
                    <div>
                        <Title headingLevel="h2" className="pf-v5-u-mb-xs">📡 Managed Home Assistant Sensors</Title>
                        <div style={{ fontSize: '13px', color: '#94A3B8', marginBottom: '16px' }}>
                            Add (`+`) or remove (`−`) scheduler-managed virtual sensors in Home Assistant and see which schedules depend on each sensor.
                        </div>

                        <Grid hasGutter>
                            {managedSensors.map(sensor => (
                                <GridItem key={sensor.key} span={12}>
                                    <Card isFlat style={{ backgroundColor: '#1E293B', border: sensor.active ? '1px solid #38BDF8' : '1px solid #334155' }}>
                                        <CardBody>
                                            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                <FlexItem>
                                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                                        <FlexItem><b>{sensor.name}</b></FlexItem>
                                                        <FlexItem>
                                                            <Label isCompact color={sensor.active ? 'green' : 'grey'}>
                                                                {sensor.active ? 'Active in HA' : 'Disabled'}
                                                            </Label>
                                                        </FlexItem>
                                                        {sensor.current_state !== null && (
                                                            <FlexItem>
                                                                <Label isCompact color="blue">
                                                                    {sensor.current_state}{sensor.unit ? ` ${sensor.unit}` : ''}
                                                                </Label>
                                                            </FlexItem>
                                                        )}
                                                    </Flex>
                                                    <div style={{ fontSize: '12px', color: '#94A3B8', marginTop: '4px' }}>
                                                        <code>{sensor.entity_id}</code> — {sensor.description}
                                                    </div>
                                                    <div style={{ fontSize: '12px', marginTop: '6px' }}>
                                                        {sensor.used_by.length > 0 ? (
                                                            <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                                <FlexItem><span style={{ color: '#CBD5E1' }}>Used by {sensor.used_by.length} schedule(s):</span></FlexItem>
                                                                {sensor.used_by.map(u => (
                                                                    <FlexItem key={u.id}><Label isCompact color="gold">{u.name}</Label></FlexItem>
                                                                ))}
                                                            </Flex>
                                                        ) : (
                                                            <span style={{ color: '#64748B' }}>Not referenced by any schedules yet.</span>
                                                        )}
                                                    </div>
                                                </FlexItem>
                                                <FlexItem>
                                                    {sensor.enabled ? (
                                                        <Button
                                                            variant="danger"
                                                            size="sm"
                                                            isDisabled={isSaving}
                                                            onClick={() => handleToggleManagedSensor(sensor, false)}
                                                        >
                                                            − Remove
                                                        </Button>
                                                    ) : (
                                                        <Button
                                                            variant="primary"
                                                            size="sm"
                                                            isDisabled={isSaving}
                                                            onClick={() => handleToggleManagedSensor(sensor, true)}
                                                        >
                                                            + Add
                                                        </Button>
                                                    )}
                                                </FlexItem>
                                            </Flex>
                                        </CardBody>
                                    </Card>
                                </GridItem>
                            ))}
                        </Grid>

                        {liveSummary && (
                            <div style={{ fontSize: '12px', color: '#64748B', marginTop: '12px' }}>
                                Last sensor refresh: {liveSummary.updated_utc ? new Date(liveSummary.updated_utc).toLocaleTimeString() : '—'}
                                {liveSummary.sunny_source ? ` · Active sunshine source: ${liveSummary.sunny_source}` : ''}
                            </div>
                        )}
                    </div>
                )}

                {activeSection === 'safety' && (
                    <div>
                        <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-md">
                            <FlexItem>
                                <Title headingLevel="h2">🛡️ Safety, Active Timers &amp; Overrides</Title>
                                <div style={{ fontSize: '13px', color: '#94A3B8' }}>
                                    Reboot-proof hold timers, auto-off timers, and deferred window/door safety guards.
                                </div>
                            </FlexItem>
                            <FlexItem>
                                <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                                    <FlexItem><Button variant="secondary" size="sm" onClick={loadSafety}>↻ Refresh</Button></FlexItem>
                                    <FlexItem><Button variant="secondary" size="sm" onClick={onOpenTagOverrides}>🏷️ Tag &amp; Vacation Overrides</Button></FlexItem>
                                </Flex>
                            </FlexItem>
                        </Flex>

                        {loadingSafety ? <Spinner size="lg" /> : (
                            <Grid hasGutter>
                                <GridItem span={12}>
                                    <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                        <CardBody>
                                            <Title headingLevel="h4" className="pf-v5-u-mb-sm">
                                                🪟 Deferred Window/Door Safety Guards ({safetyData?.deferred_guards.length || 0})
                                            </Title>
                                            {!safetyData?.deferred_guards.length ? (
                                                <div style={{ fontSize: '13px', color: '#94A3B8' }}>No deferred cover actions waiting on open windows/doors.</div>
                                            ) : (
                                                safetyData.deferred_guards.map(g => (
                                                    <Flex key={g.target_entity} justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-py-xs">
                                                        <FlexItem>
                                                            <b>{g.target_entity}</b> ({g.schedule_name} · {g.which}) — waiting for <code>{g.guard_sensor}</code> {g.operator} <code>{g.allowed_state}</code>
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Button variant="link" isDanger size="sm" onClick={() => handleClearGuard(g.target_entity)}>Clear</Button>
                                                        </FlexItem>
                                                    </Flex>
                                                ))
                                            )}
                                        </CardBody>
                                    </Card>
                                </GridItem>

                                <GridItem span={12} lg={6}>
                                    <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                        <CardBody>
                                            <Title headingLevel="h4" className="pf-v5-u-mb-sm">
                                                ⏱️ Active Hold Timers ({safetyData?.hold_timers.length || 0})
                                            </Title>
                                            {!safetyData?.hold_timers.length ? (
                                                <div style={{ fontSize: '13px', color: '#94A3B8' }}>No active hold timers.</div>
                                            ) : (
                                                safetyData.hold_timers.map(t => (
                                                    <div key={t.key} style={{ fontSize: '12.5px', marginBottom: '6px' }}>
                                                        <b>{t.schedule_id}</b> · fires {t.fire_at_utc ? new Date(t.fire_at_utc).toLocaleTimeString() : '—'}
                                                    </div>
                                                ))
                                            )}
                                        </CardBody>
                                    </Card>
                                </GridItem>

                                <GridItem span={12} lg={6}>
                                    <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                        <CardBody>
                                            <Title headingLevel="h4" className="pf-v5-u-mb-sm">
                                                ⏳ Active Auto-Off Timers ({safetyData?.auto_off_timers.length || 0})
                                            </Title>
                                            {!safetyData?.auto_off_timers.length ? (
                                                <div style={{ fontSize: '13px', color: '#94A3B8' }}>No active auto-off timers.</div>
                                            ) : (
                                                safetyData.auto_off_timers.map(t => (
                                                    <div key={t.schedule_id} style={{ fontSize: '12.5px', marginBottom: '6px' }}>
                                                        <b>{t.schedule_id}</b> · fires {t.fire_at_utc ? new Date(t.fire_at_utc).toLocaleTimeString() : '—'}
                                                    </div>
                                                ))
                                            )}
                                        </CardBody>
                                    </Card>
                                </GridItem>
                            </Grid>
                        )}
                    </div>
                )}

                {activeSection === 'walkthrough' && (
                    <SetupWalkthrough
                        settings={draft}
                        allEntities={allEntities}
                        onApply={async (next) => {
                            await handleSave(next);
                            setActiveSection('house');
                        }}
                    />
                )}

                {activeSection === 'tools' && (
                    <div>
                        <Title headingLevel="h2" className="pf-v5-u-mb-xs">🔍 Home Assistant Tools &amp; Diagnostics</Title>
                        <div style={{ fontSize: '13px', color: '#94A3B8', marginBottom: '16px' }}>
                            Inspect live entities, listen to HA event bus traffic, view system logs, or reload the engine.
                        </div>
                        <Grid hasGutter>
                            <GridItem span={12} lg={4}>
                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                    <CardBody>
                                        <Title headingLevel="h4">🔍 HA Entity Explorer</Title>
                                        <div style={{ fontSize: '12.5px', color: '#94A3B8', margin: '8px 0 14px' }}>Browse live states and attributes across all Home Assistant entities.</div>
                                        <Button variant="secondary" onClick={onOpenEntityExplorer}>Open Entity Explorer</Button>
                                    </CardBody>
                                </Card>
                            </GridItem>
                            <GridItem span={12} lg={4}>
                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                    <CardBody>
                                        <Title headingLevel="h4">⚡ HA Event Viewer</Title>
                                        <div style={{ fontSize: '12.5px', color: '#94A3B8', margin: '8px 0 14px' }}>Subscribe and inspect live Home Assistant bus events in real time.</div>
                                        <Button variant="secondary" onClick={onOpenEventViewer}>Open Event Viewer</Button>
                                    </CardBody>
                                </Card>
                            </GridItem>
                            <GridItem span={12} lg={4}>
                                <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #334155' }}>
                                    <CardBody>
                                        <Title headingLevel="h4">📋 System Logs</Title>
                                        <div style={{ fontSize: '12.5px', color: '#94A3B8', margin: '8px 0 14px' }}>Review recent scheduler decisions, overrides, and service calls.</div>
                                        <Button variant="secondary" onClick={onOpenLogViewer}>Open System Logs</Button>
                                    </CardBody>
                                </Card>
                            </GridItem>
                            <GridItem span={12}>
                                <Divider className="pf-v5-u-my-sm" />
                                <Flex spaceItems={{ default: 'spaceItemsMd' }}>
                                    <FlexItem><Button variant="secondary" onClick={onReloadFromDisk}>🔄 Reload Schedules from Disk</Button></FlexItem>
                                    <FlexItem><Button variant="danger" onClick={onRestartApp}>🔁 Restart Add-on</Button></FlexItem>
                                </Flex>
                            </GridItem>
                        </Grid>
                    </div>
                )}

                {activeSection === 'backup' && (
                    <div>
                        <Title headingLevel="h2" className="pf-v5-u-mb-xs">💾 Backup &amp; Restore Schedules</Title>
                        <div style={{ fontSize: '13px', color: '#94A3B8', marginBottom: '16px' }}>
                            Export all schedules to a JSON backup file or import schedules from a previous backup.
                        </div>
                        <Flex spaceItems={{ default: 'spaceItemsMd' }}>
                            <FlexItem><Button variant="primary" onClick={onExportAll}>⬇️ Export All Schedules (JSON)</Button></FlexItem>
                            <FlexItem><Button variant="secondary" onClick={onOpenImport}>⬆️ Import Schedules...</Button></FlexItem>
                        </Flex>
                    </div>
                )}
            </div>
        </div>
    );
};
