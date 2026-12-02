// scheduler_unified/frontend/src/components/tabs/EntityTab.tsx
import React, { FormEvent, ChangeEvent, useState, useMemo } from 'react';
import {
    Form, FormGroup, TextInput, Radio, Grid, GridItem,
    Button, Divider, NumberInput, FormSelect, FormSelectOption,
    Flex, FlexItem, FormHelperText, HelperText, HelperTextItem,
    DataList, DataListItem, DataListItemRow, DataListItemCells,
    DataListCell, DataListAction, Tooltip, Card, CardBody, CardHeader,
    Checkbox, TextArea, Badge, Label
} from '@patternfly/react-core';
import { ArrowUpIcon, ArrowDownIcon, TimesIcon, PlusCircleIcon, TagIcon, ShieldAltIcon, RobotIcon, BellIcon } from '@patternfly/react-icons';

import { ScheduleFormData, DomainServiceInfo, DOMAIN_SERVICES, ActionItem, EntityGuardItem, Entity, HaServicesCatalog, DynamicProfileType, ChooseOptionItem } from '../../types';
import SearchableEntitySelect from '../SearchableEntitySelect';

const formatNumberInputValue = (value: string | number | undefined | null): number | "" => {
    if (value === undefined || value === null || value === '') return "";
    const num = Number(value);
    return isNaN(num) ? "" : num;
};

export interface EntityTabProps {
    formData: ScheduleFormData;
    handleChange: (value: any, event: ChangeEvent<any> | FormEvent<any>) => void;
    handleSelectChange: (value: any, name: string) => void;
    handleCheckboxChange?: (checked: boolean, event: FormEvent<HTMLInputElement>) => void;
    onNext?: () => void;
    errors: Record<string, string>;
    isNextDisabled: boolean;
    availableCategories: string[];
    allEntities: Entity[];
    haServicesCatalog: HaServicesCatalog;
}

export const EntityTab: React.FC<EntityTabProps> = ({
    formData,
    handleChange,
    handleSelectChange,
    handleCheckboxChange,
    onNext,
    errors,
    isNextDisabled,
    availableCategories,
    allEntities,
    haServicesCatalog
}) => {
    const [availableFilter, setAvailableFilter] = useState('');
    const [activeSelectedId, setActiveSelectedId] = useState<string | undefined>(undefined);
    const [isCreatingCustomTag, setIsCreatingCustomTag] = useState(false);
    const [customTagInput, setCustomTagInput] = useState('');

    const [enableSequence, setEnableSequence] = useState<boolean>(
        () => Boolean(formData.additional_actions && formData.additional_actions.length > 0)
    );

    const isStandardMode = !formData.use_choose_mode && !formData.use_dynamic_mode;
    const isChooseMode = !!formData.use_choose_mode && !formData.use_dynamic_mode;
    const isAdaptiveMode = !!formData.use_dynamic_mode;

    const selectScheduleType = (strategy: 'standard' | 'choose' | 'adaptive') => {
        if (strategy === 'standard') {
            handleSelectChange(false, 'use_choose_mode');
            handleSelectChange(false, 'use_dynamic_mode');
        } else if (strategy === 'choose') {
            handleSelectChange(true, 'use_choose_mode');
            handleSelectChange(false, 'use_dynamic_mode');
            if (!formData.choose_options || formData.choose_options.length === 0) {
                const defaultOpt: ChooseOptionItem = {
                    id: `opt_${Date.now()}`,
                    name: 'Option 1',
                    start_time: '07:00',
                    sun_event: '',
                    sun_offset: '+00:00',
                    solar_elevation: '',
                    entities: formData.entities ? [...formData.entities] : [],
                    service: '',
                    end_service: '',
                    condition_rules: [],
                    condition_logic: 'and',
                    condition_template: '',
                    enable_end_time: false,
                    end_time: '21:00',
                    end_time_trigger: 'fixed',
                    end_sun_event: 'sunset',
                    end_sun_offset: '+00:00',
                    end_solar_elevation: '',
                    calendar_rules: [],
                    calendar_logic: 'or',
                    enable_condition_workday: false,
                    workday_rule_workdays: true,
                    workday_rule_weekends: true,
                    workday_rule_holidays: true,
                    enable_otherwise: false,
                    otherwise_time: '08:00',
                };
                handleSelectChange([defaultOpt], 'choose_options');
            }
        } else if (strategy === 'adaptive') {
            handleSelectChange(false, 'use_choose_mode');
            handleSelectChange(true, 'use_dynamic_mode');
            if (!formData.dynamic_config || !formData.dynamic_config.profile) {
                const defaultProfile: DynamicProfileType =
                    formData.domain === 'cover' ? 'solar_cover'
                    : formData.domain === 'climate' ? 'climate_adaptive'
                    : (formData.domain === 'light' || formData.domain === 'fan') ? 'proportional'
                    : 'binary_hysteresis';
                handleSelectChange({ ...(formData.dynamic_config || {}), profile: defaultProfile }, 'dynamic_config');
            }
        }
    };

    const tagOptions = useMemo(() => {
        const set = new Set<string>(availableCategories || []);
        if (formData.category && formData.category.trim()) {
            set.add(formData.category.trim());
        }
        return Array.from(set).filter(Boolean).sort();
    }, [availableCategories, formData.category]);

    const domainEntities = useMemo(() => {
        if (!allEntities) return [];
        const domainCfg = DOMAIN_SERVICES[formData.domain];
        if (domainCfg?.allowAllEntities || formData.domain === 'system') {
            return allEntities.map(e => ({ id: e.entity_id, text: e.attributes?.friendly_name || e.entity_id }));
        }
        return allEntities
            .filter(e => e.entity_id.startsWith(formData.domain + '.'))
            .map(e => ({ id: e.entity_id, text: e.attributes?.friendly_name || e.entity_id }));
    }, [allEntities, formData.domain]);

    const uniqueSelectedEntities = useMemo(() => {
        return Array.from(new Set(formData.entities || []));
    }, [formData.entities]);

    const availableItems = domainEntities.filter(e =>
        !uniqueSelectedEntities.includes(e.id) &&
        e.text.toLowerCase().includes(availableFilter.toLowerCase())
    );

    const selectedItems = useMemo(() => uniqueSelectedEntities
        .map(id => (allEntities || []).find(e => e.entity_id === id) ? {
            id,
            text: (allEntities || []).find(e => e.entity_id === id)?.attributes?.friendly_name || id
        } : { id, text: id }), [uniqueSelectedEntities, allEntities]);

    const moveEntity = (id: string, dir: 'up' | 'down') => {
        const arr = [...uniqueSelectedEntities];
        const index = arr.indexOf(id);
        if (index === -1) return;
        const newIndex = dir === 'up' ? index - 1 : index + 1;
        if (newIndex >= 0 && newIndex < arr.length) {
            const [removed] = arr.splice(index, 1);
            arr.splice(newIndex, 0, removed);
            handleSelectChange(arr, 'entities');

            if (formData.choose_options && formData.choose_options.length > 0) {
                const syncedOpts = formData.choose_options.map(opt => ({
                    ...opt,
                    entities: (opt.entities || []).slice().sort((a, b) => arr.indexOf(a) - arr.indexOf(b))
                }));
                handleSelectChange(syncedOpts, 'choose_options');
            }

            if (formData.additional_actions && formData.additional_actions.length > 0) {
                const syncedActs = formData.additional_actions.map(act => ({
                    ...act,
                    entities: (act.entities || []).slice().sort((a, b) => arr.indexOf(a) - arr.indexOf(b))
                }));
                handleSelectChange(syncedActs, 'additional_actions');
            }
        }
    };
    
    const removeEntity = (idToRemove: string) => {
        const newEntities = uniqueSelectedEntities.filter(id => id !== idToRemove);
        handleSelectChange(newEntities, 'entities');
        
        if (formData.entity_guards && formData.entity_guards.length > 0) {
            const updatedGuards = formData.entity_guards.filter(g => g.target_entity !== idToRemove);
            handleSelectChange(updatedGuards, 'entity_guards');
        }
    };

    const addEntity = (entityId: string) => {
        const updated = Array.from(new Set([...uniqueSelectedEntities, entityId]));
        handleSelectChange(updated, 'entities');
    };

    // --- SAFETY GUARDS LOGIC ---
    const addEntityGuard = () => {
        const guards = formData.entity_guards || [];
        const targetEntity = uniqueSelectedEntities.length > 0 ? uniqueSelectedEntities[0] : '';
        const newGuard: EntityGuardItem = {
            id: `guard_${Date.now()}`,
            target_entity: targetEntity,
            guard_sensor: '',
            operator: '==',
            allowed_state: 'off',
            scope: 'end',
            ventilation_position: ''
        };
        handleSelectChange([...guards, newGuard], 'entity_guards');
    };

    const updateEntityGuard = (guardIdx: number, field: keyof EntityGuardItem, val: any) => {
        const guards = (formData.entity_guards || []).map((g, idx) => (idx === guardIdx ? { ...g, [field]: val } : g));
        handleSelectChange(guards, 'entity_guards');
    };

    const removeEntityGuard = (guardIdx: number) => {
        const guards = (formData.entity_guards || []).filter((_, idx) => idx !== guardIdx);
        handleSelectChange(guards, 'entity_guards');
    };

    // --- ACTION SEQUENCE LOGIC ---
    const addAdditionalAction = () => {
        const actions = formData.additional_actions || [];
        const newAction: ActionItem = {
            id: `act_${Date.now()}`,
            domain: formData.domain || 'light',
            service: '',
            entities: uniqueSelectedEntities.length > 0 ? [...uniqueSelectedEntities] : [],
            delay: 2,
            wait_template: '',
            wait_timeout: 5,
            continue_on_timeout: true,
            position: 0,
            temperature: '',
            preset_mode: '',
            swing_mode: '',
            actions: ''
        };
        handleSelectChange([...actions, newAction], 'additional_actions');
    };

    const updateAdditionalAction = (actIdx: number, field: keyof ActionItem, value: any) => {
        const actions = (formData.additional_actions || []).map((a, idx) => (idx === actIdx ? { ...a, [field]: value } : a));
        handleSelectChange(actions, 'additional_actions');
    };

    const toggleActionEntity = (actIdx: number, entityId: string, checked: boolean) => {
        const actions = (formData.additional_actions || []).map((a, idx) => {
            if (idx === actIdx) {
                const currentEnts = new Set(a.entities || []);
                if (checked) currentEnts.add(entityId);
                else currentEnts.delete(entityId);
                const sortedEnts = Array.from(currentEnts).sort(
                    (x, y) => uniqueSelectedEntities.indexOf(x) - uniqueSelectedEntities.indexOf(y)
                );
                return { ...a, entities: sortedEnts };
            }
            return a;
        });
        handleSelectChange(actions, 'additional_actions');
    };

    const removeAdditionalAction = (actIdx: number) => {
        const actions = (formData.additional_actions || []).filter((_, idx) => idx !== actIdx);
        handleSelectChange(actions, 'additional_actions');
    };

    const addExtraNotifyService = (svcVal: string) => {
        if (!svcVal) return;
        const currList = formData.notification_config.services || [];
        if (!currList.includes(svcVal) && formData.notification_config.service !== svcVal) {
            handleSelectChange({ ...formData.notification_config, services: [...currList, svcVal] }, 'notification_config');
        }
    };

    const removeExtraNotifyService = (svcVal: string) => {
        const currList = formData.notification_config.services || [];
        handleSelectChange({ ...formData.notification_config, services: currList.filter(s => s !== svcVal) }, 'notification_config');
    };

    const handleApplyCustomTag = () => {
        if (customTagInput.trim()) {
            handleChange(customTagInput.trim(), { currentTarget: { name: 'category' } } as any);
        }
        setIsCreatingCustomTag(false);
        setCustomTagInput('');
    };

    const handleClearTag = () => {
        handleChange('', { currentTarget: { name: 'category' } } as any);
        setIsCreatingCustomTag(false);
        setCustomTagInput('');
    };

    const currentServices = useMemo(() => {
        if (haServicesCatalog?.domains && haServicesCatalog.domains[formData.domain]) {
            return haServicesCatalog.domains[formData.domain];
        }
        return DOMAIN_SERVICES[formData.domain]?.services || [];
    }, [haServicesCatalog, formData.domain]);

    const showPosition = formData.service === 'cover.set_cover_position';
    const showTemperature = formData.service === 'climate.set_temperature';
    const showSwingMode = formData.service === 'climate.set_swing_mode';
    const showPresetMode = formData.service === 'climate.set_preset_mode';

    const handleNumberInputChange = (event: FormEvent<HTMLInputElement>) => { handleChange(event.currentTarget.value, event); };
    const handleNumberInputStep = (newValue: number, name: keyof ScheduleFormData) => { const evt = { currentTarget: { name } } as FormEvent<HTMLInputElement>; handleChange(newValue, evt); };

    return (
        <div className="pf-v5-u-p-lg">
            <Form>
                <Grid hasGutter md={6}>
                    {/* --- STEP 1: IDENTITY & TAG --- */}
                    <GridItem span={12} lg={7}>
                        <FormGroup label="Schedule Name" isRequired fieldId="schedule-name">
                            <TextInput
                                isRequired
                                type="text"
                                id="schedule-name"
                                name="name"
                                placeholder="e.g. Master Bedroom Covers, EV Charger..."
                                value={formData.name}
                                onChange={(_event, value) => handleChange(value, _event as ChangeEvent<HTMLInputElement>)}
                                validated={errors.name ? 'error' : 'default'}
                            />
                            {errors.name && <FormHelperText><HelperText><HelperTextItem variant="error">{errors.name}</HelperTextItem></HelperText></FormHelperText>}
                        </FormGroup>
                    </GridItem>

                    <GridItem span={12} lg={5}>
                        <FormGroup label="Category / Tag (Optional)" fieldId="schedule-category">
                            {!isCreatingCustomTag ? (
                                <Flex spaceItems={{ default: 'spaceItemsSm' }} alignItems={{ default: 'alignItemsCenter' }}>
                                    <FlexItem grow={{ default: 'grow' }}>
                                        <FormSelect
                                            id="schedule-category"
                                            name="category"
                                            value={formData.category || ''}
                                            onChange={(_event, value) => {
                                                if (value === '__custom__') {
                                                    setIsCreatingCustomTag(true);
                                                } else {
                                                    handleChange(value, _event as any);
                                                }
                                            }}
                                        >
                                            <FormSelectOption value="" label="-- None (No Tag) --" />
                                            {tagOptions.map(tag => (
                                                <FormSelectOption key={tag} value={tag} label={`🏷️ ${tag}`} />
                                            ))}
                                            <FormSelectOption value="__custom__" label="+ Create New Tag..." />
                                        </FormSelect>
                                    </FlexItem>
                                    <FlexItem>
                                        <Button variant="secondary" icon={<TagIcon />} onClick={() => setIsCreatingCustomTag(true)}>
                                            New Tag
                                        </Button>
                                    </FlexItem>
                                    {formData.category && (
                                        <FlexItem>
                                            <Button variant="plain" aria-label="Remove tag" onClick={handleClearTag}>
                                                <TimesIcon />
                                            </Button>
                                        </FlexItem>
                                    )}
                                </Flex>
                            ) : (
                                <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                                    <FlexItem grow={{ default: 'grow' }}>
                                        <TextInput
                                            autoFocus
                                            id="custom-category-input"
                                            value={customTagInput}
                                            onChange={(_e, val) => setCustomTagInput(val)}
                                            placeholder="Type tag name (e.g. Office, Blinds)..."
                                            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleApplyCustomTag(); } }}
                                        />
                                    </FlexItem>
                                    <FlexItem>
                                        <Button variant="primary" onClick={handleApplyCustomTag} isDisabled={!customTagInput.trim()}>
                                            Save
                                        </Button>
                                    </FlexItem>
                                    <FlexItem>
                                        <Button variant="link" onClick={() => setIsCreatingCustomTag(false)}>
                                            Cancel
                                        </Button>
                                    </FlexItem>
                                </Flex>
                            )}
                        </FormGroup>
                    </GridItem>

                    {/* --- SCHEDULE TYPE SELECTOR --- */}
                    <GridItem span={12}>
                        <Card isFlat style={{ border: '1px solid #38BDF8', backgroundColor: '#1E293B' }}>
                            <CardBody style={{ padding: '0.85rem 1rem' }}>
                                <FormGroup label="Schedule Type" fieldId="schedule-type-selector">
                                    <Grid hasGutter md={4}>
                                        <GridItem span={12} lg={4}>
                                            <Radio
                                                id="strategy-standard"
                                                name="execution_strategy"
                                                label="🕒 Standard"
                                                isChecked={isStandardMode}
                                                onChange={() => selectScheduleType('standard')}
                                                description="Clock, Sun, Device, Custom Event, or Interval triggers."
                                            />
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <Radio
                                                id="strategy-choose"
                                                name="execution_strategy"
                                                label="🔀 Multi-Branch"
                                                isChecked={isChooseMode}
                                                onChange={() => selectScheduleType('choose')}
                                                description="Multiple If / Else-If branches for different entities or times."
                                            />
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <Radio
                                                id="strategy-adaptive"
                                                name="execution_strategy"
                                                label="🎚️ Adaptive"
                                                isChecked={isAdaptiveMode}
                                                onChange={() => selectScheduleType('adaptive')}
                                                description="Continuous solar cover tracking, climate, scaling, or hysteresis."
                                            />
                                        </GridItem>
                                    </Grid>
                                </FormGroup>
                            </CardBody>
                        </Card>
                    </GridItem>

                    <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>

                    {/* --- STEP 2: DOMAIN & SERVICE SELECTION --- */}
                    <GridItem span={12} lg={7}>
                        <FormGroup fieldId="domain-selection" label="1. Select Domain / Device Type" isRequired isStack>
                            <Flex flexWrap={{ default: 'wrap' }} spaceItems={{ default: 'spaceItemsMd' }}>
                                {Object.entries(DOMAIN_SERVICES).map(([key, info]: [string, DomainServiceInfo]) => (
                                    <FlexItem key={key}>
                                        <Radio
                                            id={`domain-${key}`}
                                            name="domain"
                                            label={info.label}
                                            value={key}
                                            isChecked={formData.domain === key}
                                            onChange={(event, checked) => checked && handleChange(key, event)}
                                        />
                                    </FlexItem>
                                ))}
                            </Flex>
                        </FormGroup>
                    </GridItem>

                    <GridItem span={12} lg={5}>
                        <FormGroup label="2. Select Action / Service" isRequired fieldId="service-select">
                            <FormSelect
                                id="service-select"
                                name="service"
                                value={formData.service}
                                isDisabled={!formData.domain}
                                onChange={(event, value) => handleSelectChange(value, event.currentTarget.name)}
                                validated={errors.service ? 'error' : 'default'}
                            >
                                <FormSelectOption value="" label="Select a service..." />
                                {currentServices.map((s: any) => <FormSelectOption key={s.value} value={s.value} label={s.label} />)}
                            </FormSelect>
                            {errors.service && <FormHelperText><HelperText><HelperTextItem variant="error">{errors.service}</HelperTextItem></HelperText></FormHelperText>}
                        </FormGroup>
                    </GridItem>

                    {showPosition && (
                        <GridItem span={12} lg={4}>
                            <FormGroup label="Target Cover Position (%)" fieldId="cover-pos-input">
                                <NumberInput value={formatNumberInputValue(formData.position)} min={0} max={100} onMinus={() => handleNumberInputStep((Number(formData.position) || 0) - 5, 'position')} onPlus={() => handleNumberInputStep((Number(formData.position) || 0) + 5, 'position')} onChange={handleNumberInputChange} inputName="position"/>
                            </FormGroup>
                        </GridItem>
                    )}
                    {showTemperature && (
                        <GridItem span={12} lg={4}>
                            <FormGroup label="Target Temperature" fieldId="climate-temp-input">
                                <NumberInput value={formatNumberInputValue(formData.temperature)} step={0.5} onMinus={() => handleNumberInputStep((Number(formData.temperature) || 0) - 0.5, 'temperature')} onPlus={() => handleNumberInputStep((Number(formData.temperature) || 0) + 0.5, 'temperature')} onChange={handleNumberInputChange} inputName="temperature"/>
                            </FormGroup>
                        </GridItem>
                    )}
                    {showSwingMode && (
                        <GridItem span={12} lg={4}>
                            <FormGroup label="Swing Mode Setting" fieldId="swing-mode-input" isRequired>
                                <TextInput id="swing-mode-input" name="swing_mode" value={formData.swing_mode || ''} onChange={(_event, value) => handleChange(value, _event as ChangeEvent<HTMLInputElement>)} placeholder="e.g. vertical, horizontal, off" />
                            </FormGroup>
                        </GridItem>
                    )}
                    {showPresetMode && (
                        <GridItem span={12} lg={4}>
                            <FormGroup label="Preset Mode Setting" fieldId="preset-mode-input" isRequired>
                                <TextInput id="preset-mode-input" name="preset_mode" value={formData.preset_mode || ''} onChange={(_event, value) => handleChange(value, _event as ChangeEvent<HTMLInputElement>)} placeholder="e.g. eco, comfort, boost, away" />
                            </FormGroup>
                        </GridItem>
                    )}

                    {/* --- STEP 3: PROGRESSIVE ENTITY SELECTOR --- */}
                    {(formData.service || uniqueSelectedEntities.length > 0) && (
                        <GridItem span={12}>
                            <FormGroup label={`3. Select Target Entities (${uniqueSelectedEntities.length} selected)`} fieldId="entities-selection">
                                <Grid hasGutter>
                                    <GridItem span={6}>
                                        <TextInput
                                            placeholder={`Filter ${domainEntities.length} available entities...`}
                                            value={availableFilter}
                                            onChange={(_event, value) => setAvailableFilter(value)}
                                            aria-label="Filter available entities"
                                            className="pf-v5-u-mb-xs"
                                        />
                                        <div style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', height: '185px', overflowY: 'auto', borderRadius: '4px' }}>
                                            {domainEntities.length === 0 && <div style={{ padding: '8px', color: 'var(--pf-v5-global--Color--200)' }}>No entities found for domain.</div>}
                                            {availableItems.map(e => (
                                                <div
                                                    key={e.id}
                                                    style={{ padding: '5px 10px', cursor: 'pointer', borderBottom: '1px solid rgba(255,255,255,0.04)', fontSize: '13px' }}
                                                    onClick={() => addEntity(e.id)}
                                                >
                                                    {e.text} <span style={{ fontSize: '11px', color: 'var(--pf-v5-global--Color--200)' }}>({e.id})</span>
                                                </div>
                                            ))}
                                        </div>
                                    </GridItem>
                                    <GridItem span={6}>
                                        <div style={{ marginBottom: '4px', fontSize: '13px', fontWeight: 'bold' }}>
                                            Execution Order <Badge isRead>{selectedItems.length}</Badge>
                                        </div>
                                        <DataList aria-label="Selected entities" isCompact style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', height: '185px', overflowY: 'auto', borderRadius: '4px' }} selectedDataListItemId={activeSelectedId} onSelectDataListItem={(_event, id) => setActiveSelectedId(id)}>
                                            {selectedItems.map((item, index) => (
                                                <DataListItem key={item.id} id={item.id}>
                                                    <DataListItemRow>
                                                        <DataListItemCells dataListCells={[<DataListCell key="primary content"><span style={{ fontSize: '13px' }}>{index + 1}. {item.text}</span></DataListCell>]}/>
                                                        <DataListAction aria-labelledby={`item-${item.id}-actions`} id={`item-${item.id}-actions`} aria-label="Actions">
                                                             <Tooltip content="Move Up"><Button variant="plain" size="sm" aria-label="Move Up" onClick={() => moveEntity(item.id, 'up')} isDisabled={index === 0}><ArrowUpIcon /></Button></Tooltip>
                                                             <Tooltip content="Move Down"><Button variant="plain" size="sm" aria-label="Move Down" onClick={() => moveEntity(item.id, 'down')} isDisabled={index === selectedItems.length - 1}><ArrowDownIcon /></Button></Tooltip>
                                                             <Tooltip content="Remove"><Button variant="plain" size="sm" aria-label="Remove" onClick={() => removeEntity(item.id)}><TimesIcon /></Button></Tooltip>
                                                        </DataListAction>
                                                    </DataListItemRow>
                                                </DataListItem>
                                            ))}
                                        </DataList>
                                    </GridItem>
                                </Grid>
                            </FormGroup>
                        </GridItem>
                    )}

                    {/* --- STEP 4: PROGRESSIVE DISCLOSURE PILL BAR --- */}
                    {formData.service && (
                        <>
                            <GridItem span={12}><Divider className="pf-v5-u-my-xs" /></GridItem>
                            <GridItem span={12}>
                                <FormGroup fieldId="optional-enhancements-bar" label="4. Optional Action Enhancements (Select to Configure)">
                                    <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                        {uniqueSelectedEntities.length > 0 && (
                                            <FlexItem>
                                                <Checkbox
                                                    id="pill-enable-guards"
                                                    name="enable_entity_guards"
                                                    label={`🛡️ Window / Safety Guards (${formData.entity_guards?.length || 0})`}
                                                    isChecked={formData.enable_entity_guards}
                                                    onChange={(event, checked) => {
                                                        if (handleCheckboxChange) handleCheckboxChange(checked, event);
                                                        else handleChange(checked, event);
                                                        if (checked && (!formData.entity_guards || formData.entity_guards.length === 0)) {
                                                            addEntityGuard();
                                                        }
                                                    }}
                                                />
                                            </FlexItem>
                                        )}
                                        {!isAdaptiveMode && (
                                            <>
                                                <FlexItem>
                                                    <Checkbox
                                                        id="pill-enable-sequence"
                                                        label={`⛓️ Chained Action Sequence (${formData.additional_actions?.length || 0})`}
                                                        isChecked={enableSequence || (formData.additional_actions?.length || 0) > 0}
                                                        onChange={(_e, checked) => {
                                                            setEnableSequence(checked);
                                                            if (checked && (!formData.additional_actions || formData.additional_actions.length === 0)) {
                                                                addAdditionalAction();
                                                            } else if (!checked) {
                                                                handleSelectChange([], 'additional_actions');
                                                            }
                                                        }}
                                                    />
                                                </FlexItem>
                                                <FlexItem>
                                                    <Checkbox
                                                        id="pill-enable-ai"
                                                        label="🤖 AI Camera / Image Analyzer"
                                                        isChecked={!!formData.ai_config?.enabled}
                                                        onChange={(_e, checked) => handleSelectChange({ ...(formData.ai_config || {}), enabled: checked }, 'ai_config')}
                                                    />
                                                </FlexItem>
                                                <FlexItem>
                                                    <Checkbox
                                                        id="pill-enable-notify"
                                                        label="📱 Smart Phone Push Notification"
                                                        isChecked={!!formData.notification_config?.enabled}
                                                        onChange={(_e, checked) => handleSelectChange({ ...(formData.notification_config || {}), enabled: checked }, 'notification_config')}
                                                    />
                                                </FlexItem>
                                            </>
                                        )}
                                    </Flex>
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    {/* --- 4a. SAFETY GUARDS PANEL (Phase 3: includes Ventilation / Safety Hold Position!) --- */}
                    {formData.enable_entity_guards && uniqueSelectedEntities.length > 0 && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--warning-color--100)', backgroundColor: '#1E1E1E' }}>
                                <CardHeader>
                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                        <FlexItem><ShieldAltIcon style={{ color: 'var(--pf-v5-global--warning-color--100)' }} /></FlexItem>
                                        <FlexItem><b>Per-Entity Safety Guards / Window &amp; Ventilation Interlocks</b></FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    {(formData.entity_guards || []).map((guard, gIdx) => (
                                        <div key={guard.id || `guard_${gIdx}`} style={{ paddingBottom: '12px', marginBottom: '12px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                                            <Grid hasGutter md={6}>
                                                <GridItem span={12} lg={3}>
                                                    <FormGroup label="Target Device / Cover" fieldId={`guard-target-${gIdx}`}>
                                                        <FormSelect
                                                            id={`guard-target-${gIdx}`}
                                                            value={guard.target_entity}
                                                            onChange={(_e, val) => updateEntityGuard(gIdx, 'target_entity', val)}
                                                        >
                                                            {uniqueSelectedEntities.map(entId => {
                                                                const friendly = allEntities.find(e => e.entity_id === entId)?.attributes?.friendly_name || entId;
                                                                return <FormSelectOption key={entId} value={entId} label={friendly} />;
                                                            })}
                                                        </FormSelect>
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={3}>
                                                    <FormGroup label="Safety / Window Sensor" fieldId={`guard-sensor-${gIdx}`}>
                                                        <SearchableEntitySelect
                                                            value={guard.guard_sensor}
                                                            onChange={(val: string) => updateEntityGuard(gIdx, 'guard_sensor', val)}
                                                            entities={allEntities}
                                                            placeholder="Select window/door sensor..."
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={2}>
                                                    <FormGroup label="Operator" fieldId={`guard-op-${gIdx}`}>
                                                        <FormSelect
                                                            id={`guard-op-${gIdx}`}
                                                            value={guard.operator || '=='}
                                                            onChange={(_e, val) => updateEntityGuard(gIdx, 'operator', val)}
                                                        >
                                                            <FormSelectOption value="==" label="Is (==)" />
                                                            <FormSelectOption value="!=" label="Not (!=)" />
                                                            <FormSelectOption value="<" label="Below (<)" />
                                                            <FormSelectOption value=">" label="Above (>)" />
                                                        </FormSelect>
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={2}>
                                                    <FormGroup label="Allowed State" fieldId={`guard-state-${gIdx}`}>
                                                        <TextInput
                                                            id={`guard-state-${gIdx}`}
                                                            value={guard.allowed_state}
                                                            onChange={(_e, val) => updateEntityGuard(gIdx, 'allowed_state', val)}
                                                            placeholder="off"
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={2}>
                                                    <FormGroup label="Apply On" fieldId={`guard-scope-${gIdx}`}>
                                                        <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'nowrap' }}>
                                                            <FlexItem grow={{ default: 'grow' }}>
                                                                <FormSelect
                                                                    id={`guard-scope-${gIdx}`}
                                                                    value={guard.scope || 'end'}
                                                                    onChange={(_e, val) => updateEntityGuard(gIdx, 'scope', val)}
                                                                >
                                                                    <FormSelectOption value="end" label="End" />
                                                                    <FormSelectOption value="start" label="Start" />
                                                                    <FormSelectOption value="both" label="Both" />
                                                                </FormSelect>
                                                            </FlexItem>
                                                            <FlexItem>
                                                                <Button variant="plain" aria-label="Remove guard" onClick={() => removeEntityGuard(gIdx)}><TimesIcon /></Button>
                                                            </FlexItem>
                                                        </Flex>
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="Ventilation Floor / Hold Position (Optional)" fieldId={`guard-vent-${gIdx}`}>
                                                        <TextInput
                                                            id={`guard-vent-${gIdx}`}
                                                            type="number"
                                                            value={guard.ventilation_position !== undefined ? String(guard.ventilation_position) : ''}
                                                            onChange={(_e, val) => updateEntityGuard(gIdx, 'ventilation_position', val)}
                                                            placeholder="Blank = block, or e.g. 30 (%)"
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                {guard.ventilation_position !== undefined && String(guard.ventilation_position).trim() !== '' && (
                                                    <>
                                                        <GridItem span={12} lg={4}>
                                                            <FormGroup label="Wind Sensor (Optional — Retract if Windy)" fieldId={`guard-wind-${gIdx}`}>
                                                                <SearchableEntitySelect
                                                                    value={guard.wind_sensor || ''}
                                                                    onChange={(val: string) => updateEntityGuard(gIdx, 'wind_sensor', val)}
                                                                    entities={(allEntities || []).filter(e => e.entity_id.startsWith('sensor.'))}
                                                                    placeholder="e.g. sensor.wunderground_wind_gust"
                                                                />
                                                            </FormGroup>
                                                        </GridItem>
                                                        <GridItem span={12} lg={4}>
                                                            <FormGroup label="Wind Fallback Sensor (Optional)" fieldId={`guard-wind-fb-${gIdx}`}>
                                                                <SearchableEntitySelect
                                                                    value={guard.wind_fallback_sensor || ''}
                                                                    onChange={(val: string) => updateEntityGuard(gIdx, 'wind_fallback_sensor', val)}
                                                                    entities={(allEntities || []).filter(e => e.entity_id.startsWith('sensor.'))}
                                                                    placeholder="e.g. sensor.lyall_bay_wind_gust"
                                                                />
                                                            </FormGroup>
                                                        </GridItem>
                                                        {guard.wind_sensor && (
                                                            <>
                                                                <GridItem span={6} lg={3}>
                                                                    <FormGroup label="Max Wind for Ventilation" fieldId={`guard-max-wind-${gIdx}`}>
                                                                        <TextInput
                                                                            id={`guard-max-wind-${gIdx}`}
                                                                            type="number"
                                                                            value={guard.max_wind_speed !== undefined ? String(guard.max_wind_speed) : '20'}
                                                                            onChange={(_e, val) => updateEntityGuard(gIdx, 'max_wind_speed', val)}
                                                                            placeholder="20"
                                                                        />
                                                                    </FormGroup>
                                                                </GridItem>
                                                                <GridItem span={6} lg={3}>
                                                                    <FormGroup label="High-Wind Safe Position (%)" fieldId={`guard-hw-pos-${gIdx}`}>
                                                                        <TextInput
                                                                            id={`guard-hw-pos-${gIdx}`}
                                                                            type="number"
                                                                            value={guard.high_wind_position !== undefined ? String(guard.high_wind_position) : '100'}
                                                                            onChange={(_e, val) => updateEntityGuard(gIdx, 'high_wind_position', val)}
                                                                            placeholder="100"
                                                                        />
                                                                    </FormGroup>
                                                                </GridItem>
                                                            </>
                                                        )}
                                                    </>
                                                )}
                                            </Grid>
                                        </div>
                                    ))}
                                    <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addEntityGuard}>
                                        + Add Another Safety Guard
                                    </Button>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* --- 4b. ACTION SEQUENCE PANEL --- */}
                    {(enableSequence || (formData.additional_actions && formData.additional_actions.length > 0)) && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: '#1E1E1E' }}>
                                <CardHeader><b>Chained Action Sequence</b></CardHeader>
                                <CardBody>
                                    {(formData.additional_actions || []).map((act, idx) => {
                                        const actServices = haServicesCatalog?.domains && haServicesCatalog.domains[act.domain]
                                            ? haServicesCatalog.domains[act.domain]
                                            : DOMAIN_SERVICES[act.domain]?.services || [];

                                        return (
                                            <div key={act.id || `act_${idx}`} style={{ paddingBottom: '12px', marginBottom: '12px', borderBottom: '1px solid var(--pf-v5-global--BorderColor--100)' }}>
                                                <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-xs">
                                                    <FlexItem><b>Step {idx + 2}</b></FlexItem>
                                                    <FlexItem><Button variant="plain" aria-label="Remove action" onClick={() => removeAdditionalAction(idx)}><TimesIcon /></Button></FlexItem>
                                                </Flex>
                                                <Grid hasGutter md={6}>
                                                    <GridItem span={12} lg={3}>
                                                        <FormGroup label="Delay (Sec)" fieldId={`act-delay-${idx}`}>
                                                            <NumberInput id={`act-delay-${idx}`} value={formatNumberInputValue(act.delay ?? 2)} min={0} max={3600} onMinus={() => updateAdditionalAction(idx, 'delay', Math.max(0, Number(act.delay || 0) - 1))} onPlus={() => updateAdditionalAction(idx, 'delay', Number(act.delay || 0) + 1)} onChange={(e) => updateAdditionalAction(idx, 'delay', Number(e.currentTarget.value))} widthChars={4} />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={3}>
                                                        <FormGroup label="Domain" fieldId={`act-domain-${idx}`}>
                                                            <FormSelect id={`act-domain-${idx}`} value={act.domain} onChange={(_e, val) => updateAdditionalAction(idx, 'domain', val)}>
                                                                {Object.entries(DOMAIN_SERVICES).map(([k, info]) => <FormSelectOption key={k} value={k} label={info.label} />)}
                                                            </FormSelect>
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={6}>
                                                        <FormGroup label="Service" fieldId={`act-svc-${idx}`}>
                                                            <FormSelect id={`act-svc-${idx}`} value={act.service} onChange={(_e, val) => updateAdditionalAction(idx, 'service', val)}>
                                                                <FormSelectOption value="" label="Select a service..." />
                                                                {actServices.map((s: any) => <FormSelectOption key={s.value} value={s.value} label={s.label} />)}
                                                            </FormSelect>
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={5}>
                                                        <FormGroup label="Wait Template (Optional condition before running step)" fieldId={`act-wait-${idx}`}>
                                                            <TextInput id={`act-wait-${idx}`} value={act.wait_template || ''} onChange={(_e, val) => updateAdditionalAction(idx, 'wait_template', val)} placeholder="e.g. {{ states('sensor.powercord_power') | float(0) < 1.5 }}" />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={3}>
                                                        <FormGroup label="Wait Timeout (Sec)" fieldId={`act-wait-to-${idx}`}>
                                                            <NumberInput id={`act-wait-to-${idx}`} value={formatNumberInputValue(act.wait_timeout ?? 5)} min={1} max={60} onMinus={() => updateAdditionalAction(idx, 'wait_timeout', Math.max(1, Number(act.wait_timeout || 5) - 1))} onPlus={() => updateAdditionalAction(idx, 'wait_timeout', Math.min(60, Number(act.wait_timeout || 5) + 1))} onChange={(e) => updateAdditionalAction(idx, 'wait_timeout', Number(e.currentTarget.value) || 5)} widthChars={4} />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={4} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '6px' }}>
                                                        <Checkbox
                                                            id={`act-cont-to-${idx}`}
                                                            label="Continue sequence if Wait times out"
                                                            isChecked={act.continue_on_timeout !== false}
                                                            onChange={(_e, checked) => updateAdditionalAction(idx, 'continue_on_timeout', checked)}
                                                        />
                                                    </GridItem>
                                                    <GridItem span={12} lg={6}>
                                                        <FormGroup label="Step Data Payload (Optional JSON)" fieldId={`act-payload-${idx}`}>
                                                            <TextInput id={`act-payload-${idx}`} value={act.actions || ''} onChange={(_e, val) => updateAdditionalAction(idx, 'actions', val)} placeholder='e.g. {"option": "Rainbow-Custom"}' />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={6}>
                                                        <FormGroup label="Target Entities" fieldId={`act-entities-${idx}`}>
                                                            <Flex spaceItems={{ default: 'spaceItemsMd' }} flexWrap={{ default: 'wrap' }}>
                                                                {uniqueSelectedEntities.map(entId => {
                                                                    const isChecked = (act.entities || []).includes(entId);
                                                                    const friendly = (allEntities || []).find(e => e.entity_id === entId)?.attributes?.friendly_name || entId;
                                                                    return (
                                                                        <FlexItem key={entId}>
                                                                            <Checkbox id={`act-${idx}-ent-${entId}`} label={friendly} isChecked={isChecked} onChange={(_e, checked) => toggleActionEntity(idx, entId, checked)} />
                                                                        </FlexItem>
                                                                    );
                                                                })}
                                                            </Flex>
                                                        </FormGroup>
                                                    </GridItem>
                                                </Grid>
                                            </div>
                                        );
                                    })}
                                    <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addAdditionalAction}>
                                        + Add Another Step
                                    </Button>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* --- 4c. AI VISION PANEL --- */}
                    {formData.ai_config?.enabled && (
                        <GridItem span={12}>
                            <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #38BDF8' }}>
                                <CardHeader>
                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                        <FlexItem><RobotIcon style={{ color: '#38BDF8' }} /></FlexItem>
                                        <FlexItem><b>AI Vision / Image Analyzer Configuration</b></FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    <Grid hasGutter md={6}>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="AI Provider Architecture" fieldId="ai-provider-type">
                                                <FormSelect
                                                    id="ai-provider-type"
                                                    value={formData.ai_config.provider_type || 'ai_task'}
                                                    onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, provider_type: val }, 'ai_config')}
                                                >
                                                    <FormSelectOption value="ai_task" label="HA Native AI Task (ai_task.generate_data)" />
                                                    <FormSelectOption value="llmvision" label="HACS LLM Vision (llmvision.image_analyzer)" />
                                                    <FormSelectOption value="google_genai" label="Google GenAI Conversation" />
                                                    <FormSelectOption value="custom" label="Custom Service (?return_response)" />
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Source Camera / Image Entity" fieldId="ai-image-entity">
                                                <SearchableEntitySelect
                                                    value={formData.ai_config.image_entity || ''}
                                                    onChange={(val) => handleSelectChange({ ...formData.ai_config, image_entity: val }, 'ai_config')}
                                                    entities={(allEntities || []).filter(e => e.entity_id.startsWith('camera.') || e.entity_id.startsWith('image.'))}
                                                    placeholder="Select camera or image entity..."
                                                />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Suppress if AI Response Contains" fieldId="ai-suppress-phrase">
                                                <TextInput
                                                    id="ai-suppress-phrase"
                                                    value={formData.ai_config.suppress_if_contains || ''}
                                                    onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, suppress_if_contains: val }, 'ai_config')}
                                                    placeholder="e.g. False Alarm"
                                                />
                                            </FormGroup>
                                        </GridItem>

                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Pre-Delay Before Capture (Sec)" fieldId="ai-pre-delay">
                                                <NumberInput
                                                    id="ai-pre-delay"
                                                    value={formatNumberInputValue(formData.ai_config.pre_delay_sec ?? 0)}
                                                    min={0}
                                                    max={30}
                                                    onMinus={() => handleSelectChange({ ...formData.ai_config, pre_delay_sec: Math.max(0, Number(formData.ai_config.pre_delay_sec || 0) - 1) }, 'ai_config')}
                                                    onChange={(e) => handleSelectChange({ ...formData.ai_config, pre_delay_sec: Number(e.currentTarget.value) || 0 }, 'ai_config')}
                                                    onPlus={() => handleSelectChange({ ...formData.ai_config, pre_delay_sec: Math.min(30, Number(formData.ai_config.pre_delay_sec || 0) + 1) }, 'ai_config')}
                                                    widthChars={4}
                                                />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Wait for Fresh Image Update (Sec)" fieldId="ai-wait-fresh">
                                                <NumberInput
                                                    id="ai-wait-fresh"
                                                    value={formatNumberInputValue(formData.ai_config.wait_for_fresh_image_sec ?? 0)}
                                                    min={0}
                                                    max={30}
                                                    onMinus={() => handleSelectChange({ ...formData.ai_config, wait_for_fresh_image_sec: Math.max(0, Number(formData.ai_config.wait_for_fresh_image_sec || 0) - 1) }, 'ai_config')}
                                                    onChange={(e) => handleSelectChange({ ...formData.ai_config, wait_for_fresh_image_sec: Number(e.currentTarget.value) || 0 }, 'ai_config')}
                                                    onPlus={() => handleSelectChange({ ...formData.ai_config, wait_for_fresh_image_sec: Math.min(30, Number(formData.ai_config.wait_for_fresh_image_sec || 0) + 1) }, 'ai_config')}
                                                    widthChars={4}
                                                />
                                            </FormGroup>
                                        </GridItem>

                                        {formData.ai_config.provider_type === 'ai_task' && (
                                            <>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="Task Name" fieldId="ai-task-name">
                                                        <TextInput id="ai-task-name" value={formData.ai_config.task_name || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, task_name: val }, 'ai_config')} placeholder="camera_motion_analysis" />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={6}>
                                                    <FormGroup label="AI Task Entity (Optional)" fieldId="ai-task-entity">
                                                        <SearchableEntitySelect
                                                            value={formData.ai_config.ai_task_entity || ''}
                                                            onChange={(val) => handleSelectChange({ ...formData.ai_config, ai_task_entity: val }, 'ai_config')}
                                                            entities={(allEntities || []).filter(e => e.entity_id.startsWith('ai_task.'))}
                                                            placeholder="Use Home Assistant default AI task entity..."
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                            </>
                                        )}

                                        {formData.ai_config.provider_type === 'llmvision' && (
                                            <>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="LLM Vision Service" fieldId="ai-llm-service">
                                                        <TextInput id="ai-llm-service" value={formData.ai_config.llmvision_service || 'image_analyzer'} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, llmvision_service: val }, 'ai_config')} placeholder="image_analyzer" />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="LLM Vision Provider ID" fieldId="ai-llm-provider">
                                                        <TextInput id="ai-llm-provider" value={formData.ai_config.provider || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, provider: val }, 'ai_config')} placeholder="01K213738..." />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="Model Name" fieldId="ai-llm-model">
                                                        <TextInput id="ai-llm-model" value={formData.ai_config.model || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, model: val }, 'ai_config')} placeholder="gemini-3.8-flash" />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={2}>
                                                    <FormGroup label="Max Tokens" fieldId="ai-llm-tokens">
                                                        <NumberInput
                                                            id="ai-llm-tokens"
                                                            value={formatNumberInputValue(formData.ai_config.max_tokens ?? 150)}
                                                            min={20}
                                                            max={3000}
                                                            onMinus={() => handleSelectChange({ ...formData.ai_config, max_tokens: Math.max(20, Number(formData.ai_config.max_tokens || 150) - 25) }, 'ai_config')}
                                                            onChange={(e) => handleSelectChange({ ...formData.ai_config, max_tokens: Number(e.currentTarget.value) || 150 }, 'ai_config')}
                                                            onPlus={() => handleSelectChange({ ...formData.ai_config, max_tokens: Number(formData.ai_config.max_tokens || 150) + 25 }, 'ai_config')}
                                                            widthChars={4}
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={2}>
                                                    <FormGroup label="Target Width" fieldId="ai-llm-width">
                                                        <NumberInput
                                                            id="ai-llm-width"
                                                            value={formatNumberInputValue(formData.ai_config.target_width ?? 1280)}
                                                            min={320}
                                                            max={3840}
                                                            onMinus={() => handleSelectChange({ ...formData.ai_config, target_width: Math.max(320, Number(formData.ai_config.target_width || 1280) - 160) }, 'ai_config')}
                                                            onChange={(e) => handleSelectChange({ ...formData.ai_config, target_width: Number(e.currentTarget.value) || 1280 }, 'ai_config')}
                                                            onPlus={() => handleSelectChange({ ...formData.ai_config, target_width: Math.min(3840, Number(formData.ai_config.target_width || 1280) + 160) }, 'ai_config')}
                                                            widthChars={4}
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12}>
                                                    <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                                        <FlexItem>
                                                            <Checkbox id="ai-llm-gen-title" label="Generate Title" isChecked={formData.ai_config.generate_title !== false} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, generate_title: val }, 'ai_config')} />
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Checkbox id="ai-llm-remember" label="Remember (Store in Timeline)" isChecked={!!formData.ai_config.remember} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, remember: val }, 'ai_config')} />
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Checkbox id="ai-llm-expose" label="Expose Images" isChecked={!!formData.ai_config.expose_images} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, expose_images: val }, 'ai_config')} />
                                                        </FlexItem>
                                                    </Flex>
                                                </GridItem>
                                            </>
                                        )}

                                        {formData.ai_config.provider_type === 'google_genai' && (
                                            <GridItem span={12} lg={4}>
                                                <FormGroup label="Image File Path" fieldId="ai-genai-filename">
                                                    <TextInput id="ai-genai-filename" value={formData.ai_config.image_filename || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, image_filename: val }, 'ai_config')} placeholder="/config/www/snapshot.jpg" />
                                                </FormGroup>
                                            </GridItem>
                                        )}

                                        {formData.ai_config.provider_type === 'custom' && (
                                            <>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="Custom Service (domain.service)" fieldId="ai-custom-svc">
                                                        <TextInput id="ai-custom-svc" value={formData.ai_config.custom_service || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, custom_service: val }, 'ai_config')} placeholder="ai_task.generate_data" />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12}>
                                                    <FormGroup label="Custom Payload (JSON)" fieldId="ai-custom-payload">
                                                        <TextArea id="ai-custom-payload" value={formData.ai_config.custom_payload || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, custom_payload: val }, 'ai_config')} rows={2} placeholder='{"key": "value"}' />
                                                    </FormGroup>
                                                </GridItem>
                                            </>
                                        )}

                                        <GridItem span={12}>
                                            <FormGroup label="AI Prompt / Instructions" fieldId="ai-prompt">
                                                <TextArea id="ai-prompt" value={formData.ai_config.prompt || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, prompt: val }, 'ai_config')} rows={3} />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12}>
                                            <FormGroup label="Extra Payload Fields (Optional JSON)" fieldId="ai-extra-json">
                                                <TextInput id="ai-extra-json" value={formData.ai_config.extra_payload_json || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, extra_payload_json: val }, 'ai_config')} placeholder='e.g. {"response_format": "text"}' />
                                            </FormGroup>
                                        </GridItem>
                                    </Grid>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* --- 4d. SMART PUSH NOTIFICATION PANEL (Malte-style!) --- */}
                    {formData.notification_config?.enabled && (
                        <GridItem span={12}>
                            <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #F59E0B' }}>
                                <CardHeader>
                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                        <FlexItem><BellIcon style={{ color: '#F59E0B' }} /></FlexItem>
                                        <FlexItem><b>Smart Phone Push Notification Configuration</b></FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    <Grid hasGutter md={6}>
                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Primary Notification Service" fieldId="notif-service">
                                                <FormSelect
                                                    id="notif-service"
                                                    value={formData.notification_config.service || 'notify.notify'}
                                                    onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, service: val }, 'notification_config')}
                                                >
                                                    <FormSelectOption value="notify.notify" label="notify.notify (Default)" />
                                                    {(haServicesCatalog?.notify_services || []).map((ns: any) => (
                                                        <FormSelectOption key={ns.value} value={ns.value} label={ns.label} />
                                                    ))}
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Additional Phones / Targets (Optional)" fieldId="notif-extra-services">
                                                <FormSelect
                                                    id="notif-extra-services"
                                                    value=""
                                                    onChange={(_e, val) => addExtraNotifyService(val)}
                                                >
                                                    <FormSelectOption value="" label="+ Add another notify target..." />
                                                    {(haServicesCatalog?.notify_services || []).map((ns: any) => (
                                                        <FormSelectOption key={ns.value} value={ns.value} label={ns.label} />
                                                    ))}
                                                </FormSelect>
                                                {(formData.notification_config.services || []).length > 0 && (
                                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }} className="pf-v5-u-mt-xs">
                                                        {(formData.notification_config.services || []).map(svc => (
                                                            <FlexItem key={svc}>
                                                                <Label isCompact color="gold" onClose={() => removeExtraNotifyService(svc)}>{svc}</Label>
                                                            </FlexItem>
                                                        ))}
                                                    </Flex>
                                                )}
                                            </FormGroup>
                                        </GridItem>

                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Notification Title" fieldId="notif-title">
                                                <TextInput id="notif-title" value={formData.notification_config.title || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, title: val }, 'notification_config')} />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Attach Camera / Image Entity (Optional)" fieldId="notif-image-entity">
                                                <SearchableEntitySelect
                                                    value={formData.notification_config.image_entity || ''}
                                                    onChange={(val) => handleSelectChange({ ...formData.notification_config, image_entity: val }, 'notification_config')}
                                                    entities={(allEntities || []).filter(e => e.entity_id.startsWith('camera.') || e.entity_id.startsWith('image.'))}
                                                    placeholder="Optional image attachment..."
                                                />
                                            </FormGroup>
                                        </GridItem>

                                        <GridItem span={12}>
                                            <FormGroup label="Notification Message (Supports Jinja2, {{ ai_response }}, {{ timestamp }})" fieldId="notif-msg">
                                                <TextArea
                                                    id="notif-msg"
                                                    value={formData.notification_config.message || ''}
                                                    onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, message: val }, 'notification_config')}
                                                    rows={3}
                                                    placeholder="Message text or Jinja2 template..."
                                                />
                                            </FormGroup>
                                        </GridItem>

                                        {/* Visual Android / iOS Styling Pickers */}
                                        <GridItem span={6} lg={3}>
                                            <FormGroup label="Color (Android)" fieldId="notif-color">
                                                <FormSelect id="notif-color" value={formData.notification_config.color || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, color: val }, 'notification_config')}>
                                                    <FormSelectOption value="" label="Default" />
                                                    <FormSelectOption value="red" label="🔴 Red" />
                                                    <FormSelectOption value="orange" label="🟠 Orange" />
                                                    <FormSelectOption value="yellow" label="🟡 Yellow" />
                                                    <FormSelectOption value="green" label="🟢 Green" />
                                                    <FormSelectOption value="blue" label="🔵 Blue" />
                                                    <FormSelectOption value="purple" label="🟣 Purple" />
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={6} lg={3}>
                                            <FormGroup label="Icon (Android MDI)" fieldId="notif-icon">
                                                <FormSelect id="notif-icon" value={formData.notification_config.icon || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, icon: val }, 'notification_config')}>
                                                    <FormSelectOption value="" label="Default" />
                                                    <FormSelectOption value="alert" label="alert" />
                                                    <FormSelectOption value="door-open" label="door-open" />
                                                    <FormSelectOption value="garage-open" label="garage-open" />
                                                    <FormSelectOption value="window-open" label="window-open" />
                                                    <FormSelectOption value="lock-open" label="lock-open" />
                                                    <FormSelectOption value="motion-sensor" label="motion-sensor" />
                                                    <FormSelectOption value="fridge-alert" label="fridge-alert" />
                                                    <FormSelectOption value="home-alert" label="home-alert" />
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={6} lg={3}>
                                            <FormGroup label="Interruption (iOS)" fieldId="notif-ios-level">
                                                <FormSelect id="notif-ios-level" value={formData.notification_config.interruption_level || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, interruption_level: val }, 'notification_config')}>
                                                    <FormSelectOption value="" label="Default" />
                                                    <FormSelectOption value="passive" label="Passive" />
                                                    <FormSelectOption value="active" label="Active" />
                                                    <FormSelectOption value="time-sensitive" label="Time Sensitive" />
                                                    <FormSelectOption value="critical" label="Critical" />
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={6} lg={3}>
                                            <FormGroup label="Notification Tag (Opt)" fieldId="notif-tag">
                                                <TextInput id="notif-tag" value={formData.notification_config.tag || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, tag: val }, 'notification_config')} placeholder="Auto-generated if empty" />
                                            </FormGroup>
                                        </GridItem>

                                        {/* Auto-Clear, Persistent, Repeat Alerts */}
                                        <GridItem span={12}>
                                            <Flex spaceItems={{ default: 'spaceItemsLg' }} flexWrap={{ default: 'wrap' }}>
                                                <FlexItem>
                                                    <Checkbox
                                                        id="notif-persistent"
                                                        label="📌 Persistent / Sticky Alert"
                                                        isChecked={!!formData.notification_config.persistent}
                                                        onChange={(_e, checked) => handleSelectChange({ ...formData.notification_config, persistent: checked }, 'notification_config')}
                                                    />
                                                </FlexItem>
                                                <FlexItem>
                                                    <Checkbox
                                                        id="notif-auto-clear"
                                                        label="🧹 Auto-Clear Alert When Issue Resolves (e.g. Door Closes)"
                                                        isChecked={!!formData.notification_config.auto_clear_on_exit}
                                                        onChange={(_e, checked) => handleSelectChange({ ...formData.notification_config, auto_clear_on_exit: checked }, 'notification_config')}
                                                    />
                                                </FlexItem>
                                                <FlexItem>
                                                    <Checkbox
                                                        id="notif-repeat-enable"
                                                        label="🔁 Repeat / Nagging Alert While Still Active"
                                                        isChecked={!!formData.notification_config.repeat_enabled}
                                                        onChange={(_e, checked) => handleSelectChange({ ...formData.notification_config, repeat_enabled: checked, repeat_interval_seconds: formData.notification_config.repeat_interval_seconds || 600 }, 'notification_config')}
                                                    />
                                                </FlexItem>
                                            </Flex>
                                        </GridItem>

                                        {formData.notification_config.repeat_enabled && (
                                            <GridItem span={12} lg={6}>
                                                <FormGroup label="⏳ Repeat Interval (Seconds — e.g. 600 = 10 mins)" fieldId="notif-repeat-sec">
                                                    <NumberInput
                                                        id="notif-repeat-sec"
                                                        value={formatNumberInputValue(formData.notification_config.repeat_interval_seconds ?? 600)}
                                                        min={30}
                                                        max={86400}
                                                        onMinus={() => handleSelectChange({ ...formData.notification_config, repeat_interval_seconds: Math.max(30, Number(formData.notification_config.repeat_interval_seconds || 600) - 60) }, 'notification_config')}
                                                        onPlus={() => handleSelectChange({ ...formData.notification_config, repeat_interval_seconds: Number(formData.notification_config.repeat_interval_seconds || 600) + 60 }, 'notification_config')}
                                                        onChange={(e) => handleSelectChange({ ...formData.notification_config, repeat_interval_seconds: Math.max(30, Number(e.currentTarget.value) || 600) }, 'notification_config')}
                                                        widthChars={5}
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                        )}

                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Click / Tap URL (Optional)" fieldId="notif-click-url">
                                                <TextInput id="notif-click-url" value={formData.notification_config.click_url || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, click_url: val }, 'notification_config')} placeholder="e.g. /lovelace/security" />
                                            </FormGroup>
                                        </GridItem>

                                        <GridItem span={12}>
                                            <FormGroup label="Custom Notification Data (Optional JSON or Jinja2 — overrides above)" fieldId="notif-custom-data">
                                                <TextArea
                                                    id="notif-custom-data"
                                                    value={formData.notification_config.custom_data_json || ''}
                                                    onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, custom_data_json: val }, 'notification_config')}
                                                    rows={2}
                                                    placeholder='e.g. {"ttl": 0, "priority": "high"}'
                                                />
                                            </FormGroup>
                                        </GridItem>
                                    </Grid>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    <GridItem span={12} className="pf-v5-u-mt-lg">
                        <Flex justifyContent={{ default: 'justifyContentFlexEnd' }}>
                            {onNext && <Button onClick={onNext} isDisabled={isNextDisabled}>Next: Triggers</Button>}
                        </Flex>
                    </GridItem>
                </Grid>
            </Form>
        </div>
    );
};

export default EntityTab;