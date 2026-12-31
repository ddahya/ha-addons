// scheduler_unified/frontend/src/App.tsx
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
    Button, PageSection, PageSectionVariants, Toolbar, ToolbarContent,
    ToolbarItem, Title, Alert, Bullseye, Spinner, SearchInput,
    ToolbarGroup, AlertGroup, AlertActionCloseButton, ToggleGroup, ToggleGroupItem,
    Label, Flex, FlexItem
} from '@patternfly/react-core';
import PlusCircleIcon from '@patternfly/react-icons/dist/esm/icons/plus-circle-icon';
import {
    Schedule, SunTimesData, Entity, HaServicesCatalog,
    HomeSettings, ManagedSensorStatus, LiveSensorSummary
} from './types';
import ScheduleList from './components/ScheduleList';
import ScheduleModal from './components/ScheduleModal';
import EventViewerModal from './components/EventViewerModal';
import LogViewerModal from './components/LogViewerModal';
import ImportModal from './components/ImportModal';
import EntityExplorerModal from './components/EntityExplorerModal';
import TagOverridesModal from './components/TagOverridesModal';
import TraceViewerModal from './components/TraceViewerModal';
import { MenuWorkspace, MenuSectionKey } from './components/menu/MenuWorkspace';
import {
    fetchSchedules as apiFetchSchedules, saveSchedule as apiSaveSchedule, deleteSchedule as apiDeleteSchedule,
    toggleSchedule as apiToggleSchedule, fetchSunTimes as apiFetchSunTimes, fetchEntities as apiFetchEntities,
    runScheduleNow as apiRunScheduleNow, saveScheduleOrder as apiSaveScheduleOrder,
    runScheduleEndNow as apiRunScheduleEndNow, toggleCategory as apiToggleCategory,
    runScheduleBranchNow as apiRunScheduleBranchNow, downloadSingleSchedule as apiDownloadSingleSchedule,
    clearManualOverride as apiClearManualOverride, fetchHaServicesCatalog,
    reloadSchedulesFromDisk as apiReloadSchedulesFromDisk, restartAddon as apiRestartAddon,
    fetchHomeSettings as apiFetchHomeSettings, saveHomeSettings as apiSaveHomeSettings
} from './api';
import { useHaTheme } from './hooks/useHaTheme';

interface AppAlert { key: number; title: string; variant: 'success' | 'danger' | 'info'; }
type GroupByType = 'none' | 'entity' | 'category';
type MainTabKey = 'standard' | 'multi_branch' | 'adaptive' | 'menu';

function App() {
    const [schedules, setSchedules] = useState<Schedule[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [activeMainTab, setActiveMainTab] = useState<MainTabKey>('standard');
    const [menuInitialSection, setMenuInitialSection] = useState<MenuSectionKey>('house');
    const [isDesktop, setIsDesktop] = useState<boolean>(() =>
        typeof window !== 'undefined' ? window.matchMedia('(min-width: 768px)').matches : true
    );

    useEffect(() => {
        const mq = window.matchMedia('(min-width: 768px)');
        const onChange = (e: MediaQueryListEvent) => {
            setIsDesktop(e.matches);
            if (!e.matches) {
                setActiveMainTab(prev => (prev === 'menu' ? 'standard' : prev));
            }
        };
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, []);

    const [homeSettings, setHomeSettings] = useState<HomeSettings | null>(null);
    const [managedSensors, setManagedSensors] = useState<ManagedSensorStatus[]>([]);
    const [liveSummary, setLiveSummary] = useState<LiveSensorSummary | null>(null);
    const [dismissedSetupBanner, setDismissedSetupBanner] = useState<boolean>(
        () => localStorage.getItem('adv_scheduler_dismiss_setup_banner') === 'true'
    );

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [scheduleToEdit, setScheduleToEdit] = useState<Schedule | null>(null);
    const [sunTimes, setSunTimes] = useState<SunTimesData | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [allEntities, setAllEntities] = useState<Entity[]>([]);
    const [haServicesCatalog, setHaServicesCatalog] = useState<HaServicesCatalog>({ domains: {}, notify_services: [] });
    const [isDuplicating, setIsDuplicating] = useState(false);
    const [alerts, setAlerts] = useState<AppAlert[]>([]);
    const [groupBy, setGroupBy] = useState<GroupByType>('none');
    const [selectedCategory, setSelectedCategory] = useState<string>('all');

    const [showDisabledSchedules, setShowDisabledSchedules] = useState<boolean>(() => {
        return localStorage.getItem('adv_scheduler_show_disabled') === 'true';
    });

    // Modal States (accessible from Menu -> Tools / Safety / Backup)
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
        setIsLoading(true);
        setError(null);
        try {
            const [fetchedSchedules, fetchedEntities, fetchedServices, hsRes] = await Promise.all([
                apiFetchSchedules(),
                apiFetchEntities(),
                fetchHaServicesCatalog(),
                apiFetchHomeSettings().catch(() => null),
            ]);
            setSchedules(fetchedSchedules);
            setAllEntities(fetchedEntities);
            setHaServicesCatalog(fetchedServices);
            if (hsRes) {
                setHomeSettings(hsRes.settings);
                setManagedSensors(hsRes.managed_sensors || []);
                setLiveSummary(hsRes.live_summary || null);
            }
        } catch (err: any) {
            setError(err.message || 'Failed to load initial data.');
        } finally {
            setIsLoading(false);
        }
    }, []);

    const fetchSunTimesCallback = useCallback(async () => {
        try {
            const now = new Date();
            const today = `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}-${now.getDate().toString().padStart(2, '0')}`;
            const data = await apiFetchSunTimes(today);
            setSunTimes(data);
        } catch (err: any) {
            addAlert(err.message || 'Failed to fetch sun times.', 'danger');
        }
    }, [addAlert]);

    useEffect(() => {
        fetchSchedulesAndEntities();
        fetchSunTimesCallback();
    }, [fetchSchedulesAndEntities, fetchSunTimesCallback]);

    const handleSaveHomeSettings = async (nextSettings: HomeSettings) => {
        try {
            const res = await apiSaveHomeSettings(nextSettings);
            setHomeSettings(res.settings);
            setManagedSensors(res.managed_sensors || []);
            setLiveSummary(res.live_summary || null);
            addAlert('Home settings saved and managed sensors synced.', 'success');
        } catch (err: any) {
            addAlert(err.message || 'Failed to save home settings.', 'danger');
            throw err;
        }
    };

    // Partition schedules into Standard, Multi-Branch, and Adaptive
    const tabCounts = useMemo(() => {
        let standard = 0;
        let multiBranch = 0;
        let adaptive = 0;
        schedules.forEach(s => {
            if (!showDisabledSchedules && !s.enabled) return;
            if (s.use_dynamic_mode) adaptive += 1;
            else if (s.use_choose_mode) multiBranch += 1;
            else standard += 1;
        });
        return { standard, multiBranch, adaptive };
    }, [schedules, showDisabledSchedules]);

    const tabFilteredSchedules = useMemo(() => {
        if (activeMainTab === 'menu') return [];
        return schedules.filter(s => {
            if (activeMainTab === 'adaptive') return !!s.use_dynamic_mode;
            if (activeMainTab === 'multi_branch') return !s.use_dynamic_mode && !!s.use_choose_mode;
            return !s.use_dynamic_mode && !s.use_choose_mode;
        });
    }, [schedules, activeMainTab]);

    const availableCategories = useMemo(() => {
        const set = new Set<string>();
        tabFilteredSchedules.forEach(s => {
            if (s.category && s.category.trim()) set.add(s.category.trim());
        });
        return Array.from(set).sort();
    }, [tabFilteredSchedules]);

    const allAvailableCategories = useMemo(() => {
        const set = new Set<string>();
        schedules.forEach(s => {
            if (s.category && s.category.trim()) set.add(s.category.trim());
        });
        return Array.from(set).sort();
    }, [schedules]);

    const disabledHiddenCount = useMemo(() => {
        if (showDisabledSchedules) return 0;
        return tabFilteredSchedules.filter(s => !s.enabled).length;
    }, [tabFilteredSchedules, showDisabledSchedules]);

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
    const handleDuplicateSchedule = (scheduleToDuplicate: Schedule) => {
        const dup = { ...scheduleToDuplicate, name: `${scheduleToDuplicate.name} (Copy)` };
        setIsDuplicating(true);
        setScheduleToEdit(dup);
        setIsModalOpen(true);
    };

    const handleSaveSchedule = async (scheduleData: Omit<Schedule, 'id' | 'enabled'>, id?: string) => {
        try {
            await apiSaveSchedule(scheduleData, isDuplicating ? undefined : id);
            addAlert(`Schedule '${scheduleData.name}' saved.`, 'success');
            fetchSchedulesAndEntities();
            handleCloseModal();
        } catch (err: any) { return Promise.reject(err); }
    };

    const handleDeleteSchedule = async (id: string) => {
        const s = schedules.find(sc => sc.id === id);
        if (window.confirm(`Are you sure you want to delete '${s?.name}'?`)) {
            try { await apiDeleteSchedule(id); addAlert(`Schedule '${s?.name}' deleted.`, 'success'); fetchSchedulesAndEntities(); }
            catch (err: any) { addAlert(err.message || 'Failed to delete.', 'danger'); }
        }
    };

    const handleToggleSchedule = async (id: string, currentEnabledState: boolean) => {
        setSchedules(prev => prev.map(s => (s.id === id ? { ...s, enabled: !currentEnabledState } : s)));
        try {
            await apiToggleSchedule(id);
            addAlert(`Schedule ${currentEnabledState ? 'disabled' : 'enabled'}.`, 'info');
            await fetchSchedulesAndEntities();
        } catch (err: any) {
            addAlert(err.message || 'Toggle failed.', 'danger');
            setSchedules(prev => prev.map(s => (s.id === id ? { ...s, enabled: currentEnabledState } : s)));
        }
    };

    const handleMasterCategoryToggle = async (category: string, enable: boolean) => {
        try {
            await apiToggleCategory(category, enable);
            addAlert(`${enable ? 'Enabled' : 'Disabled'} all schedules tagged '${category}'.`, 'info');
            fetchSchedulesAndEntities();
        } catch (e: any) {
            addAlert(e.message || 'Master category toggle failed', 'danger');
        }
    };

    const handleRunScheduleNow = async (id: string) => {
        const s = schedules.find(sc => sc.id === id);
        try { await apiRunScheduleNow(id); addAlert(`Triggered '${s?.name}'.`, 'success'); }
        catch (err: any) { addAlert(err.message || 'Failed to run.', 'danger'); }
    };

    const handleRunScheduleEnd = async (id: string) => {
        const scheduleToRun = schedules.find(s => s.id === id);
        try { await apiRunScheduleEndNow(id); addAlert(`Triggered end action for '${scheduleToRun?.name}'.`, 'success'); }
        catch (err: any) { addAlert(err.message || 'Failed to run end action.', 'danger'); }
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
            addAlert(err.message || 'Failed to clear manual override.', 'danger');
        }
    };

    const handleExportSingle = async (schedule: Schedule) => {
        try {
            await apiDownloadSingleSchedule(schedule.id, `${schedule.id}.json`);
            addAlert(`Exported '${schedule.name}' JSON.`, 'success');
        } catch (err: any) {
            addAlert(err.message || 'Failed to export schedule.', 'danger');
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
                addAlert(err.message || 'Failed to save order.', 'danger');
                fetchSchedulesAndEntities();
            });

            return updatedMaster;
        });
    };

    const handleExport = () => {
        const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(schedules, null, 2));
        const downloadAnchor = document.createElement('a');
        downloadAnchor.setAttribute('href', dataStr);
        downloadAnchor.setAttribute('download', `schedules_export_${new Date().toISOString().slice(0, 10)}.json`);
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
        addAlert('Exported schedules file to downloads.', 'success');
    };

    const handleReloadFromDisk = async () => {
        try {
            const res = await apiReloadSchedulesFromDisk();
            addAlert(res.message || 'Reloaded schedules from disk.', 'success');
            await fetchSchedulesAndEntities();
        } catch (err: any) {
            addAlert(err.message || 'Failed to reload schedules from disk.', 'danger');
        }
    };

    const handleRestartApp = async () => {
        if (!window.confirm('Restart the Advance Scheduler add-on? The UI will reconnect in a few seconds.')) {
            return;
        }
        try {
            await apiRestartAddon();
            addAlert('Restarting Advance Scheduler add-on... Refreshing in 6 seconds.', 'info', 7000);
            window.setTimeout(() => window.location.reload(), 6000);
        } catch (err: any) {
            addAlert(err.message || 'Failed to restart add-on.', 'danger');
        }
    };

    const processedSchedules = useMemo(() => {
        const filtered = tabFilteredSchedules.filter(s => {
            if (!showDisabledSchedules && !s.enabled) return false;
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
    }, [tabFilteredSchedules, searchTerm, groupBy, showDisabledSchedules, selectedCategory]);

    const mainTabButtonStyle = (isActive: boolean): React.CSSProperties => ({
        padding: '10px 18px',
        background: isActive ? 'rgba(56, 189, 248, 0.12)' : 'transparent',
        border: 'none',
        borderBottom: isActive ? '2.5px solid #F59E0B' : '2.5px solid transparent',
        color: isActive ? '#F8FAFC' : '#94A3B8',
        fontWeight: isActive ? 600 : 500,
        fontSize: '14px',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        transition: 'all 0.15s ease',
    });

    return (
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
            {/* Top Header Bar */}
            <PageSection variant={PageSectionVariants.light} padding={{ default: 'noPadding' }}>
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '12px',
                    padding: '12px 20px',
                    borderBottom: '1px solid rgba(148, 163, 184, 0.15)',
                }}>
                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                        <FlexItem>
                            <Title headingLevel="h1" size="xl">☀️ Advance Scheduler</Title>
                        </FlexItem>
                        <FlexItem>
                            <Label isCompact color="gold">v2.1</Label>
                        </FlexItem>
                    </Flex>

                    <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }} flexWrap={{ default: 'wrap' }}>
                        {liveSummary && liveSummary.sun_azimuth !== null && (
                            <FlexItem>
                                <Label isCompact color="grey">
                                    ☀️ Sun {liveSummary.sun_azimuth}° / {liveSummary.sun_elevation}°
                                </Label>
                            </FlexItem>
                        )}
                        {homeSettings?.enabled_features.weather && liveSummary && liveSummary.outdoor_temp !== null && (
                            <FlexItem>
                                <Label isCompact color="blue">
                                    🌡️ {liveSummary.outdoor_temp}°C
                                </Label>
                            </FlexItem>
                        )}
                        {homeSettings?.enabled_features.solar_pv && liveSummary && liveSummary.pv_utilization !== null && (
                            <FlexItem>
                                <Label isCompact color="gold">
                                    ⚡ PV {liveSummary.pv_utilization}%
                                </Label>
                            </FlexItem>
                        )}
                        <FlexItem>
                            <Button variant="primary" icon={<PlusCircleIcon />} onClick={handleAddScheduleClick}>
                                New Schedule
                            </Button>
                        </FlexItem>
                    </Flex>
                </div>

                {/* Main Page Tab Bar: Standard | Multi-Branch | Adaptive  ......  ☰ Menu (far right) */}
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: '0 20px',
                    borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
                    overflowX: 'auto',
                }}>
                    <button
                        type="button"
                        style={mainTabButtonStyle(activeMainTab === 'standard')}
                        onClick={() => { setActiveMainTab('standard'); setSelectedCategory('all'); }}
                    >
                        <span>🕒 Standard</span>
                        <Label isCompact color={activeMainTab === 'standard' ? 'blue' : 'grey'}>{tabCounts.standard}</Label>
                    </button>
                    <button
                        type="button"
                        style={mainTabButtonStyle(activeMainTab === 'multi_branch')}
                        onClick={() => { setActiveMainTab('multi_branch'); setSelectedCategory('all'); }}
                    >
                        <span>🔀 Multi-Branch</span>
                        <Label isCompact color={activeMainTab === 'multi_branch' ? 'blue' : 'grey'}>{tabCounts.multiBranch}</Label>
                    </button>
                    <button
                        type="button"
                        style={mainTabButtonStyle(activeMainTab === 'adaptive')}
                        onClick={() => { setActiveMainTab('adaptive'); setSelectedCategory('all'); }}
                    >
                        <span>📈 Adaptive</span>
                        <Label isCompact color={activeMainTab === 'adaptive' ? 'blue' : 'grey'}>{tabCounts.adaptive}</Label>
                    </button>

                    {/* Far-Right Admin Menu Tab (visible on larger screens >= 768px) */}
                    {isDesktop && (
                        <button
                            type="button"
                            style={{
                                ...mainTabButtonStyle(activeMainTab === 'menu'),
                                marginLeft: 'auto',
                            }}
                            onClick={() => setActiveMainTab('menu')}
                        >
                            <span>☰ Menu</span>
                        </button>
                    )}
                </div>
            </PageSection>

            {/* Main Content Area */}
            <PageSection isFilled>
                {isLoading ? (
                    <Bullseye><Spinner size="xl" /></Bullseye>
                ) : (
                    <>
                        {error && (
                            <Alert
                                variant="danger"
                                isInline
                                title={error}
                                actionClose={<Button variant="plain" onClick={() => setError(null)}>X</Button>}
                                className="pf-v5-u-mb-md"
                            />
                        )}

                        {/* Gentle First-Run Setup Walkthrough Banner (desktop only) */}
                        {isDesktop && homeSettings && !homeSettings.setup_completed && !dismissedSetupBanner && activeMainTab !== 'menu' && (
                            <Alert
                                variant="info"
                                isInline
                                title="Welcome to Advance Scheduler v2.1 — Set up your Home Settings"
                                className="pf-v5-u-mb-md"
                                actionClose={
                                    <AlertActionCloseButton
                                        onClose={() => {
                                            setDismissedSetupBanner(true);
                                            localStorage.setItem('adv_scheduler_dismiss_setup_banner', 'true');
                                        }}
                                    />
                                }
                                actionLinks={
                                    <Button
                                        variant="link"
                                        isInline
                                        onClick={() => {
                                            setMenuInitialSection('walkthrough');
                                            setActiveMainTab('menu');
                                        }}
                                    >
                                        🪄 Start Guided Setup Walkthrough
                                    </Button>
                                }
                            >
                                Configure house rotation, optional Weather / Solar PV sensors, and shared cover defaults so only the features you use are enabled.
                            </Alert>
                        )}

                        {activeMainTab === 'menu' ? (
                            homeSettings ? (
                                <MenuWorkspace
                                    settings={homeSettings}
                                    managedSensors={managedSensors}
                                    liveSummary={liveSummary}
                                    allEntities={allEntities}
                                    initialSection={menuInitialSection}
                                    onSaveSettings={handleSaveHomeSettings}
                                    onOpenTagOverrides={() => setIsTagOverridesModalOpen(true)}
                                    onOpenEntityExplorer={() => setIsEntityExplorerOpen(true)}
                                    onOpenEventViewer={() => setIsEventViewerOpen(true)}
                                    onOpenLogViewer={() => setIsLogViewerOpen(true)}
                                    onOpenImport={() => setIsImportModalOpen(true)}
                                    onExportAll={handleExport}
                                    onReloadFromDisk={handleReloadFromDisk}
                                    onRestartApp={handleRestartApp}
                                    addAlert={addAlert}
                                />
                            ) : (
                                <Bullseye><Spinner size="lg" /></Bullseye>
                            )
                        ) : (
                            <>
                                {/* Clean Schedule Filter Toolbar */}
                                <Toolbar id="schedule-filter-toolbar" className="pf-v5-u-mb-sm" style={{ padding: 0 }}>
                                    <ToolbarContent style={{ padding: 0 }}>
                                        <ToolbarGroup>
                                            <ToolbarItem>
                                                <SearchInput
                                                    placeholder="Filter schedules..."
                                                    value={searchTerm}
                                                    onChange={(_event, value) => setSearchTerm(value)}
                                                    onClear={() => setSearchTerm('')}
                                                    style={{ minWidth: '240px' }}
                                                />
                                            </ToolbarItem>
                                        </ToolbarGroup>
                                        <ToolbarGroup align={{ default: 'alignRight' }}>
                                            <ToolbarItem>
                                                <Button variant="link" isInline onClick={toggleShowDisabled} style={{ fontSize: '12.5px' }}>
                                                    {showDisabledSchedules ? 'Hide Disabled' : `Show Disabled (${disabledHiddenCount})`}
                                                </Button>
                                            </ToolbarItem>
                                            <ToolbarItem>
                                                <ToggleGroup aria-label="Group by toggle">
                                                    <ToggleGroupItem text="List" buttonId="group-by-none" isSelected={groupBy === 'none'} onChange={() => setGroupBy('none')} />
                                                    <ToggleGroupItem text="Category" buttonId="group-by-category" isSelected={groupBy === 'category'} onChange={() => setGroupBy('category')} />
                                                    <ToggleGroupItem text="Entity" buttonId="group-by-entity" isSelected={groupBy === 'entity'} onChange={() => setGroupBy('entity')} />
                                                </ToggleGroup>
                                            </ToolbarItem>
                                        </ToolbarGroup>
                                    </ToolbarContent>
                                </Toolbar>

                                {availableCategories.length > 0 && (
                                    <Flex spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }} className="pf-v5-u-mb-md">
                                        <FlexItem>
                                            <Label
                                                isCompact
                                                color={selectedCategory === 'all' ? 'blue' : 'grey'}
                                                onClick={() => setSelectedCategory('all')}
                                                style={{ cursor: 'pointer' }}
                                            >
                                                All ({tabFilteredSchedules.filter(s => showDisabledSchedules || s.enabled).length})
                                            </Label>
                                        </FlexItem>
                                        {availableCategories.map(cat => {
                                            const cnt = tabFilteredSchedules.filter(s => (showDisabledSchedules || s.enabled) && (s.category || '').trim() === cat).length;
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

                                {tabFilteredSchedules.length === 0 && !error && (
                                    <Bullseye className="pf-v5-u-py-xl">
                                        No {activeMainTab.replace('_', '-')} schedules yet. Click &quot;New Schedule&quot; to create one.
                                    </Bullseye>
                                )}
                                {tabFilteredSchedules.length > 0 && Object.keys(processedSchedules).length === 0 && !error && (
                                    <Bullseye className="pf-v5-u-py-xl">No schedules match your filter.</Bullseye>
                                )}
                            </>
                        )}
                    </>
                )}
            </PageSection>

            <ScheduleModal
                isOpen={isModalOpen}
                onClose={handleCloseModal}
                onSave={handleSaveSchedule}
                scheduleToEdit={scheduleToEdit}
                isDuplicating={isDuplicating}
                allEntities={allEntities}
                availableCategories={allAvailableCategories}
                haServicesCatalog={haServicesCatalog}
                homeSettings={homeSettings}
            />

            <TraceViewerModal isOpen={!!traceSchedule} onClose={() => setTraceSchedule(null)} schedule={traceSchedule} />
            <TagOverridesModal isOpen={isTagOverridesModalOpen} onClose={() => setIsTagOverridesModalOpen(false)} availableCategories={allAvailableCategories} schedules={schedules} onToggleCategory={handleMasterCategoryToggle} />
            <EntityExplorerModal isOpen={isEntityExplorerOpen} onClose={() => setIsEntityExplorerOpen(false)} allEntities={allEntities} onRefresh={fetchSchedulesAndEntities} />
            <EventViewerModal isOpen={isEventViewerOpen} onClose={() => setIsEventViewerOpen(false)} />
            <LogViewerModal isOpen={isLogViewerOpen} onClose={() => setIsLogViewerOpen(false)} />
            <ImportModal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} onImportSuccess={() => { addAlert('Schedules imported successfully.', 'success'); fetchSchedulesAndEntities(); }} />

            <AlertGroup isToast>
                {alerts.map(({ key, variant, title }) => (
                    <Alert
                        key={key}
                        variant={variant}
                        title={title}
                        actionClose={<AlertActionCloseButton title={title} variantLabel={`${variant} alert`} onClose={() => removeAlert(key)} />}
                        timeout
                    />
                ))}
            </AlertGroup>
        </div>
    );
}

export default App;
