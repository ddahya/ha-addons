// frontend/src/components/EntityExplorerModal.tsx
import React, { useState, useMemo } from 'react';
import {
    Modal, ModalVariant, Button, TextInput, Flex, FlexItem,
    FormSelect, FormSelectOption, Label, Badge, Tooltip,
    Pagination, Dropdown, MenuToggle, DropdownList, DropdownItem
} from '@patternfly/react-core';
import {
    SearchIcon, CopyIcon, CheckIcon, DownloadIcon,
    RedoIcon, CodeIcon, AngleDownIcon, AngleUpIcon,
    ExpandIcon, CompressIcon
} from '@patternfly/react-icons';
import { Entity } from '../types';

interface EntityExplorerModalProps {
    isOpen: boolean;
    onClose: () => void;
    allEntities: Entity[];
    onRefresh: () => void;
}

type SortField = 'friendly_name' | 'entity_id' | 'domain' | 'state' | 'last_updated';
type SortDirection = 'asc' | 'desc';

const EntityExplorerModal: React.FC<EntityExplorerModalProps> = ({
    isOpen,
    onClose,
    allEntities,
    onRefresh
}) => {
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedDomain, setSelectedDomain] = useState<string>('all');
    const [sortField, setSortField] = useState<SortField>('domain');
    const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
    const [page, setPage] = useState(1);
    const [perPage, setPerPage] = useState(25);
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [expandedAttributesId, setExpandedAttributesId] = useState<string | null>(null);
    const [isExportDropdownOpen, setIsExportDropdownOpen] = useState(false);
    const [isMaximized, setIsMaximized] = useState(false);

    const domainCounts = useMemo(() => {
        const counts: Record<string, number> = {};
        (allEntities || []).forEach(e => {
            const domain = e.entity_id.split('.')[0] || 'other';
            counts[domain] = (counts[domain] || 0) + 1;
        });
        return counts;
    }, [allEntities]);

    const sortedDomains = useMemo(() => {
        return Object.keys(domainCounts).sort();
    }, [domainCounts]);

    const filteredAndSortedEntities = useMemo(() => {
        let list = [...(allEntities || [])];

        if (selectedDomain !== 'all') {
            list = list.filter(e => e.entity_id.startsWith(`${selectedDomain}.`));
        }

        if (searchTerm.trim()) {
            const term = searchTerm.toLowerCase().trim();
            list = list.filter(e => {
                const idMatch = e.entity_id.toLowerCase().includes(term);
                const nameMatch = (e.attributes?.friendly_name || '').toLowerCase().includes(term);
                const stateMatch = String(e.state || '').toLowerCase().includes(term);
                return idMatch || nameMatch || stateMatch;
            });
        }

        list.sort((a, b) => {
            let aVal = '';
            let bVal = '';

            if (sortField === 'friendly_name') {
                aVal = a.attributes?.friendly_name || a.entity_id;
                bVal = b.attributes?.friendly_name || b.entity_id;
            } else if (sortField === 'entity_id') {
                aVal = a.entity_id;
                bVal = b.entity_id;
            } else if (sortField === 'domain') {
                aVal = a.entity_id.split('.')[0];
                bVal = b.entity_id.split('.')[0];
            } else if (sortField === 'state') {
                aVal = String(a.state || '');
                bVal = String(b.state || '');
            } else if (sortField === 'last_updated') {
                aVal = a.last_updated || '';
                bVal = b.last_updated || '';
            }

            const cmp = aVal.localeCompare(bVal, undefined, { numeric: true, sensitivity: 'base' });
            return sortDirection === 'asc' ? cmp : -cmp;
        });

        return list;
    }, [allEntities, selectedDomain, searchTerm, sortField, sortDirection]);

    const paginatedEntities = useMemo(() => {
        const start = (page - 1) * perPage;
        return filteredAndSortedEntities.slice(start, start + perPage);
    }, [filteredAndSortedEntities, page, perPage]);

    const handleSort = (field: SortField) => {
        if (sortField === field) {
            setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
        } else {
            setSortField(field);
            setSortDirection('asc');
        }
    };

    const handleCopy = (entityId: string) => {
        navigator.clipboard.writeText(entityId);
        setCopiedId(entityId);
        setTimeout(() => setCopiedId(null), 2000);
    };

    const exportToCSV = (exportAll = false) => {
        const dataToExport = exportAll ? allEntities : filteredAndSortedEntities;
        if (!dataToExport || dataToExport.length === 0) return;

        const headers = ['Entity ID', 'Friendly Name', 'Domain', 'State', 'Last Changed', 'Last Updated', 'Attributes'];
        const rows = dataToExport.map(e => [
            `"${e.entity_id}"`,
            `"${(e.attributes?.friendly_name || '').replace(/"/g, '""')}"`,
            `"${e.entity_id.split('.')[0]}"`,
            `"${String(e.state || '').replace(/"/g, '""')}"`,
            `"${e.last_changed || ''}"`,
            `"${e.last_updated || ''}"`,
            `"${JSON.stringify(e.attributes || {}).replace(/"/g, '""')}"`
        ]);

        const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
        const link = document.createElement('a');
        link.setAttribute('href', encodeURI(csvContent));
        link.setAttribute('download', `ha_entities_${new Date().toISOString().slice(0, 10)}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const exportToJSON = (exportAll = false) => {
        const dataToExport = exportAll ? allEntities : filteredAndSortedEntities;
        const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(dataToExport, null, 2));
        const link = document.createElement('a');
        link.setAttribute('href', dataStr);
        link.setAttribute('download', `ha_entities_${new Date().toISOString().slice(0, 10)}.json`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const getStateColor = (state: string) => {
        const s = String(state).toLowerCase();
        if (['on', 'open', 'heat', 'heating', 'home', 'active', 'playing'].includes(s)) return 'green';
        if (['off', 'closed', 'idle', 'away', 'not_home', 'paused', 'standby'].includes(s)) return 'blue';
        if (['unavailable', 'unknown'].includes(s)) return 'red';
        return 'grey';
    };

    return (
        <Modal
            variant={ModalVariant.large}
            width={isMaximized ? '96vw' : '85vw'}
            title="Home Assistant Entity Explorer"
            isOpen={isOpen}
            onClose={onClose}
            actions={[
                <Button key="close" variant="primary" onClick={onClose}>Close</Button>
            ]}
        >
            {/* --- TOP TOOLBAR --- */}
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} flexWrap={{ default: 'wrap' }} className="pf-v5-u-mb-md">
                <Flex alignItems={{ default: 'alignItemsCenter' }} flexWrap={{ default: 'wrap' }} spaceItems={{ default: 'spaceItemsSm' }} style={{ flexGrow: 1 }}>
                    <FlexItem grow={{ default: 'grow' }} style={{ minWidth: '240px' }}>
                        <TextInput
                            id="entity-search"
                            type="search"
                            value={searchTerm}
                            onChange={(_e, val) => { setSearchTerm(val); setPage(1); }}
                            placeholder="Search entity_id, name, state..."
                            customIcon={<SearchIcon />}
                        />
                    </FlexItem>
                    
                    <FlexItem style={{ minWidth: '180px' }}>
                        <FormSelect
                            id="domain-filter-select"
                            value={selectedDomain}
                            onChange={(_e, val) => { setSelectedDomain(val); setPage(1); }}
                            aria-label="Filter by domain"
                        >
                            <FormSelectOption value="all" label={`All Domains (${allEntities.length})`} />
                            {sortedDomains.map(d => (
                                <FormSelectOption key={d} value={d} label={`${d} (${domainCounts[d]})`} />
                            ))}
                        </FormSelect>
                    </FlexItem>

                    <FlexItem>
                        <Tooltip content="Refresh live entities from Home Assistant">
                            <Button variant="secondary" icon={<RedoIcon />} onClick={onRefresh} aria-label="Refresh Entities" />
                        </Tooltip>
                    </FlexItem>
                </Flex>

                <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                    <FlexItem>
                        <Dropdown
                            isOpen={isExportDropdownOpen}
                            onSelect={() => setIsExportDropdownOpen(false)}
                            onOpenChange={(isOpen) => setIsExportDropdownOpen(isOpen)}
                            toggle={(toggleRef) => (
                                <MenuToggle ref={toggleRef} onClick={() => setIsExportDropdownOpen(!isExportDropdownOpen)} icon={<DownloadIcon />} variant="secondary">
                                    Export
                                </MenuToggle>
                            )}
                        >
                            <DropdownList>
                                <DropdownItem key="export-filtered-csv" onClick={() => exportToCSV(false)}>
                                    Export Filtered to CSV ({filteredAndSortedEntities.length})
                                </DropdownItem>
                                <DropdownItem key="export-all-csv" onClick={() => exportToCSV(true)}>
                                    Export All to CSV ({allEntities.length})
                                </DropdownItem>
                                <DropdownItem key="export-filtered-json" onClick={() => exportToJSON(false)}>
                                    Export Filtered to JSON ({filteredAndSortedEntities.length})
                                </DropdownItem>
                                <DropdownItem key="export-all-json" onClick={() => exportToJSON(true)}>
                                    Export All to JSON ({allEntities.length})
                                </DropdownItem>
                            </DropdownList>
                        </Dropdown>
                    </FlexItem>

                    <FlexItem>
                        <Tooltip content={isMaximized ? "Restore size" : "Maximize window"}>
                            <Button 
                                variant="plain" 
                                onClick={() => setIsMaximized(!isMaximized)} 
                                aria-label={isMaximized ? "Restore size" : "Maximize window"}
                            >
                                {isMaximized ? <CompressIcon /> : <ExpandIcon />}
                            </Button>
                        </Tooltip>
                    </FlexItem>
                </Flex>
            </Flex>

            {/* --- RESULTS SUMMARY & PAGINATION --- */}
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-sm">
                <FlexItem>
                    <span style={{ fontSize: '13px', color: 'var(--pf-v5-global--Color--200)' }}>
                        Showing <b>{filteredAndSortedEntities.length}</b> entities {selectedDomain !== 'all' && `in '${selectedDomain}'`} {searchTerm && `matching "${searchTerm}"`}
                    </span>
                </FlexItem>
                <FlexItem>
                    <Pagination
                        itemCount={filteredAndSortedEntities.length}
                        perPage={perPage}
                        page={page}
                        onSetPage={(_e, newPage) => setPage(newPage)}
                        onPerPageSelect={(_e, newPerPage) => { setPerPage(newPerPage); setPage(1); }}
                        isCompact
                    />
                </FlexItem>
            </Flex>

            {/* --- RESPONSIVE ENTITY TABLE --- */}
            <div style={{ 
                height: isMaximized ? 'calc(85vh - 220px)' : '55vh', 
                overflowY: 'auto', 
                border: '1px solid var(--pf-v5-global--BorderColor--100)', 
                borderRadius: '6px' 
            }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
                    <thead style={{ backgroundColor: 'var(--pf-v5-global--BackgroundColor--200)', position: 'sticky', top: 0, zIndex: 10, borderBottom: '2px solid var(--pf-v5-global--BorderColor--100)' }}>
                        <tr>
                            <th style={{ padding: '10px 12px', cursor: 'pointer' }} onClick={() => handleSort('friendly_name')}>
                                Friendly Name {sortField === 'friendly_name' && (sortDirection === 'asc' ? <AngleUpIcon /> : <AngleDownIcon />)}
                            </th>
                            <th style={{ padding: '10px 12px', cursor: 'pointer' }} onClick={() => handleSort('entity_id')}>
                                Entity ID {sortField === 'entity_id' && (sortDirection === 'asc' ? <AngleUpIcon /> : <AngleDownIcon />)}
                            </th>
                            <th style={{ padding: '10px 12px', cursor: 'pointer' }} onClick={() => handleSort('domain')}>
                                Domain {sortField === 'domain' && (sortDirection === 'asc' ? <AngleUpIcon /> : <AngleDownIcon />)}
                            </th>
                            <th style={{ padding: '10px 12px', cursor: 'pointer' }} onClick={() => handleSort('state')}>
                                State {sortField === 'state' && (sortDirection === 'asc' ? <AngleUpIcon /> : <AngleDownIcon />)}
                            </th>
                            <th style={{ padding: '10px 12px' }}>Attributes</th>
                        </tr>
                    </thead>
                    <tbody>
                        {paginatedEntities.length === 0 ? (
                            <tr>
                                <td colSpan={5} style={{ padding: '2rem', textAlign: 'center', color: 'var(--pf-v5-global--Color--200)' }}>
                                    No matching Home Assistant entities found.
                                </td>
                            </tr>
                        ) : (
                            paginatedEntities.map(entity => {
                                const domain = entity.entity_id.split('.')[0];
                                const isExpanded = expandedAttributesId === entity.entity_id;
                                const isCopied = copiedId === entity.entity_id;

                                return (
                                    <React.Fragment key={entity.entity_id}>
                                        <tr style={{ borderBottom: '1px solid var(--pf-v5-global--BorderColor--100)', backgroundColor: isExpanded ? 'var(--pf-v5-global--BackgroundColor--200)' : 'transparent' }}>
                                            <td style={{ padding: '8px 12px', fontWeight: 'bold' }}>
                                                {entity.attributes?.friendly_name || <span style={{ color: 'var(--pf-v5-global--Color--200)', fontStyle: 'italic' }}>None</span>}
                                            </td>
                                            <td style={{ padding: '8px 12px', fontFamily: 'monospace' }}>
                                                <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsXs' }}>
                                                    <FlexItem>{entity.entity_id}</FlexItem>
                                                    <FlexItem>
                                                        <Tooltip content={isCopied ? 'Copied!' : 'Copy Entity ID'}>
                                                            <Button
                                                                variant="plain"
                                                                size="sm"
                                                                onClick={() => handleCopy(entity.entity_id)}
                                                                style={{ padding: '2px 4px' }}
                                                            >
                                                                {isCopied ? <CheckIcon style={{ color: 'var(--pf-v5-global--success-color--100)' }} /> : <CopyIcon />}
                                                            </Button>
                                                        </Tooltip>
                                                    </FlexItem>
                                                </Flex>
                                            </td>
                                            <td style={{ padding: '8px 12px' }}>
                                                <Badge isRead>{domain}</Badge>
                                            </td>
                                            <td style={{ padding: '8px 12px' }}>
                                                <Label color={getStateColor(entity.state)} isCompact>
                                                    {String(entity.state)}
                                                </Label>
                                            </td>
                                            <td style={{ padding: '8px 12px' }}>
                                                <Button
                                                    variant={isExpanded ? 'secondary' : 'link'}
                                                    size="sm"
                                                    icon={<CodeIcon />}
                                                    onClick={() => setExpandedAttributesId(isExpanded ? null : entity.entity_id)}
                                                    style={{ padding: '2px 6px' }}
                                                >
                                                    {isExpanded ? 'Hide' : 'View'} ({Object.keys(entity.attributes || {}).length})
                                                </Button>
                                            </td>
                                        </tr>
                                        {isExpanded && (
                                            <tr style={{ backgroundColor: '#151515' }}>
                                                <td colSpan={5} style={{ padding: '12px 16px' }}>
                                                    <div style={{ color: '#60A5FA', fontSize: '11px', marginBottom: '6px', fontWeight: 'bold' }}>
                                                        Attributes for <code>{entity.entity_id}</code>:
                                                    </div>
                                                    <pre style={{
                                                        backgroundColor: '#0F172A',
                                                        color: '#38BDF8',
                                                        padding: '10px',
                                                        borderRadius: '4px',
                                                        fontSize: '11px',
                                                        fontFamily: 'monospace',
                                                        maxHeight: '220px',
                                                        overflowY: 'auto',
                                                        margin: 0,
                                                        whiteSpace: 'pre-wrap',
                                                        wordBreak: 'break-all'
                                                    }}>
                                                        {JSON.stringify(entity.attributes, null, 2)}
                                                    </pre>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>
        </Modal>
    );
};

export default EntityExplorerModal;