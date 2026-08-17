// scheduler_unified/frontend/src/App.tsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import {
    Button, PageSection, PageSectionVariants, Toolbar, ToolbarContent,
    ToolbarItem, Title, Alert, Bullseye, Spinner, SearchInput,
    Dropdown, MenuToggle, DropdownList, DropdownItem, ToolbarGroup,
    AlertGroup, AlertActionCloseButton, ToggleGroup, ToggleGroupItem,
    Divider, Menu, MenuContent, MenuList, MenuItem
} from '@patternfly/react-core';
import PlusCircleIcon from '@patternfly/react-icons/dist/esm/icons/plus-circle-icon';
import EllipsisVIcon from '@patternfly/react-icons/dist/esm/icons/ellipsis-v-icon';
import { Schedule, SunTimesData, Entity } from './types';
import ScheduleList from './components/ScheduleList';
import ScheduleModal from './components/ScheduleModal';
import EventViewerModal from './components/EventViewerModal';
import LogViewerModal from './components/LogViewerModal';
import ImportModal from './components/ImportModal';
import EntityExplorerModal from './components/EntityExplorerModal';
import {
    fetchSchedules as apiFetchSchedules, saveSchedule as apiSaveSchedule, deleteSchedule as apiDeleteSchedule,
    toggleSchedule as apiToggleSchedule, fetchSunTimes as apiFetchSunTimes, fetchEntities as apiFetchEntities,
    runScheduleNow as apiRunScheduleNow, saveScheduleOrder as apiSaveScheduleOrder,
    runScheduleEndNow as apiRunScheduleEndNow, toggleCategory as apiToggleCategory
} from './api';
import { useHaTheme } from './hooks/useHaTheme';

interface AppAlert { key: number; title: string; variant: 'success' | 'danger' | 'info'; }
type GroupByType = 'none' | 'entity' | 'category';

function App() {
    const [schedules, setSchedules] = useState<Schedule[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [scheduleToEdit, setScheduleToEdit] = useState<Schedule | null>(null);
    const [sunTimes, setSunTimes] = useState<SunTimesData | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [isKebabOpen, setIsKebabOpen] = useState(false);
    const [allEntities, setAllEntities] = useState<Entity[]>([]);
    const [isDuplicating, setIsDuplicating] = useState(false);
    const [alerts, setAlerts] = useState<AppAlert[]>([]);
    const [groupBy, setGroupBy] = useState<GroupByType>('none');
    
    // Modal States
    const [isEventViewerOpen, setIsEventViewerOpen] = useState(false);
    const [isLogViewerOpen, setIsLogViewerOpen] = useState(false);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isEntityExplorerOpen, setIsEntityExplorerOpen] = useState(false);

    const removeAlert = useCallback((key: number) => { setAlerts(prevAlerts => prevAlerts.filter(alert => alert.key !== key)); }, []);
    const addAlert = useCallback((title: string, variant: AppAlert['variant'], timeout = 5000) => {
        const key = Date.now();
        setAlerts(prevAlerts => [...prevAlerts, { key, title, variant }]);
        setTimeout(() => removeAlert(key), timeout);
    }, [removeAlert]);

    useHaTheme();

    const fetchSchedulesAndEntities = useCallback(async () => {
        setIsLoading(true); setError(null);
        try {
            const [fetchedSchedules, fetchedEntities] = await Promise.all([apiFetchSchedules(), apiFetchEntities()]);
            setSchedules(fetchedSchedules); setAllEntities(fetchedEntities);
        } catch (err: any) { setError(err.message || "Failed to load initial data."); }
        finally { setIsLoading(false); }
    }, []);

    const fetchSunTimesCallback = useCallback(async () => {
        try {
            const now = new Date();
            const today = `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}-${now.getDate().toString().padStart(2, '0')}`;
            const data = await apiFetchSunTimes(today); setSunTimes(data);
        } catch (err: any) { addAlert(err.message || "Failed to fetch sun times.", 'danger'); }
    }, [addAlert]);

    useEffect(() => { fetchSchedulesAndEntities(); fetchSunTimesCallback(); }, [fetchSchedulesAndEntities, fetchSunTimesCallback]);

    // Dynamically calculate unique categories across all current schedules
    const availableCategories = useMemo(() => {
        const set = new Set<string>();
        schedules.forEach(s => {
            if (s.category && s.category.trim()) {
                set.add(s.category.trim());
            }
        });
        return Array.from(set).sort();
    }, [schedules]);

    const handleAddScheduleClick = () => { setIsDuplicating(false); setScheduleToEdit(null); setIsModalOpen(true); };
    const handleEditSchedule = (schedule: Schedule) => { setIsDuplicating(false); setScheduleToEdit(schedule); setIsModalOpen(true); };
    const handleCloseModal = () => { setIsModalOpen(false); setScheduleToEdit(null); setIsDuplicating(false); };
    const handleDuplicateSchedule = (scheduleToDuplicate: Schedule) => { const dup = { ...scheduleToDuplicate, name: `${scheduleToDuplicate.name} (Copy)` }; setIsDuplicating(true); setScheduleToEdit(dup); setIsModalOpen(true); };

    const handleSaveSchedule = async (scheduleData: Omit<Schedule, 'id' | 'enabled'>, id?: string) => {
        try {
            await apiSaveSchedule(scheduleData, isDuplicating ? undefined : id);
            addAlert(`Schedule '${scheduleData.name}' saved.`, 'success');
            fetchSchedulesAndEntities(); handleCloseModal();
        } catch (err: any) { return Promise.reject(err); }
    };

    const handleDeleteSchedule = async (id: string) => {
        const s = schedules.find(s => s.id === id);
        if (window.confirm(`Are you sure you want to delete '${s?.name}'?`)) {
            try { await apiDeleteSchedule(id); addAlert(`Schedule '${s?.name}' deleted.`, 'success'); fetchSchedulesAndEntities(); }
            catch (err: any) { addAlert(err.message || "Failed to delete.", 'danger'); }
        }
    };

    const handleToggleSchedule = async (id: string, currentEnabledState: boolean) => {
        setSchedules(prev => prev.map(s => (s.id === id ? { ...s, enabled: !currentEnabledState } : s)));
        try {
            await apiToggleSchedule(id); addAlert(`Schedule ${currentEnabledState ? 'disabled' : 'enabled'}.`, 'info'); await fetchSchedulesAndEntities();
        } catch (err: any) {
            addAlert(err.message || "Toggle failed.", 'danger');
            setSchedules(prev => prev.map(s => (s.id === id ? { ...s, enabled: currentEnabledState } : s)));
        }
    };

    const handleMasterCategoryToggle = async (category: string, enable: boolean) => {
        try {
            await apiToggleCategory(category, enable);
            addAlert(`${enable ? 'Enabled' : 'Disabled'} all schedules tagged '${category}'.`, 'info');
            fetchSchedulesAndEntities();
        } catch (e: any) {
            addAlert(e.message || "Master category toggle failed", 'danger');
        }
    };

    const handleRunScheduleNow = async (id: string) => {
        const s = schedules.find(s => s.id === id);
        try { await apiRunScheduleNow(id); addAlert(`Triggered '${s?.name}'.`, 'success'); }
        catch (err: any) { addAlert(err.message || "Failed to run.", 'danger'); }
    };

    const handleRunScheduleEnd = async (id: string) => {
        const scheduleToRun = schedules.find(s => s.id === id);
        try { await apiRunScheduleEndNow(id); addAlert(`Triggered end action for '${scheduleToRun?.name}'.`, 'success'); } 
        catch (err: any) { addAlert(err.message || "Failed to run end action.", 'danger'); }
    };

    const handleReorder = (newSchedules: Schedule[]) => {
        setSchedules(newSchedules);
        const orderedIds = newSchedules.map(s => s.id);
        apiSaveScheduleOrder(orderedIds).catch((err: any) => { addAlert(err.message || "Failed to save order.", 'danger'); fetchSchedulesAndEntities(); });
    };

    const handleExport = () => {
        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(schedules, null, 2));
        const downloadAnchor = document.createElement('a');
        downloadAnchor.setAttribute("href", dataStr);
        downloadAnchor.setAttribute("download", `schedules_export_${new Date().toISOString().slice(0,10)}.json`);
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
        addAlert("Exported schedules file to downloads.", "success");
    };

    const processedSchedules = useMemo(() => {
        const filtered = schedules.filter(s => {
            const term = searchTerm.toLowerCase();
            if (!term) return true;
            return (s.name.toLowerCase().includes(term) || s.entities?.toLowerCase().includes(term) || s.category?.toLowerCase().includes(term));
        });
        if (groupBy === 'none') return filtered;
        if (groupBy === 'category') {
            return filtered.reduce((acc, schedule) => {
                const cat = schedule.category && schedule.category.trim() ? schedule.category.trim() : 'Uncategorized';
                if (!acc[cat]) { acc[cat] = []; }
                acc[cat].push(schedule);
                return acc;
            }, {} as Record<string, Schedule[]>);
        }
        if (groupBy === 'entity') {
            return filtered.reduce((acc, schedule) => {
                const primaryEntity = schedule.entities?.split(',')[0].trim() || 'No Entity';
                if (!acc[primaryEntity]) { acc[primaryEntity] = []; }
                acc[primaryEntity].push(schedule);
                return acc;
            }, {} as Record<string, Schedule[]>);
        }
        return filtered;
    }, [schedules, searchTerm, groupBy]);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
            <PageSection variant={PageSectionVariants.light} padding={{ default: 'noPadding' }}>
                <Toolbar id="app-header-toolbar">
                    <ToolbarContent>
                        <ToolbarGroup><ToolbarItem><Title headingLevel="h1">Advanced Scheduler Engine</Title></ToolbarItem></ToolbarGroup>
                        <ToolbarGroup align={{ default: 'alignRight' }}>
                            <ToolbarItem>
                                <ToggleGroup aria-label="Group by toggle">
                                    <ToggleGroupItem text="List" buttonId="group-by-none" isSelected={groupBy === 'none'} onChange={() => setGroupBy('none')} />
                                    <ToggleGroupItem text="Group Category" buttonId="group-by-category" isSelected={groupBy === 'category'} onChange={() => setGroupBy('category')} />
                                    <ToggleGroupItem text="Group Entity" buttonId="group-by-entity" isSelected={groupBy === 'entity'} onChange={() => setGroupBy('entity')} />
                                </ToggleGroup>
                            </ToolbarItem>
                            <ToolbarItem><SearchInput placeholder="Filter schedules..." value={searchTerm} onChange={(_event, value) => setSearchTerm(value)} onClear={() => setSearchTerm('')} style={{ minWidth: '220px' }} /></ToolbarItem>
                            <ToolbarItem>
                                <Dropdown isOpen={isKebabOpen} onSelect={() => setIsKebabOpen(false)} popperProps={{ position: 'right' }} toggle={toggleRef => ( <MenuToggle ref={toggleRef} onClick={() => setIsKebabOpen(!isKebabOpen)} variant="plain" aria-label="Global actions menu"><EllipsisVIcon /></MenuToggle> )} shouldFocusToggleOnSelect>
                                    <DropdownList>
                                        
                                        {/* 🏖️ VACATION MODE (DISABLE BY TAG) FLYOUT SUB-MENU */}
                                        {availableCategories.length > 0 && (
                                            <DropdownItem
                                                key="vacation-flyout"
                                                flyoutMenu={
                                                    <Menu>
                                                        <MenuContent>
                                                            <MenuList>
                                                                {availableCategories.map(cat => (
                                                                    <MenuItem key={`disable-${cat}`} onClick={() => handleMasterCategoryToggle(cat, false)}>
                                                                        Disable All '{cat}'
                                                                    </MenuItem>
                                                                ))}
                                                            </MenuList>
                                                        </MenuContent>
                                                    </Menu>
                                                }
                                            >
                                                🏖️ Vacation Mode (Disable Tag)
                                            </DropdownItem>
                                        )}

                                        {/* ✅ ENABLE TAG GROUP FLYOUT SUB-MENU */}
                                        {availableCategories.length > 0 && (
                                            <DropdownItem
                                                key="enable-flyout"
                                                flyoutMenu={
                                                    <Menu>
                                                        <MenuContent>
                                                            <MenuList>
                                                                {availableCategories.map(cat => (
                                                                    <MenuItem key={`enable-${cat}`} onClick={() => handleMasterCategoryToggle(cat, true)}>
                                                                        Enable All '{cat}'
                                                                    </MenuItem>
                                                                ))}
                                                            </MenuList>
                                                        </MenuContent>
                                                    </Menu>
                                                }
                                            >
                                                ✅ Enable Tag Group
                                            </DropdownItem>
                                        )}

                                        {availableCategories.length > 0 && <Divider />}

                                        <DropdownItem key="entity-explorer" onClick={() => setIsEntityExplorerOpen(true)}>
                                            🔍 HA Entity Explorer
                                        </DropdownItem>
                                        <DropdownItem key="import" onClick={() => setIsImportModalOpen(true)}>Import Schedules</DropdownItem>
                                        <DropdownItem key="export" onClick={handleExport}>Export Schedules</DropdownItem>
                                        <DropdownItem key="event-viewer" onClick={() => setIsEventViewerOpen(true)}>HA Event Viewer</DropdownItem>
                                        <DropdownItem key="system-logs" onClick={() => setIsLogViewerOpen(true)}>System Logs</DropdownItem>
                                    </DropdownList>
                                </Dropdown>
                            </ToolbarItem>
                        </ToolbarGroup>
                    </ToolbarContent>
                </Toolbar>
            </PageSection>

            <PageSection isFilled>
                {isLoading ? ( <Bullseye><Spinner size="xl" /></Bullseye> ) : ( <>
                    {error && <Alert variant="danger" isInline title={error} actionClose={<Button variant="plain" onClick={() => setError(null)}>X</Button>} className="pf-v5-u-mb-md"/>}
                    <ScheduleList
                        schedules={processedSchedules}
                        allEntities={allEntities}
                        onReorder={handleReorder}
                        onRunNow={handleRunScheduleNow}
                        onRunEnd={handleRunScheduleEnd}
                        onEdit={handleEditSchedule}
                        onDelete={handleDeleteSchedule}
                        onToggle={handleToggleSchedule}
                        onDuplicate={handleDuplicateSchedule}
                        sunTimes={sunTimes}
                    />
                    {schedules.length === 0 && !error && ( <Bullseye>No schedules created. Click "New Schedule" to start.</Bullseye>)}
                    {schedules.length > 0 && Object.keys(processedSchedules).length === 0 && !error && ( <Bullseye>No schedules match your filter.</Bullseye>)}
                </>)}
            </PageSection>

            <Button variant="primary" icon={<PlusCircleIcon />} style={{ position: 'fixed', bottom: '2rem', right: '2rem', borderRadius: '2rem', boxShadow: 'var(--pf-v5-global--BoxShadow--lg)', zIndex: 300 }} onClick={handleAddScheduleClick}>New Schedule</Button>
            
            <ScheduleModal isOpen={isModalOpen} onClose={handleCloseModal} onSave={handleSaveSchedule} scheduleToEdit={scheduleToEdit} isDuplicating={isDuplicating} allEntities={allEntities} availableCategories={availableCategories} />
            
            <EntityExplorerModal isOpen={isEntityExplorerOpen} onClose={() => setIsEntityExplorerOpen(false)} allEntities={allEntities} onRefresh={fetchSchedulesAndEntities} />
            <EventViewerModal isOpen={isEventViewerOpen} onClose={() => setIsEventViewerOpen(false)} />
            <LogViewerModal isOpen={isLogViewerOpen} onClose={() => setIsLogViewerOpen(false)} />
            <ImportModal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} onImportSuccess={() => { addAlert('Schedules imported successfully.', 'success'); fetchSchedulesAndEntities(); }} />
            
            <AlertGroup isToast>{alerts.map(({ key, variant, title }) => (<Alert key={key} variant={variant} title={title} actionClose={<AlertActionCloseButton title={title} variantLabel={`${variant} alert`} onClose={() => removeAlert(key)} />} timeout/>))}</AlertGroup>
        </div>
    );
}

export default App;