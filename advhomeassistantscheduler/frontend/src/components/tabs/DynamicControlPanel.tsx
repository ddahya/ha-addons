// scheduler_unified/frontend/src/components/tabs/DynamicControlPanel.tsx
import React, { useMemo } from 'react';
import { Grid } from '@patternfly/react-core';
import {
    DynamicControlConfig, DynamicProfileType, HysteresisRuleItem,
    Entity, HaServicesCatalog, DOMAIN_SERVICES, HomeSettings
} from '../../types';
import { AdaptiveProfileSection } from './adaptive/AdaptiveProfileSection';
import { AdaptiveThresholdsSection } from './adaptive/AdaptiveThresholdsSection';
import { AdaptiveOverridesSection } from './adaptive/AdaptiveOverridesSection';

interface DynamicControlPanelProps {
    config: DynamicControlConfig;
    domain: string;
    endService?: string;
    onChange: (nextConfig: DynamicControlConfig) => void;
    onEndServiceChange: (val: string) => void;
    allEntities: Entity[];
    haServicesCatalog?: HaServicesCatalog;
    homeSettings?: HomeSettings | null;
}

export const DynamicControlPanel: React.FC<DynamicControlPanelProps> = ({
    config,
    domain,
    endService,
    onChange,
    onEndServiceChange,
    allEntities,
    haServicesCatalog,
    homeSettings,
}) => {
    const update = (field: keyof DynamicControlConfig, val: any) => {
        onChange({ ...config, [field]: val });
    };

    const profile: DynamicProfileType = config.profile || 'solar_cover';

    const sensorEntities = useMemo(
        () => (allEntities || []).filter(e =>
            e.entity_id.startsWith('sensor.') ||
            e.entity_id.startsWith('input_number.') ||
            e.entity_id.startsWith('number.')
        ),
        [allEntities]
    );

    const inputNumberEntities = useMemo(
        () => (allEntities || []).filter(e => e.entity_id.startsWith('input_number.')),
        [allEntities]
    );

    const presenceCandidates = useMemo(
        () => (allEntities || []).filter(e =>
            e.entity_id.startsWith('person.') ||
            e.entity_id.startsWith('device_tracker.') ||
            e.entity_id.startsWith('binary_sensor.')
        ),
        [allEntities]
    );

    const domainServices = useMemo(() => {
        if (haServicesCatalog?.domains && haServicesCatalog.domains[domain]) {
            return haServicesCatalog.domains[domain];
        }
        return DOMAIN_SERVICES[domain]?.services || [];
    }, [haServicesCatalog, domain]);

    const addHysteresisRule = () => {
        const list = config.hysteresis_rules || [];
        const newRule: HysteresisRuleItem = {
            id: `hyst_${Date.now()}`,
            entity_id: '',
            direction: 'above',
            start_threshold: 25,
            stop_threshold: 21.5,
        };
        update('hysteresis_rules', [...list, newRule]);
    };

    const addManagedSunshineRule = () => {
        const list = config.hysteresis_rules || [];
        const pv = homeSettings?.solar_pv;
        const eid = pv?.sensor_mode === 'existing' && pv.existing_utilization_entity
            ? pv.existing_utilization_entity
            : 'sensor.adv_scheduler_pv_utilization';
        const newRule: HysteresisRuleItem = {
            id: `hyst_sun_${Date.now()}`,
            entity_id: eid,
            direction: 'above',
            start_threshold: pv?.sunny_start_pct ?? 65,
            stop_threshold: pv?.sunny_stop_pct ?? 40,
        };
        update('hysteresis_rules', [...list, newRule]);
    };

    const updateHysteresisRule = (ruleIdx: number, field: keyof HysteresisRuleItem, val: any) => {
        const updated = (config.hysteresis_rules || []).map((r, idx) => (idx === ruleIdx ? { ...r, [field]: val } : r));
        update('hysteresis_rules', updated);
    };

    const removeHysteresisRule = (ruleIdx: number) => {
        const updated = (config.hysteresis_rules || []).filter((_, idx) => idx !== ruleIdx);
        update('hysteresis_rules', updated);
    };

    return (
        <Grid hasGutter md={6}>
            <AdaptiveProfileSection
                config={config}
                profile={profile}
                endService={endService}
                onEndServiceChange={onEndServiceChange}
                update={update}
                sensorEntities={sensorEntities}
                inputNumberEntities={inputNumberEntities}
                domainServices={domainServices}
                sunEntity={allEntities.find(e => e.entity_id === 'sun.sun')}
                homeSettings={homeSettings}
            />
            <AdaptiveThresholdsSection
                config={config}
                update={update}
                onChangeConfig={onChange}
                addHysteresisRule={addHysteresisRule}
                addManagedSunshineRule={addManagedSunshineRule}
                updateHysteresisRule={updateHysteresisRule}
                removeHysteresisRule={removeHysteresisRule}
                sensorEntities={sensorEntities}
                homeSettings={homeSettings}
            />
            <AdaptiveOverridesSection
                config={config}
                update={update}
                onChangeConfig={onChange}
                allEntities={allEntities}
                presenceCandidates={presenceCandidates}
                homeSettings={homeSettings}
            />
        </Grid>
    );
};

export default DynamicControlPanel;
