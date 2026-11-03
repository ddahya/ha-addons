// scheduler_unified/frontend/src/components/tabs/EntityTab.tsx
import React, { FormEvent, ChangeEvent, useState, useMemo } from 'react';
import {
    Form, FormGroup, TextInput, Radio, Grid, GridItem,
    Button, Divider, NumberInput, FormSelect, FormSelectOption,
    Flex, FlexItem, FormHelperText, HelperText, HelperTextItem,
    DataList, DataListItem, DataListItemRow, DataListItemCells,
    DataListCell, DataListAction, Tooltip, Card, CardBody, CardHeader,
    Checkbox, TextArea, Badge
} from '@patternfly/react-core';
import { ArrowUpIcon, ArrowDownIcon, TimesIcon, PlusCircleIcon, TagIcon, ShieldAltIcon, RobotIcon, BellIcon } from '@patternfly/react-icons';

import { ScheduleFormData, DomainServiceInfo, DOMAIN_SERVICES, ActionItem, EntityGuardItem, Entity, HaServicesCatalog } from '../../types';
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

    // Track whether the Optional Action Sequence section is toggled open
    const [enableSequence, setEnableSequence] = useState<boolean>(
        () => Boolean(formData.additional_actions && formData.additional_actions.length > 0)
    );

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

            // Automatically sync Choose Mode branch entity order to match Tab 1 master order
            if (formData.choose_options && formData.choose_options.length > 0) {
                const syncedOpts = formData.choose_options.map(opt => ({
                    ...opt,
                    entities: (opt.entities || []).slice().sort((a, b) => arr.indexOf(a) - arr.indexOf(b))
                }));
                handleSelectChange(syncedOpts, 'choose_options');
            }

            // Automatically sync Additional Actions entity order to match Tab 1 master order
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
            id: Date.now().toString(),
            target_entity: targetEntity,
            guard_sensor: '',
            operator: '==',
            allowed_state: 'off',
            scope: 'end'
        };
        handleSelectChange([...guards, newGuard], 'entity_guards');
    };

    const updateEntityGuard = (guardId: string, field: keyof EntityGuardItem, val: any) => {
        const guards = (formData.entity_guards || []).map(g => {
            if (g.id === guardId) return { ...g, [field]: val };
            return g;
        });
        handleSelectChange(guards, 'entity_guards');
    };

    const removeEntityGuard = (guardId: string) => {
        const guards = (formData.entity_guards || []).filter(g => g.id !== guardId);
        handleSelectChange(guards, 'entity_guards');
    };

    // --- ACTION SEQUENCE LOGIC ---
    const addAdditionalAction = () => {
        const actions = formData.additional_actions || [];
        const newAction: ActionItem = {
            id: Date.now().toString(),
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
            swing_mode: ''
        };
        handleSelectChange([...actions, newAction], 'additional_actions');
    };

    const updateAdditionalAction = (id: string, field: keyof ActionItem, value: any) => {
        const actions = (formData.additional_actions || []).map(a => {
            if (a.id === id) return { ...a, [field]: value };
            return a;
        });
        handleSelectChange(actions, 'additional_actions');
    };

    const toggleActionEntity = (actionId: string, entityId: string, checked: boolean) => {
        const actions = (formData.additional_actions || []).map(a => {
            if (a.id === actionId) {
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

    const removeAdditionalAction = (id: string) => {
        const actions = (formData.additional_actions || []).filter(a => a.id !== id);
        handleSelectChange(actions, 'additional_actions');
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

                    {/* Service-specific parameters appear inline immediately when applicable */}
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

                    {/* --- STEP 4: PROGRESSIVE DISCLOSURE PILL BAR FOR OPTIONAL ENHANCEMENTS --- */}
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
                                                label="📱 Phone Push Notification"
                                                isChecked={!!formData.notification_config?.enabled}
                                                onChange={(_e, checked) => handleSelectChange({ ...(formData.notification_config || {}), enabled: checked }, 'notification_config')}
                                            />
                                        </FlexItem>
                                    </Flex>
                                </FormGroup>
                            </GridItem>
                        </>
                    )}

                    {/* --- 4a. SAFETY GUARDS PANEL --- */}
                    {formData.enable_entity_guards && uniqueSelectedEntities.length > 0 && (
                        <GridItem span={12}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--warning-color--100)', backgroundColor: '#1E1E1E' }}>
                                <CardHeader>
                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                        <FlexItem><ShieldAltIcon style={{ color: 'var(--pf-v5-global--warning-color--100)' }} /></FlexItem>
                                        <FlexItem><b>Per-Entity Safety Guards / Window Interlocks</b></FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    {(formData.entity_guards || []).map((guard) => (
                                        <Grid hasGutter md={6} key={guard.id} className="pf-v5-u-mb-sm">
                                            <GridItem span={12} lg={4}>
                                                <FormGroup label="Target Device / Cover" fieldId={`guard-target-${guard.id}`}>
                                                    <FormSelect
                                                        id={`guard-target-${guard.id}`}
                                                        value={guard.target_entity}
                                                        onChange={(_e, val) => updateEntityGuard(guard.id, 'target_entity', val)}
                                                    >
                                                        {uniqueSelectedEntities.map(entId => {
                                                            const friendly = allEntities.find(e => e.entity_id === entId)?.attributes?.friendly_name || entId;
                                                            return <FormSelectOption key={entId} value={entId} label={friendly} />;
                                                        })}
                                                    </FormSelect>
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={4}>
                                                <FormGroup label="Safety / Window Sensor" fieldId={`guard-sensor-${guard.id}`}>
                                                    <SearchableEntitySelect
                                                        value={guard.guard_sensor}
                                                        onChange={(val: string) => updateEntityGuard(guard.id, 'guard_sensor', val)}
                                                        entities={allEntities}
                                                        placeholder="Select window/door sensor..."
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={2}>
                                                <FormGroup label="Allowed State" fieldId={`guard-state-${guard.id}`}>
                                                    <TextInput
                                                        id={`guard-state-${guard.id}`}
                                                        value={guard.allowed_state}
                                                        onChange={(_e, val) => updateEntityGuard(guard.id, 'allowed_state', val)}
                                                        placeholder="off"
                                                    />
                                                </FormGroup>
                                            </GridItem>
                                            <GridItem span={12} lg={2}>
                                                <FormGroup label="Apply On" fieldId={`guard-scope-${guard.id}`}>
                                                    <Flex spaceItems={{ default: 'spaceItemsXs' }}>
                                                        <FlexItem grow={{ default: 'grow' }}>
                                                            <FormSelect
                                                                id={`guard-scope-${guard.id}`}
                                                                value={guard.scope || 'end'}
                                                                onChange={(_e, val) => updateEntityGuard(guard.id, 'scope', val)}
                                                            >
                                                                <FormSelectOption value="end" label="End" />
                                                                <FormSelectOption value="start" label="Start" />
                                                                <FormSelectOption value="both" label="Both" />
                                                            </FormSelect>
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Button variant="plain" aria-label="Remove guard" onClick={() => removeEntityGuard(guard.id)}><TimesIcon /></Button>
                                                        </FlexItem>
                                                    </Flex>
                                                </FormGroup>
                                            </GridItem>
                                        </Grid>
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
                                <CardHeader>
                                    <b>Chained Action Sequence</b>
                                </CardHeader>
                                <CardBody>
                                    {(formData.additional_actions || []).map((act, idx) => {
                                        const actServices = haServicesCatalog?.domains && haServicesCatalog.domains[act.domain]
                                            ? haServicesCatalog.domains[act.domain]
                                            : DOMAIN_SERVICES[act.domain]?.services || [];

                                        return (
                                            <div key={act.id} style={{ paddingBottom: '12px', marginBottom: '12px', borderBottom: '1px solid var(--pf-v5-global--BorderColor--100)' }}>
                                                <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-xs">
                                                    <FlexItem><b>Step {idx + 2}</b></FlexItem>
                                                    <FlexItem><Button variant="plain" aria-label="Remove action" onClick={() => removeAdditionalAction(act.id)}><TimesIcon /></Button></FlexItem>
                                                </Flex>
                                                <Grid hasGutter md={6}>
                                                    <GridItem span={12} lg={3}>
                                                        <FormGroup label="Delay (Sec)" fieldId={`act-delay-${act.id}`}>
                                                            <NumberInput id={`act-delay-${act.id}`} value={formatNumberInputValue(act.delay ?? 2)} min={0} max={3600} onMinus={() => updateAdditionalAction(act.id, 'delay', Math.max(0, Number(act.delay || 0) - 1))} onPlus={() => updateAdditionalAction(act.id, 'delay', Number(act.delay || 0) + 1)} onChange={(e) => updateAdditionalAction(act.id, 'delay', Number(e.currentTarget.value))} widthChars={4} />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={3}>
                                                        <FormGroup label="Domain" fieldId={`act-domain-${act.id}`}>
                                                            <FormSelect id={`act-domain-${act.id}`} value={act.domain} onChange={(_e, val) => updateAdditionalAction(act.id, 'domain', val)}>
                                                                {Object.entries(DOMAIN_SERVICES).map(([k, info]) => <FormSelectOption key={k} value={k} label={info.label} />)}
                                                            </FormSelect>
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={6}>
                                                        <FormGroup label="Service" fieldId={`act-svc-${act.id}`}>
                                                            <FormSelect id={`act-svc-${act.id}`} value={act.service} onChange={(_e, val) => updateAdditionalAction(act.id, 'service', val)}>
                                                                <FormSelectOption value="" label="Select a service..." />
                                                                {actServices.map((s: any) => <FormSelectOption key={s.value} value={s.value} label={s.label} />)}
                                                            </FormSelect>
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={6}>
                                                        <FormGroup label="Wait Template (Optional condition before running step)" fieldId={`act-wait-${act.id}`}>
                                                            <TextInput id={`act-wait-${act.id}`} value={act.wait_template || ''} onChange={(_e, val) => updateAdditionalAction(act.id, 'wait_template', val)} placeholder="e.g. {{ states('sensor.powercord_power') | float(0) < 1.5 }}" />
                                                        </FormGroup>
                                                    </GridItem>
                                                    <GridItem span={12} lg={6}>
                                                        <FormGroup label="Target Entities" fieldId={`act-entities-${act.id}`}>
                                                            <Flex spaceItems={{ default: 'spaceItemsMd' }} flexWrap={{ default: 'wrap' }}>
                                                                {uniqueSelectedEntities.map(entId => {
                                                                    const isChecked = (act.entities || []).includes(entId);
                                                                    const friendly = (allEntities || []).find(e => e.entity_id === entId)?.attributes?.friendly_name || entId;
                                                                    return (
                                                                        <FlexItem key={entId}>
                                                                            <Checkbox id={`act-${act.id}-ent-${entId}`} label={friendly} isChecked={isChecked} onChange={(_e, checked) => toggleActionEntity(act.id, entId, checked)} />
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

                                        {formData.ai_config.provider_type === 'llmvision' && (
                                            <>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="LLM Vision Provider ID" fieldId="ai-llm-provider">
                                                        <TextInput id="ai-llm-provider" value={formData.ai_config.provider || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, provider: val }, 'ai_config')} placeholder="01K213738..." />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="Model Name" fieldId="ai-llm-model">
                                                        <TextInput id="ai-llm-model" value={formData.ai_config.model || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, model: val }, 'ai_config')} placeholder="gemini-2.0-flash" />
                                                    </FormGroup>
                                                </GridItem>
                                                <GridItem span={12} lg={4}>
                                                    <FormGroup label="Max Tokens" fieldId="ai-llm-tokens">
                                                        <NumberInput
                                                            id="ai-llm-tokens"
                                                            value={formatNumberInputValue(formData.ai_config.max_tokens ?? 150)}
                                                            min={20}
                                                            max={2000}
                                                            onMinus={() => handleSelectChange({ ...formData.ai_config, max_tokens: Math.max(20, Number(formData.ai_config.max_tokens || 150) - 25) }, 'ai_config')}
                                                            onChange={(e) => handleSelectChange({ ...formData.ai_config, max_tokens: Number(e.currentTarget.value) || 150 }, 'ai_config')}
                                                            onPlus={() => handleSelectChange({ ...formData.ai_config, max_tokens: Number(formData.ai_config.max_tokens || 150) + 25 }, 'ai_config')}
                                                            widthChars={5}
                                                        />
                                                    </FormGroup>
                                                </GridItem>
                                            </>
                                        )}

                                        <GridItem span={12}>
                                            <FormGroup label="AI Prompt / Instructions" fieldId="ai-prompt">
                                                <TextArea id="ai-prompt" value={formData.ai_config.prompt || ''} onChange={(_e, val) => handleSelectChange({ ...formData.ai_config, prompt: val }, 'ai_config')} rows={2} />
                                            </FormGroup>
                                        </GridItem>
                                    </Grid>
                                </CardBody>
                            </Card>
                        </GridItem>
                    )}

                    {/* --- 4d. PUSH NOTIFICATION PANEL --- */}
                    {formData.notification_config?.enabled && (
                        <GridItem span={12}>
                            <Card isFlat style={{ backgroundColor: '#1E293B', border: '1px solid #F59E0B' }}>
                                <CardHeader>
                                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                        <FlexItem><BellIcon style={{ color: '#F59E0B' }} /></FlexItem>
                                        <FlexItem><b>Phone Push Notification Configuration</b></FlexItem>
                                    </Flex>
                                </CardHeader>
                                <CardBody>
                                    <Grid hasGutter md={6}>
                                        <GridItem span={12} lg={6}>
                                            <FormGroup label="Notification Target Service" fieldId="notif-service">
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
                                            <FormGroup label="Attach Camera / Image Entity" fieldId="notif-image-entity">
                                                <SearchableEntitySelect
                                                    value={formData.notification_config.image_entity || ''}
                                                    onChange={(val) => handleSelectChange({ ...formData.notification_config, image_entity: val }, 'notification_config')}
                                                    entities={(allEntities || []).filter(e => e.entity_id.startsWith('camera.') || e.entity_id.startsWith('image.'))}
                                                    placeholder="Optional image attachment..."
                                                />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={5}>
                                            <FormGroup label="Notification Title" fieldId="notif-title">
                                                <TextInput id="notif-title" value={formData.notification_config.title || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, title: val }, 'notification_config')} />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={7}>
                                            <FormGroup label="Notification Message ({{ ai_response }}, {{ timestamp }})" fieldId="notif-msg">
                                                <TextInput id="notif-msg" value={formData.notification_config.message || ''} onChange={(_e, val) => handleSelectChange({ ...formData.notification_config, message: val }, 'notification_config')} />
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