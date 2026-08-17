// scheduler_unified/frontend/src/components/tabs/EntityTab.tsx
import React, { FormEvent, ChangeEvent, useState, useMemo } from 'react';
import {
    Form, FormGroup, TextInput, Radio, Grid, GridItem,
    Button, Spinner, Divider, NumberInput, FormSelect, FormSelectOption,
    Flex, FlexItem, FormHelperText, HelperText, HelperTextItem,
    DataList, DataListItem, DataListItemRow, DataListItemCells,
    DataListCell, DataListAction, Tooltip, Text, Card, CardBody, CardHeader,
    Checkbox
} from '@patternfly/react-core';
import { ArrowUpIcon, ArrowDownIcon, TimesIcon, PlusCircleIcon, TagIcon } from '@patternfly/react-icons';

import { ScheduleFormData, DomainServiceInfo, DOMAIN_SERVICES, ActionItem } from '../../types';

const formatNumberInputValue = (value: string | number | undefined | null): number | "" => {
    if (value === undefined || value === null || value === '') return "";
    const num = Number(value);
    return isNaN(num) ? "" : num;
};

export interface EntityTabProps {
    formData: ScheduleFormData;
    handleChange: (value: any, event: ChangeEvent<any> | FormEvent<any>) => void;
    handleSelectChange: (value: string | string[] | ActionItem[], name: string) => void;
    handleCheckboxChange?: (checked: boolean, event: FormEvent<HTMLInputElement>) => void;
    isLoadingEntities: boolean;
    onNext?: () => void;
    errors: Record<string, string>;
    isNextDisabled: boolean;
    availableCategories: string[];
}

const EntityTab: React.FC<EntityTabProps> = ({
    formData,
    handleChange,
    handleSelectChange,
    isLoadingEntities,
    onNext,
    errors,
    isNextDisabled,
    availableCategories
}) => {
    const [availableFilter, setAvailableFilter] = useState('');
    const [activeSelectedId, setActiveSelectedId] = useState<string | undefined>(undefined);
    const [isCreatingCustomTag, setIsCreatingCustomTag] = useState(false);
    const [customTagInput, setCustomTagInput] = useState('');

    const tagOptions = useMemo(() => {
        const set = new Set<string>(availableCategories || []);
        if (formData.category && formData.category.trim()) {
            set.add(formData.category.trim());
        }
        return Array.from(set).filter(Boolean).sort();
    }, [availableCategories, formData.category]);

    const allEntities = useMemo(() => {
        if (!Array.isArray(formData._entities)) return [];
        return formData._entities.map((entity: any) => ({
            id: entity.entity_id,
            text: entity.attributes?.friendly_name || entity.entity_id
        }));
    }, [formData._entities]);

    const availableItems = allEntities.filter(e =>
        !formData.entities.includes(e.id) &&
        e.text.toLowerCase().includes(availableFilter.toLowerCase())
    );

    const selectedItems = useMemo(() => formData.entities
        .map(id => allEntities.find(e => e.id === id))
        .filter(Boolean) as { id: string; text: string }[], [formData.entities, allEntities]);

    const moveEntity = (id: string, dir: 'up' | 'down') => {
        const arr = [...formData.entities];
        const index = arr.indexOf(id);
        if (index === -1) return;
        const newIndex = dir === 'up' ? index - 1 : index + 1;
        if (newIndex >= 0 && newIndex < arr.length) {
            const [removed] = arr.splice(index, 1);
            arr.splice(newIndex, 0, removed);
            handleSelectChange(arr, 'entities');
        }
    };
    
    const removeEntity = (idToRemove: string) => {
        const newEntities = formData.entities.filter(id => id !== idToRemove);
        handleSelectChange(newEntities, 'entities');
    };

    const addAdditionalAction = () => {
        const actions = formData.additional_actions || [];
        const newAction: ActionItem = {
            id: Date.now().toString(),
            domain: formData.domain || 'light',
            service: '',
            entities: formData.entities.length > 0 ? [...formData.entities] : [],
            delay: 2,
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
                return { ...a, entities: Array.from(currentEnts) };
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

    const currentServices = DOMAIN_SERVICES[formData.domain]?.services || [];
    const showPosition = formData.service === 'cover.set_cover_position';
    const showTemperature = formData.service === 'climate.set_temperature';
    const showSwingMode = formData.service === 'climate.set_swing_mode';

    const handleNumberInputChange = (event: FormEvent<HTMLInputElement>) => { handleChange(event.currentTarget.value, event); };
    const handleNumberInputStep = (newValue: number, name: keyof ScheduleFormData) => { const evt = { currentTarget: { name } } as FormEvent<HTMLInputElement>; handleChange(newValue, evt); };

    return (
        <div className="pf-v5-u-p-lg">
            <Form>
                <Grid hasGutter md={6}>
                    <GridItem span={12} lg={7}>
                        <FormGroup label="Schedule Name" isRequired fieldId="schedule-name">
                            <TextInput
                                isRequired
                                type="text"
                                id="schedule-name"
                                name="name"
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
                            <FormHelperText>
                                <HelperText>
                                    <HelperTextItem>
                                        {formData.category ? `Active Tag: '${formData.category}'. Click ✕ to remove.` : 'Optional custom tag for grouping and HA automations.'}
                                    </HelperTextItem>
                                </HelperText>
                            </FormHelperText>
                        </FormGroup>
                    </GridItem>

                    <GridItem span={12}><Divider className="pf-v5-u-my-md" /></GridItem>

                    <GridItem span={12}>
                        <Text component="h3"><b>Action 1 (Primary Action)</b></Text>
                    </GridItem>

                    <GridItem span={12}>
                        <FormGroup fieldId="domain-selection" label="Select Domain" isRequired isStack>
                            <Flex flexWrap={{ default: 'wrap' }}>
                                {Object.entries(DOMAIN_SERVICES).map(([key, info]: [string, DomainServiceInfo]) => (
                                    <FlexItem key={key}><Radio id={`domain-${key}`} name="domain" label={info.label} value={key} isChecked={formData.domain === key} onChange={(event, checked) => checked && handleChange(key, event)} /></FlexItem>
                                ))}
                            </Flex>
                        </FormGroup>
                    </GridItem>

                    <GridItem span={12}>
                        <FormGroup label="Select and Order Entities" isRequired fieldId="entities-selection">
                            {isLoadingEntities ? ( <Spinner /> ) : (
                                <Grid hasGutter>
                                    <GridItem span={6}>
                                        <Text component="h4" className="pf-v5-u-mb-sm">Available Entities</Text>
                                        <TextInput placeholder="Search..." value={availableFilter} onChange={(_event, value) => setAvailableFilter(value)} aria-label="Filter available entities" className="pf-v5-u-mb-sm"/>
                                        <div style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', height: '200px', overflowY: 'auto' }}>
                                            {availableItems.map(e => (<div key={e.id} style={{ padding: '4px 8px', cursor: 'pointer' }} onClick={() => handleSelectChange([...formData.entities, e.id], 'entities')}>{e.text}</div>))}
                                        </div>
                                    </GridItem>
                                    <GridItem span={6}>
                                        <Text component="h4" className="pf-v5-u-mb-sm">Selected Entities</Text>
                                         <DataList aria-label="Selected entities" style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)', height: '232px', overflowY: 'auto' }} selectedDataListItemId={activeSelectedId} onSelectDataListItem={(_event, id) => setActiveSelectedId(id)}>
                                            {selectedItems.map((item, index) => (
                                                <DataListItem key={item.id} id={item.id}>
                                                    <DataListItemRow>
                                                        <DataListItemCells dataListCells={[<DataListCell key="primary content">{item.text}</DataListCell>]}/>
                                                        <DataListAction aria-labelledby={`item-${item.id}-actions`} id={`item-${item.id}-actions`} aria-label="Actions">
                                                             <Tooltip content="Move Up"><Button variant="plain" aria-label="Move Up" onClick={() => moveEntity(item.id, 'up')} isDisabled={index === 0}><ArrowUpIcon /></Button></Tooltip>
                                                             <Tooltip content="Move Down"><Button variant="plain" aria-label="Move Down" onClick={() => moveEntity(item.id, 'down')} isDisabled={index === selectedItems.length - 1}><ArrowDownIcon /></Button></Tooltip>
                                                             <Tooltip content="Remove"><Button variant="plain" aria-label="Remove" onClick={() => removeEntity(item.id)}><TimesIcon /></Button></Tooltip>
                                                        </DataListAction>
                                                    </DataListItemRow>
                                                </DataListItem>
                                            ))}
                                        </DataList>
                                    </GridItem>
                                </Grid>
                            )}
                            <FormHelperText>
                                <HelperText>
                                    {errors.entities ? <HelperTextItem variant="error">{errors.entities}</HelperTextItem> : <HelperTextItem>Select entities from the left. Order them on the right.</HelperTextItem>}
                                </HelperText>
                            </FormHelperText>
                        </FormGroup>
                    </GridItem>

                    <GridItem span={12}>
                        <FormGroup label="Select Service" isRequired fieldId="service-select">
                            <FormSelect id="service-select" name="service" value={formData.service} isDisabled={!formData.domain} onChange={(event, value) => handleSelectChange(value, event.currentTarget.name)} validated={errors.service ? 'error' : 'default'}>
                                <FormSelectOption value="" label="Select a service..." />
                                {currentServices.map(s => <FormSelectOption key={s.value} value={s.value} label={s.label} />)}
                            </FormSelect>
                            {errors.service && <FormHelperText><HelperText><HelperTextItem variant="error">{errors.service}</HelperTextItem></HelperText></FormHelperText>}
                        </FormGroup>
                    </GridItem>

                    {showPosition && ( <GridItem span={12}><NumberInput value={formatNumberInputValue(formData.position)} min={0} max={100} onMinus={() => handleNumberInputStep((Number(formData.position) || 0) - 1, 'position')} onPlus={() => handleNumberInputStep((Number(formData.position) || 0) + 1, 'position')} onChange={handleNumberInputChange} inputName="position"/></GridItem>)}
                    {showTemperature && ( <GridItem span={12}><NumberInput value={formatNumberInputValue(formData.temperature)} step={0.5} onMinus={() => handleNumberInputStep((Number(formData.temperature) || 0) - 0.5, 'temperature')} onPlus={() => handleNumberInputStep((Number(formData.temperature) || 0) + 0.5, 'temperature')} onChange={handleNumberInputChange} inputName="temperature"/></GridItem>)}
                    
                    {showSwingMode && (
                        <GridItem span={12}>
                            <FormGroup label="Swing Mode Setting" fieldId="swing-mode-input" isRequired>
                                <TextInput id="swing-mode-input" name="swing_mode" value={formData.swing_mode || ''} onChange={(_event, value) => handleChange(value, _event as ChangeEvent<HTMLInputElement>)} placeholder="e.g. 3, auto, off" />
                            </FormGroup>
                        </GridItem>
                    )}

                    <GridItem span={12}><Divider className="pf-v5-u-my-md" /></GridItem>
                    
                    <GridItem span={12}>
                        <Text component="h3"><b>Action Sequence (Optional Additional Actions)</b></Text>
                        <Text component="small" className="pf-v5-u-mb-md" style={{ display: 'block', color: 'var(--pf-v5-global--Color--200)' }}>
                            Chain multiple actions together to execute in sequence when this schedule triggers.
                        </Text>
                    </GridItem>

                    {(formData.additional_actions || []).map((act, idx) => (
                        <GridItem span={12} key={act.id}>
                            <Card isFlat style={{ border: '1px solid var(--pf-v5-global--BorderColor--100)' }}>
                                <CardHeader actions={{ actions: [<Button key="remove" variant="plain" aria-label="Remove action" onClick={() => removeAdditionalAction(act.id)}><TimesIcon /></Button>] }}>
                                    <b>Action {idx + 2} in Sequence</b>
                                </CardHeader>
                                <CardBody>
                                    <Grid hasGutter md={6}>
                                        <GridItem span={12}>
                                            <FormGroup label="Delay Before Executing (Seconds)" fieldId={`act-delay-${act.id}`}>
                                                <NumberInput id={`act-delay-${act.id}`} value={formatNumberInputValue(act.delay ?? 2)} min={0} max={3600} onMinus={() => updateAdditionalAction(act.id, 'delay', Math.max(0, Number(act.delay || 0) - 1))} onPlus={() => updateAdditionalAction(act.id, 'delay', Number(act.delay || 0) + 1)} onChange={(e) => updateAdditionalAction(act.id, 'delay', Number(e.currentTarget.value))} widthChars={4} />
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={4}>
                                            <FormGroup label="Domain" isRequired fieldId={`act-domain-${act.id}`}>
                                                <FormSelect id={`act-domain-${act.id}`} value={act.domain} onChange={(_e, val) => updateAdditionalAction(act.id, 'domain', val)}>
                                                    {Object.entries(DOMAIN_SERVICES).map(([k, info]) => <FormSelectOption key={k} value={k} label={info.label} />)}
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>
                                        <GridItem span={12} lg={8}>
                                            <FormGroup label="Service" isRequired fieldId={`act-svc-${act.id}`}>
                                                <FormSelect id={`act-svc-${act.id}`} value={act.service} onChange={(_e, val) => updateAdditionalAction(act.id, 'service', val)}>
                                                    <FormSelectOption value="" label="Select a service..." />
                                                    {(DOMAIN_SERVICES[act.domain]?.services || []).map(s => <FormSelectOption key={s.value} value={s.value} label={s.label} />)}
                                                </FormSelect>
                                            </FormGroup>
                                        </GridItem>

                                        {/* Target Entities for this Sequence Step */}
                                        <GridItem span={12}>
                                            <FormGroup label="Target Entities for Action Step" fieldId={`act-entities-${act.id}`}>
                                                <Flex spaceItems={{ default: 'spaceItemsMd' }} flexWrap={{ default: 'wrap' }}>
                                                    {formData.entities.map(entId => {
                                                        const isChecked = (act.entities || []).includes(entId);
                                                        const friendly = allEntities.find(e => e.id === entId)?.text || entId;
                                                        return (
                                                            <FlexItem key={entId}>
                                                                <Checkbox 
                                                                    id={`act-${act.id}-ent-${entId}`}
                                                                    label={friendly}
                                                                    isChecked={isChecked}
                                                                    onChange={(_e, checked) => toggleActionEntity(act.id, entId, checked)}
                                                                />
                                                            </FlexItem>
                                                        );
                                                    })}
                                                </Flex>
                                                <FormHelperText>
                                                    <HelperText>
                                                        <HelperTextItem>Select which entities this action applies to (defaults to all selected entities).</HelperTextItem>
                                                    </HelperText>
                                                </FormHelperText>
                                            </FormGroup>
                                        </GridItem>
                                    </Grid>
                                </CardBody>
                            </Card>
                        </GridItem>
                    ))}

                    <GridItem span={12}>
                        <Button variant="link" icon={<PlusCircleIcon />} isInline onClick={addAdditionalAction}>Add Action to Sequence</Button>
                    </GridItem>

                    <GridItem span={12} className="pf-v5-u-mt-xl">
                        <Flex justifyContent={{ default: 'justifyContentFlexEnd' }}>
                            {onNext && <Button onClick={onNext} isDisabled={isNextDisabled}>Next: Trigger</Button>}
                        </Flex>
                    </GridItem>
                </Grid>
            </Form>
        </div>
    );
};

export default EntityTab;