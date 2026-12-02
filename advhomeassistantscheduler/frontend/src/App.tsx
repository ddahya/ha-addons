// scheduler_unified/frontend/src/App.tsx
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
    Button, PageSection, PageSectionVariants, Toolbar, ToolbarContent,
    ToolbarItem, Title, Alert, Bullseye, Spinner, SearchInput,
    Dropdown, MenuToggle, DropdownList, DropdownItem, ToolbarGroup,
    AlertGroup, AlertActionCloseButton, ToggleGroup, ToggleGroupItem,
    Divider, Label, Flex, FlexItem
} from '@patternfly/react-core';
import PlusCircleIcon from '@patternfly/react-icons/dist/esm/icons/plus-circle-icon';
import EllipsisVIcon from '@patternfly/react-icons/dist/esm/icons/ellipsis-v-icon';
import TagIcon from '@patternfly/react-icons/dist/esm/icons/tag-icon';
import CheckIcon from '@patternfly/react-icons/dist/esm/icons/check-icon';
import EyeSlashIcon from '@patternfly/react-icons/dist/esm/icons/eye-slash-icon';
import { Schedule, SunTimesData, Entity, HaServicesCatalog } from './types';
import ScheduleList from './components/ScheduleList';
import ScheduleModal from './components/ScheduleModal';
import EventViewerModal from './components/EventViewerModal';
import LogViewerModal from './components/LogViewerModal';
import ImportModal from './components/ImportModal';
import EntityExplorerModal from './components/EntityExplorerModal';
import TagOverridesModal from './components/TagOverridesModal';
import TraceViewerModal from './components/TraceViewerModal';
import {
    fetchSchedules as apiFetchSchedules, saveSchedule as apiSaveSchedule, deleteSchedule as apiDeleteSchedule,
    toggleSchedule as apiToggleSchedule, fetchSunTimes as apiFetchSunTimes, fetchEntities as apiFetchEntities,
    runScheduleNow as apiRunScheduleNow, saveScheduleOrder as apiSaveScheduleOrder,
    runScheduleEndNow as apiRunScheduleEndNow, toggleCategory as apiToggleCategory,
    runScheduleBranchNow as apiRunScheduleBranchNow, downloadSingleSchedule as apiDownloadSingleSchedule,
    clearManualOverride as apiClearManualOverride, fetchHaServicesCatalog,
    reloadSchedulesFromDisk as apiReloadSchedulesFromDisk, restartAddon as apiRestartAddon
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
    const [haServicesCatalog, setHaServicesCatalog] = useState<HaServicesCatalog>({ domains: {}, notify_services: [] });
    const [isDuplicating, setIsDuplicating] = useState(false);
    const [alerts, setAlerts] = useState<AppAlert[]>([]);
    const [groupBy, setGroupBy] = useState<GroupByType>('none');
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    
    const [showDisabledSchedules, setShowDisabledSchedules] = useState<boolean>(() => {
        return localStorage.getItem('adv_scheduler_show_disabled') === 'true';
    });

    // Modal States
    const [isEventViewerOpen, setIsEventViewerOpen] = useState(false);
    const [isLogViewerOpen, setIsLogViewerOpen] = useState(false);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isEntityExplorerOpen, setIsEntityExplorerOpen] = useState(false);
    const [isTagOverridesModalOpen, setIsTagOverridesModalOpen] = useState(false);
    const [traceSchedule, setTraceSchedule] = useState<Schedule | null>(null);

    const alertCounterRef = useRef(0);
    const alertTimersRef = useRef<Map<number, number>>(new Map());

    const removeAlert = useCallback((key: number) => {
        const timerId = alertTimersRef.current.get(key);
        if (timerId !== undefined) {
            window.clearTimeout(timerId);
            alertTimersRef.current.delete(key);
        }
        setAlerts(prevAlerts => prevAlerts.filter(alert => alert.key !== key));
    }, []);

    const addAlert = useCallback((title: string, variant: AppAlert['variant'], timeout = 5000) => {
        alertCounterRef.current += 1;
        const key = alertCounterRef.current;
        setAlerts(prevAlerts => [...prevAlerts, { key, title, variant }]);
        const timerId = window.setTimeout(() => removeAlert(key), timeout);
        alertTimersRef.current.set(key, timerId);
    }, [removeAlert]);

    useEffect(() => {
        return () => {
            alertTimersRef.current.forEach(timerId => window.clearTimeout(timerId));
            alertTimersRef.current.clear();
        };
    }, []);

    useHaTheme();

    const fetchSchedulesAndEntities = useCallback(async () => {
        setIsLoading(true); setError(null);
        try {
            const [fetchedSchedules, fetchedEntities, fetchedServices] = await Promise.all([
                apiFetchSchedules(),
                apiFetchEntities(),
                fetchHaServicesCatalog()
            ]);
            setSchedules(fetchedSchedules);
            setAllEntities(fetchedEntities);
            setHaServicesCatalog(fetchedServices);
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

    const availableCategories = useMemo(() => {
        const set = new Set<string>();
        schedules.forEach(s => {
            if (s.category && s.category.trim()) {
                set.add(s.category.trim());
            }
        });
        return Array.from(set).sort();
    }, [schedules]);

    const disabledHiddenCount = useMemo(() => {
        if (showDisabledSchedules) return 0;
        return schedules.filter(s => !s.enabled).length;
    }, [schedules, showDisabledSchedules]);

    const toggleShowDisabled = () => {
        setShowDisabledSchedules(prev => {
            const next = !prev;
            localStorage.setItem('adv_scheduler_show_disabled', String(next));
            return next;
        });
    };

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

    const handleRunScheduleBranch = async (id: string, branchId: string) => {
        const schedule = schedules.find(s => s.id === id);
        const branch = schedule?.choose_options?.find(b => b.id === branchId);
        const branchName = branch?.name || branchId;
        try {
            await apiRunScheduleBranchNow(id, branchId);
            addAlert(`Triggered '${schedule?.name}' - Branch: ${branchName}.`, 'success');
        } catch (err: any) {
            addAlert(err.message || `Failed to run branch '${branchName}'.`, 'danger');
        }
    };

    const handleClearOverride = async (id: string) => {
        const schedule = schedules.find(s => s.id === id);
        try {
            await apiClearManualOverride(id);
            addAlert(`Cleared manual override for '${schedule?.name}' and reconciled target.`, 'info');
            fetchSchedulesAndEntities();
        } catch (err: any) {
            addAlert(err.message || "Failed to clear manual override.", 'danger');
        }
    };

    const handleExportSingle = async (schedule: Schedule) => {
        try {
            await apiDownloadSingleSchedule(schedule.id, `${schedule.id}.json`);
            addAlert(`Exported '${schedule.name}' JSON.`, 'success');
        } catch (err: any) {
            addAlert(err.message || "Failed to export schedule.", 'danger');
        }
    };

    const handleReorder = (newSubset: Schedule[]) => {
        setSchedules(prevMaster => {
            const reorderedSubsetIds = new Set(newSubset.map(s => String(s.id)));
            let subsetIdx = 0;
            const updatedMaster = prevMaster.map(item => {
                if (reorderedSubsetIds.has(String(item.id))) {
                    return newSubset[subsetIdx++];
                }
                return item;
            });

            const orderedIds = updatedMaster.map(s => s.id);
            apiSaveScheduleOrder(orderedIds).catch((err: any) => {
                addAlert(err.message || "Failed to save order.", 'danger');
                fetchSchedulesAndEntities();
            });

            return updatedMaster;
        });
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

    const handleReloadFromDisk = async () => {
        try {
            const res = await apiReloadSchedulesFromDisk();
            addAlert(res.message || "Reloaded schedules from disk.", "success");
            await fetchSchedulesAndEntities();
        } catch (err: any) {
            addAlert(err.message || "Failed to reload schedules from disk.", "danger");
        }
    };

    const handleRestartApp = async () => {
        if (!window.confirm("Restart the Advance Scheduler add-on? The UI will reconnect in a few seconds.")) {
            return;
        }
        try {
            await apiRestartAddon();
            addAlert("Restarting Advance Scheduler add-on... Refreshing in 6 seconds.", "info", 7000);
            window.setTimeout(() => window.location.reload(), 6000);
        } catch (err: any) {
            addAlert(err.message || "Failed to restart add-on.", "danger");
        }
    };

    const processedSchedules = useMemo(() => {
        const filtered = schedules.filter(s => {
            if (!showDisabledSchedules && !s.enabled) {
                return false;
            }
            if (selectedCategory !== 'all') {
                const cat = (s.category && s.category.trim()) ? s.category.trim() : 'Uncategorized';
                if (cat !== selectedCategory) return false;
            }
            const term = searchTerm.toLowerCase();
            if (!term) return true;
            return (
                s.name.toLowerCase().includes(term) ||
                s.entities?.toLowerCase().includes(term) ||
                s.category?.toLowerCase().includes(term)
            );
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
    }, [schedules, searchTerm, groupBy, showDisabledSchedules, selectedCategory]);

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
                                        <DropdownItem key="tag-overrides" icon={<TagIcon />} onClick={() => setIsTagOverridesModalOpen(true)}>
                                            Tag &amp; Vacation Overrides...
                                        </DropdownItem>
                                        
                                        <DropdownItem key="toggle-disabled" icon={showDisabledSchedules ? <CheckIcon /> : <EyeSlashIcon />} onClick={toggleShowDisabled}>
                                            {showDisabledSchedules ? 'Hide Disabled Schedules' : `Show Disabled Schedules (${disabledHiddenCount} hidden)`}
                                        </DropdownItem>

                                        <Divider />

                                        <DropdownItem key="entity-explorer" onClick={() => setIsEntityExplorerOpen(true)}>
                                            🔍 HA Entity Explorer
                                        </DropdownItem>
                                        <DropdownItem key="import" onClick={() => setIsImportModalOpen(true)}>Import Schedules</DropdownItem>
                                        <DropdownItem key="export" onClick={handleExport}>Export Schedules</DropdownItem>
                                        <DropdownItem key="event-viewer" onClick={() => setIsEventViewerOpen(true)}>HA Event Viewer</DropdownItem>
                                        <DropdownItem key="system-logs" onClick={() => setIsLogViewerOpen(true)}>System Logs</DropdownItem>

                                        <Divider />

                                        <DropdownItem key="reload-disk" onClick={handleReloadFromDisk}>🔄 Reload Schedules from Disk</DropdownItem>
                                        <DropdownItem key="restart-app" isDanger onClick={handleRestartApp}>🔁 Restart App</DropdownItem>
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

                    {availableCategories.length > 0 && (
                        <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }} className="pf-v5-u-mb-md">
                            <FlexItem>
                                <Label
                                    isCompact
                                    color={selectedCategory === 'all' ? 'blue' : 'grey'}
                                    onClick={() => setSelectedCategory('all')}
                                    style={{ cursor: 'pointer' }}
                                >
                                    All ({schedules.filter(s => showDisabledSchedules || s.enabled).length})
                                </Label>
                            </FlexItem>
                            {availableCategories.map(cat => {
                                const cnt = schedules.filter(s => (showDisabledSchedules || s.enabled) && (s.category || '').trim() === cat).length;
                                if (cnt === 0) return null;
                                return (
                                    <FlexItem key={cat}>
                                        <Label
                                            isCompact
                                            color={selectedCategory === cat ? 'blue' : 'grey'}
                                            onClick={() => setSelectedCategory(selectedCategory === cat ? 'all' : cat)}
                                            style={{ cursor: 'pointer' }}
                                        >
                                            {cat} ({cnt})
                                        </Label>
                                    </FlexItem>
                                );
                            })}
                        </Flex>
                    )}
                    
                    {!showDisabledSchedules && disabledHiddenCount > 0 && (
                        <div style={{ marginBottom: '1rem', fontSize: '12px', color: 'var(--pf-v5-global--Color--200)' }}>
                            Showing active schedules. <b>{disabledHiddenCount} disabled schedule{disabledHiddenCount !== 1 ? 's' : ''}</b> hidden (<Button variant="link" isInline onClick={toggleShowDisabled} style={{ fontSize: '12px' }}>click to show</Button>).
                        </div>
                    )}

                    <ScheduleList
                        schedules={processedSchedules}
                        allEntities={allEntities}
                        onReorder={handleReorder}
                        onRunNow={handleRunScheduleNow}
                        onRunEnd={handleRunScheduleEnd}
                        onRunBranch={handleRunScheduleBranch}
                        onClearOverride={handleClearOverride}
                        onExportSingle={handleExportSingle}
                        onEdit={handleEditSchedule}
                        onDelete={handleDeleteSchedule}
                        onToggle={handleToggleSchedule}
                        onDuplicate={handleDuplicateSchedule}
                        onViewTraces={(sched) => setTraceSchedule(sched)}
                        sunTimes={sunTimes}
                    />
                    {schedules.length === 0 && !error && ( <Bullseye>No schedules created. Click "New Schedule" to start.</Bullseye>)}
                    {schedules.length > 0 && Object.keys(processedSchedules).length === 0 && !error && ( <Bullseye>No schedules match your filter.</Bullseye>)}
                </>)}
            </PageSection>

            <Button variant="primary" icon={<PlusCircleIcon />} style={{ position: 'fixed', bottom: '2rem', right: '2rem', borderRadius: '2rem', boxShadow: 'var(--pf-v5-global--BoxShadow--lg)', zIndex: 300 }} onClick={handleAddScheduleClick}>New Schedule</Button>
            
            <ScheduleModal
                isOpen={isModalOpen}
                onClose={handleCloseModal}
                onSave={handleSaveSchedule}
                scheduleToEdit={scheduleToEdit}
                isDuplicating={isDuplicating}
                allEntities={allEntities}
                availableCategories={availableCategories}
                haServicesCatalog={haServicesCatalog}
            />
            
            <TraceViewerModal isOpen={!!traceSchedule} onClose={() => setTraceSchedule(null)} schedule={traceSchedule} />
            <TagOverridesModal isOpen={isTagOverridesModalOpen} onClose={() => setIsTagOverridesModalOpen(false)} availableCategories={availableCategories} schedules={schedules} onToggleCategory={handleMasterCategoryToggle} />
            <EntityExplorerModal isOpen={isEntityExplorerOpen} onClose={() => setIsEntityExplorerOpen(false)} allEntities={allEntities} onRefresh={fetchSchedulesAndEntities} />
            <EventViewerModal isOpen={isEventViewerOpen} onClose={() => setIsEventViewerOpen(false)} />
            <LogViewerModal isOpen={isLogViewerOpen} onClose={() => setIsLogViewerOpen(false)} />
            <ImportModal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} onImportSuccess={() => { addAlert('Schedules imported successfully.', 'success'); fetchSchedulesAndEntities(); }} />
            
            <AlertGroup isToast>{alerts.map(({ key, variant, title }) => (<Alert key={key} variant={variant} title={title} actionClose={<AlertActionCloseButton title={title} variantLabel={`${variant} alert`} onClose={() => removeAlert(key)} />} timeout/>))}</AlertGroup>
        </div>
    );
}

export default App;