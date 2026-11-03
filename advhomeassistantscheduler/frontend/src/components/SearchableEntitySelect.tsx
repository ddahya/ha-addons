// src/components/SearchableEntitySelect.tsx
import React, { useState, useMemo } from 'react';
import { Dropdown, DropdownList, DropdownItem, MenuToggle, TextInput, Divider } from '@patternfly/react-core';
import { TimesCircleIcon } from '@patternfly/react-icons';
import { Entity } from '../types';

interface SearchableEntitySelectProps {
    value: string;
    onChange: (val: string) => void;
    entities: Entity[];
    placeholder?: string;
    allowClear?: boolean;
}

const SearchableEntitySelect: React.FC<SearchableEntitySelectProps> = ({ 
    value, 
    onChange, 
    entities, 
    placeholder = "Select entity...",
    allowClear = true
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState('');

    const selectedEntity = entities.find(e => e.entity_id === value);
    const displayValue = selectedEntity 
        ? `${selectedEntity.attributes?.friendly_name || selectedEntity.entity_id} (${selectedEntity.entity_id})` 
        : (value || placeholder);

    const isPlaceholder = !value;

    const filtered = useMemo(() => {
        let results = entities;
        if (search.trim()) {
            const searchLower = search.toLowerCase().trim();
            results = entities.filter(e => 
                (e.attributes?.friendly_name?.toLowerCase() || '').includes(searchLower) ||
                e.entity_id.toLowerCase().includes(searchLower)
            );
        }
        return results.slice().sort((a, b) => (a.attributes?.friendly_name || a.entity_id).localeCompare(b.attributes?.friendly_name || b.entity_id));
    }, [entities, search]);

    const handleClear = (e: React.MouseEvent) => {
        e.stopPropagation();
        onChange('');
        setIsOpen(false);
        setSearch('');
    };

    return (
        <Dropdown
            isOpen={isOpen}
            onSelect={() => {}}
            onOpenChange={(nextOpen) => { setIsOpen(nextOpen); if (!nextOpen) setSearch(''); }}
            toggle={(toggleRef) => (
                <MenuToggle 
                    ref={toggleRef} 
                    onClick={() => setIsOpen(!isOpen)} 
                    isExpanded={isOpen} 
                    isFullWidth
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                        <span style={{ 
                            overflow: 'hidden', 
                            textOverflow: 'ellipsis', 
                            whiteSpace: 'nowrap', 
                            textAlign: 'left',
                            color: isPlaceholder ? 'var(--pf-v5-global--Color--200)' : 'inherit'
                        }}>
                            {displayValue}
                        </span>
                        {allowClear && value && (
                            <span 
                                role="button"
                                aria-label="Clear selection"
                                onClick={handleClear}
                                style={{ 
                                    cursor: 'pointer', 
                                    paddingLeft: '8px', 
                                    color: 'var(--pf-v5-global--Color--200)',
                                    display: 'flex',
                                    alignItems: 'center'
                                }}
                            >
                                <TimesCircleIcon />
                            </span>
                        )}
                    </div>
                </MenuToggle>
            )}
            shouldFocusToggleOnSelect
        >
            <div style={{ padding: '8px', borderBottom: '1px solid var(--pf-v5-global--BorderColor--100)' }}>
                <TextInput
                    autoFocus
                    type="search"
                    value={search}
                    onChange={(_e, v) => setSearch(v)}
                    placeholder="Search name or entity_id..."
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                        // Stop PatternFly keyboard navigation from intercepting spacebar and arrow navigation
                        if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                            e.stopPropagation();
                        }
                    }}
                />
            </div>
            <DropdownList style={{ maxHeight: '250px', overflowY: 'auto' }}>
                {allowClear && value && (
                    <>
                        <DropdownItem
                            key="__clear_option__"
                            onClick={() => { onChange(''); setIsOpen(false); setSearch(''); }}
                            style={{ color: 'var(--pf-v5-global--danger-color--100)', fontWeight: 'bold' }}
                        >
                            ✕ None / Clear Selection
                        </DropdownItem>
                        <Divider />
                    </>
                )}
                {filtered.map(e => (
                    <DropdownItem
                        key={e.entity_id}
                        onClick={() => { onChange(e.entity_id); setIsOpen(false); setSearch(''); }}
                    >
                        {e.attributes?.friendly_name || e.entity_id} <span style={{ color: 'var(--pf-v5-global--Color--200)', fontSize: '0.85em', marginLeft: '8px' }}>{e.entity_id}</span>
                    </DropdownItem>
                ))}
                {filtered.length === 0 && <DropdownItem isDisabled>No results found</DropdownItem>}
            </DropdownList>
        </Dropdown>
    );
};

export default SearchableEntitySelect;