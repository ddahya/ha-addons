// scheduler_unified/frontend/src/components/ScheduleCard.tsx
import React, { useMemo, FormEvent, useState } from 'react';
import {
  Card, CardHeader, CardBody, CardFooter, Switch, Button,
  Label, Flex, FlexItem, Tooltip, Popover, Dropdown, MenuToggle, DropdownList, DropdownItem,
  Grid, GridItem, Text, Truncate, Divider
} from '@patternfly/react-core';
import {
    EllipsisVIcon,
    ClockIcon, CalendarIcon, PowerOffIcon, CogIcon, CubesIcon,
    BoltIcon, ExclamationTriangleIcon, TagIcon, CodeBranchIcon,
    BellIcon, SearchIcon, ShieldAltIcon, GripVerticalIcon, DownloadIcon
} from '@patternfly/react-icons';
import { Schedule, SunTimesData, DOMAIN_DISPLAY_CONFIG, Entity } from '../types';
import { formatTime, calculateSunTimeDisplay, formatDays } from '../utils/time';
import type { CSSProperties } from 'react';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useCountdown } from '../hooks/useCountdown';

const getFriendlyActionName = (service?: string): string => {
    if (!service) return 'N/A';
    const parts = service.split('.');
    if (parts.length < 2) return service;
    const action = parts[1].replace(/_/g, ' ');
    return action.charAt(0).toUpperCase() + action.slice(1);
};

const InfoStack: React.FC<{ icon: React.ReactNode; label: string; children: React.ReactNode }> = ({ icon, label, children }) => (
    <div>
        <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsXs' }}>
            <FlexItem>{icon}</FlexItem>
            <FlexItem><Text component="small" style={{ fontWeight: 'var(--pf-v5-global--FontWeight--bold)' }}>{label}</Text></FlexItem>
        </Flex>
        <div style={{ paddingTop: '2px' }}>{children}</div>
    </div>
);

interface ScheduleCardProps {
  schedule: Schedule;
  allEntities: Entity[];
  onRunNow: (id: string) => void;
  onRunEnd: (id: string) => void;
  onRunBranch?: (id: string, branchId: string) => void;
  onEdit: (schedule: Schedule) => void;
  onDelete: (id: string) => void;
  onToggle: (id: string, currentEnabledState: boolean) => void;
  onDuplicate: (schedule: Schedule) => void;
  onViewTraces?: (schedule: Schedule) => void;
  onExportSingle?: (schedule: Schedule) => void;
  sunTimes: SunTimesData | null;
}

const ScheduleCard: React.FC<ScheduleCardProps> = ({
  schedule,
  allEntities,
  onRunNow,
  onRunEnd,
  onRunBranch,
  onEdit,
  onDelete,
  onToggle,
  onDuplicate,
  onViewTraces,
  onExportSingle,
  sunTimes
}) => {
  const [isKebabOpen, setIsKebabOpen] = useState(false);
  const [isRunMenuOpen, setIsRunMenuOpen] = useState(false);
  
  // Directly bind sortable using schedule.id exactly as in your working baseline
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: schedule.id });

  const handleToggleChange = (_event: FormEvent<HTMLInputElement>, _checked: boolean) => {
    onToggle(schedule.id, schedule.enabled);
  };

  const domainDisplay = DOMAIN_DISPLAY_CONFIG[schedule.domain || 'default'] || DOMAIN_DISPLAY_CONFIG.default;
  const DomainIcon = domainDisplay.icon;

  const startTimeInfo = useMemo(() => calculateSunTimeDisplay(schedule, sunTimes), [schedule, sunTimes]);
  const displayDays = useMemo(() => formatDays(schedule.days ? schedule.days.split(',') : []), [schedule.days]);
  const timeRemaining = useCountdown(schedule.next_trigger_utc);

  // Live Safety Guards status evaluation against live entity states
  const blockedGuards = useMemo(() => {
    if (!schedule.entity_guards || schedule.entity_guards.length === 0 || !allEntities) return [];
    return schedule.entity_guards.filter(g => {
        const sensor = allEntities.find(e => e.entity_id === g.guard_sensor);
        if (!sensor) return false;
        const curr = String(sensor.state || '').toLowerCase();
        const allowed = String(g.allowed_state || 'off').toLowerCase();
        if (g.operator === '==') return curr !== allowed;
        if (g.operator === '!=') return curr === allowed;
        return false;
    });
  }, [schedule.entity_guards, allEntities]);

  const missingEntities = useMemo(() => {
    if (!allEntities || allEntities.length === 0) return [];

    const requiredIds = new Set<string>();
    if (schedule.entities) { schedule.entities.split(',').forEach(id => { if (id.trim()) requiredIds.add(id.trim()); }); }
    
    if (schedule.trigger_device_active && schedule.device_triggers) {
        schedule.device_triggers.forEach(t => { if (t.entity_id && t.entity_id.trim()) requiredIds.add(t.entity_id.trim()); });
    }

    if (schedule.condition_type === 'simple' && schedule.condition_entity && schedule.condition_entity.trim()) {
        requiredIds.add(schedule.condition_entity.trim());
    }

    if (schedule.entity_guards) {
        schedule.entity_guards.forEach(g => {
            if (g.target_entity?.trim()) requiredIds.add(g.target_entity.trim());
            if (g.guard_sensor?.trim()) requiredIds.add(g.guard_sensor.trim());
        });
    }

    if (schedule.use_choose_mode && schedule.choose_options) {
        schedule.choose_options.forEach(opt => {
            (opt.entities || []).forEach(eid => { if (eid?.trim()) requiredIds.add(eid.trim()); });
        });
    }

    const existingIds = new Set(allEntities.map(e => e.entity_id));
    const missing: string[] = [];
    requiredIds.forEach(id => { if (!existingIds.has(id)) missing.push(id); });
    return missing;
  }, [schedule, allEntities]);

  const friendlyEntityNames = useMemo(() => {
    const entityIds = schedule.entities ? schedule.entities.split(',').map(e => e.trim()).filter(e => e) : [];
    if (entityIds.length === 0) return ['Service-level / None'];
    return entityIds.map(id => {
      const entity = allEntities.find(e => e.entity_id === id);
      return entity?.attributes?.friendly_name || id;
    });
  }, [schedule.entities, allEntities]);

  const endTimeInfo = useMemo(() => {
    if (schedule.auto_off_delay && schedule.auto_off_delay > 0) {
        return `Auto-off (${schedule.auto_off_delay}s)`;
    }
    if (schedule.use_choose_mode && schedule.choose_options) {
        const optsWithEnd = schedule.choose_options.filter(o => o.enable_end_time);
        if (optsWithEnd.length === 0) return null;
        if (optsWithEnd.length === 1) {
            const opt = optsWithEnd[0];
            if (opt.end_time_trigger === 'sun') {
                const eventName = opt.end_sun_event === 'sunrise' ? '☀️' : '🌙';
                const offset = opt.end_sun_offset?.replace(/^[+]/, '') || '';
                return `${eventName} ${offset && offset !== '00:00' ? `(${offset})` : ''}`.trim();
            }
            return formatTime(opt.end_time);
        }
        return `${optsWithEnd.length} Option Close Times`;
    }
    if (!schedule.enable_end_time) return null;
    let displayTime = '';
    if (schedule.end_time_trigger === 'sun') {
        const eventName = schedule.end_sun_event === 'sunrise' ? '☀️' : '🌙';
        const offset = schedule.end_sun_offset?.replace(/^[+]/, '') || '';
        displayTime = `${eventName} ${offset && offset !== '00:00' ? ` (${offset})` : ''}`;
    } else {
        displayTime = formatTime(schedule.end_time);
    }
    return displayTime;
  }, [schedule]);

  const actionSummary = useMemo(() => {
    const primary = getFriendlyActionName(schedule.service);
    const count = schedule.additional_actions?.length || 0;
    if (count > 0) return `${primary} (+${count} more)`;
    return primary;
  }, [schedule.service, schedule.additional_actions]);

  const lastTraceIndicator = useMemo(() => {
      if (!schedule.last_trace_status) return null;
      const timeStr = schedule.last_trace_time ? new Date(schedule.last_trace_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      const colorMap: Record<string, string> = {
          success: '#10B981',
          deferred: '#F59E0B',
          error: '#EF4444',
          skipped: '#64748B'
      };
      const dotColor = colorMap[schedule.last_trace_status] || '#38BDF8';
      return (
          <Tooltip content={`Last trace: ${schedule.last_trace_status.toUpperCase()} at ${timeStr} (Click 'Traces' to inspect)`}>
              <span
                  onClick={() => onViewTraces && onViewTraces(schedule)}
                  style={{
                      display: 'inline-block',
                      width: '9px',
                      height: '9px',
                      borderRadius: '50%',
                      backgroundColor: dotColor,
                      cursor: 'pointer'
                  }}
              />
          </Tooltip>
      );
  }, [schedule, onViewTraces]);

  const cardStyle: CSSProperties = {
      borderLeft: `3px solid ${ missingEntities.length > 0 ? 'var(--pf-v5-global--warning-color--100)' : schedule.enabled ? 'var(--pf-v5-global--info-color--100)' : 'transparent' }`,
      height: '100%'
  };

  const truncateStyle: CSSProperties = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
  
  const formatDate = (dateStr?: string) => {
      if (!dateStr) return 'N/A';
      try { const [year, month, day] = dateStr.split('-'); return new Date(Number(year), Number(month) - 1, Number(day)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      } catch { return dateStr; }
  };

  const isChooseMode = Boolean(schedule.use_choose_mode && schedule.choose_options);
  const isTimeTrigger = schedule.trigger_time_active || schedule.trigger_sun_active;
  const isEventTrigger = schedule.trigger_device_active || schedule.trigger_custom_active;
  const guardCount = schedule.entity_guards?.length || 0;

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.7 : 1,
        position: 'relative',
        zIndex: isDragging ? 9999 : 'auto',
        touchAction: 'pan-y', // Allows natural vertical scrolling on mobile touch screens
        height: '100%'
      }}
      {...attributes}
      {...listeners}
    >
        <Card isFlat style={cardStyle} className="schedule-card">
          <CardHeader>
              <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsXs' }} style={{ width: '100%' }} flexWrap={{ default: 'nowrap' }}>
                  <FlexItem style={{ color: 'var(--pf-v5-global--Color--200)', cursor: isDragging ? 'grabbing' : 'grab', display: 'inline-flex', alignItems: 'center' }}>
                      <GripVerticalIcon />
                  </FlexItem>
                  <FlexItem><Tooltip content={schedule.domain || 'Unknown Domain'}><DomainIcon style={{ color: domainDisplay.color, opacity: schedule.enabled ? 1 : 0.4 }} aria-hidden="true" /></Tooltip></FlexItem>
                  <FlexItem grow={{ default: 'grow' }} style={{ minWidth: 0 }}>
                      <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsXs' }} flexWrap={{ default: 'wrap' }}>
                          <FlexItem><Text component="h2" style={{ fontWeight: 'var(--pf-v5-global--FontWeight--bold)' }}><Truncate content={schedule.name || 'Unnamed Schedule'} /></Text></FlexItem>
                          {lastTraceIndicator && <FlexItem>{lastTraceIndicator}</FlexItem>}
                          {schedule.category && (
                              <FlexItem><Label isCompact color="purple" icon={<TagIcon />}>{schedule.category}</Label></FlexItem>
                          )}
                          {isChooseMode && (
                              <FlexItem>
                                  <Popover
                                      headerContent={<div>Choose Mode Branches ({schedule.choose_options?.length})</div>}
                                      bodyContent={
                                          <ul style={{ margin: 0, paddingLeft: '1rem', fontSize: '12px' }}>
                                              {(schedule.choose_options || []).map(opt => (
                                                  <li key={opt.id} style={{ marginBottom: '4px' }}>
                                                      <b>{opt.name}</b>: {opt.sun_event ? `${opt.sun_event} (${opt.sun_offset || '0m'})` : opt.start_time}
                                                      {opt.service ? ` → [Action: ${opt.service}]` : ''}
                                                      {opt.enable_otherwise ? ` → Fallback ${opt.otherwise_time}` : ''}
                                                      {` (${opt.entities?.length || 0} entities)`}
                                                  </li>
                                              ))}
                                          </ul>
                                      }
                                  >
                                      <Label isCompact color="cyan" icon={<CodeBranchIcon />} style={{ cursor: 'pointer' }}>
                                          Choose ({schedule.choose_options?.length})
                                      </Label>
                                  </Popover>
                              </FlexItem>
                          )}
                          
                          {/* Live Safety Guard Status Badge */}
                          {guardCount > 0 && (
                              <FlexItem>
                                  {blockedGuards.length > 0 ? (
                                      <Tooltip content={`Safety guard engaged! Blocked by: ${blockedGuards.map(g => g.guard_sensor).join(', ')}`}>
                                          <Label isCompact color="red" icon={<ShieldAltIcon />}>
                                              Blocked ({blockedGuards.length})
                                          </Label>
                                      </Tooltip>
                                  ) : (
                                      <Tooltip content={`${guardCount} safety sensor interlock(s) clear & armed`}>
                                          <Label isCompact color="gold" icon={<ShieldAltIcon />}>{guardCount}</Label>
                                      </Tooltip>
                                  )}
                              </FlexItem>
                          )}

                          {schedule.ai_config?.enabled && (
                              <FlexItem><Label isCompact color="blue">🤖 AI</Label></FlexItem>
                          )}
                          {schedule.notification_config?.enabled && (
                              <FlexItem><Label isCompact color="gold" icon={<BellIcon />}>Notify</Label></FlexItem>
                          )}
                      </Flex>
                  </FlexItem>
                  <FlexItem><Tooltip content={schedule.enabled ? "Schedule is enabled" : "Schedule is disabled"}><Switch id={`toggle-${schedule.id}`} aria-label={`Toggle schedule ${schedule.name}`} isChecked={schedule.enabled} onChange={handleToggleChange} /></Tooltip></FlexItem>
                  <FlexItem>
                       <Dropdown isOpen={isKebabOpen} onSelect={() => setIsKebabOpen(false)} onOpenChange={(isOpen) => setIsKebabOpen(isOpen)} popperProps={{ position: 'right' }} toggle={toggleRef => ( <MenuToggle ref={toggleRef} onClick={() => setIsKebabOpen(!isKebabOpen)} variant="plain" aria-label="Schedule actions"><EllipsisVIcon /></MenuToggle> )} isPlain>
                           <DropdownList>
                              {onViewTraces && (
                                  <DropdownItem key="traces" icon={<SearchIcon />} onClick={() => onViewTraces(schedule)}>View Execution Traces</DropdownItem>
                              )}
                              <DropdownItem key="duplicate" onClick={() => onDuplicate(schedule)}>Duplicate</DropdownItem>
                              {onExportSingle && (
                                  <DropdownItem key="export" icon={<DownloadIcon />} onClick={() => onExportSingle(schedule)}>Export JSON</DropdownItem>
                              )}
                              <DropdownItem key="delete" onClick={() => onDelete(schedule.id)}>Delete</DropdownItem>
                          </DropdownList>
                      </Dropdown>
                  </FlexItem>
              </Flex>
          </CardHeader>
          
          <CardBody style={{ fontSize: 'var(--pf-v5-global--FontSize--sm)' }}>
              <Grid hasGutter>
                  
                  {isChooseMode && (
                      <GridItem span={6}>
                          <InfoStack icon={<ClockIcon />} label="Next Action">
                              <span style={{ fontWeight: 'bold' }}>{timeRemaining}</span>
                          </InfoStack>
                      </GridItem>
                  )}

                  {isChooseMode && (
                      <GridItem span={6}>
                          <InfoStack icon={<PowerOffIcon />} label="End Action">
                              <span style={truncateStyle}>{endTimeInfo || 'None'}</span>
                          </InfoStack>
                      </GridItem>
                  )}

                  {!isChooseMode && isTimeTrigger && (
                      <GridItem span={6}>
                          <InfoStack icon={<ClockIcon />} label="Next Run">
                              <Tooltip content={`Scheduled for: ${startTimeInfo.display}`}>
                                  <span style={{ fontWeight: 'bold' }}>{timeRemaining}</span>
                              </Tooltip>
                          </InfoStack>
                      </GridItem>
                  )}

                  {!isChooseMode && isEventTrigger && !isTimeTrigger && (
                      <GridItem span={6}>
                          <InfoStack icon={<BoltIcon />} label="Event Trigger">
                              <span style={{ fontWeight: 'bold', ...truncateStyle }}>
                                  {schedule.trigger_device_active ? `${schedule.device_triggers?.length || 0} Device(s)` : schedule.event_type}
                              </span>
                          </InfoStack>
                      </GridItem>
                  )}

                  {!isChooseMode && (
                      <GridItem span={6}>
                          <InfoStack icon={<PowerOffIcon />} label="End Action">
                              <span style={truncateStyle}>{endTimeInfo || 'None'}</span>
                          </InfoStack>
                      </GridItem>
                  )}
                  
                  <GridItem span={6} className="pf-v5-u-mt-md"><InfoStack icon={<CogIcon />} label="Action">{actionSummary}</InfoStack></GridItem>
                  <GridItem span={6} className="pf-v5-u-mt-md">
                      <InfoStack icon={<CubesIcon />} label="Entities">
                          {friendlyEntityNames.length > 1 ? (
                              <Popover aria-label="Entity list popover" headerContent={<div>{friendlyEntityNames.length} Entities</div>} bodyContent={<ul style={{ margin: 0, padding: '0 1rem' }}>{friendlyEntityNames.map(name => <li key={name}>{name}</li>)}</ul>}>
                                  <Button variant="link" isInline>{friendlyEntityNames.length} entities</Button>
                              </Popover>
                          ) : ( <span style={truncateStyle}>{friendlyEntityNames[0] || 'N/A'}</span> )}
                      </InfoStack>
                  </GridItem>
                  
                  <GridItem span={12} className="pf-v5-u-mt-md">
                       <InfoStack icon={<CalendarIcon />} label="Days"><Flex spaceItems={{ default: 'spaceItemsXs' }} display={{ default: 'inlineFlex'}} flexWrap={{ default: 'wrap' }}>{displayDays.map(day => (<FlexItem key={day}><Label isCompact color="blue">{day}</Label></FlexItem>))}</Flex></InfoStack>
                  </GridItem>

                  {schedule.enable_date_range && ( <GridItem span={12} className="pf-v5-u-mt-md"><InfoStack icon={<CalendarIcon />} label="Range"><Text component="small">{formatDate(schedule.start_date)} to {formatDate(schedule.end_date)}</Text></InfoStack></GridItem>)}
              </Grid>
          </CardBody>
          
          <CardFooter>
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                <Flex spaceItems={{ default: 'spaceItemsMd' }}>
                    <FlexItem><Button variant="link" isInline onClick={() => onEdit(schedule)}>Edit</Button></FlexItem>
                    {onViewTraces && (
                        <FlexItem>
                            <Button variant="link" isInline icon={<SearchIcon />} onClick={() => onViewTraces(schedule)}>
                                Traces
                            </Button>
                        </FlexItem>
                    )}
                </Flex>

                {missingEntities.length > 0 && (
                    <FlexItem>
                        <Tooltip content={
                            <div>
                                <b>Schedule Broken</b>
                                <div style={{ fontSize: '11px', marginTop: '4px' }}>The following entities do not exist on this Home Assistant instance:</div>
                                <ul style={{ paddingLeft: '1rem', margin: '4px 0 0 0', fontSize: '11px' }}>{missingEntities.map(m => <li key={m}>{m}</li>)}</ul>
                            </div>
                        }>
                            <Label color="orange" isCompact icon={<ExclamationTriangleIcon />}>Missing Device ({missingEntities.length})</Label>
                        </Tooltip>
                    </FlexItem>
                )}

                <FlexItem>
                    <Dropdown 
                        isOpen={isRunMenuOpen} 
                        onSelect={() => setIsRunMenuOpen(false)} 
                        onOpenChange={(isOpen) => setIsRunMenuOpen(isOpen)} 
                        popperProps={{ position: 'right' }} 
                        toggle={toggleRef => ( 
                            <Tooltip content="Run manual actions">
                                <MenuToggle ref={toggleRef} variant="plain" aria-label="Run actions menu" onClick={() => setIsRunMenuOpen(!isRunMenuOpen)} isDisabled={!schedule.enabled}>
                                    <span style={{ color: 'var(--pf-v5-global--link--Color)' }}>Actions</span>
                                </MenuToggle>
                            </Tooltip> 
                        )}
                    >
                        <DropdownList>
                            <DropdownItem key="run-start" onClick={() => onRunNow(schedule.id)}>Run Start Action</DropdownItem>
                            {(schedule.enable_end_time || (schedule.auto_off_delay && schedule.auto_off_delay > 0) || (schedule.use_choose_mode && schedule.choose_options?.some(o => o.enable_end_time))) && (
                                <DropdownItem key="run-end" onClick={() => onRunEnd(schedule.id)}>Run End Action</DropdownItem>
                            )}
                            {schedule.use_choose_mode && schedule.choose_options && schedule.choose_options.length > 0 && onRunBranch && (
                                <>
                                    <Divider component="li" />
                                    {schedule.choose_options.map(opt => (
                                        <DropdownItem key={`branch-${opt.id}`} onClick={() => onRunBranch(schedule.id, opt.id)}>
                                            Run Branch: {opt.name}
                                        </DropdownItem>
                                    ))}
                                </>
                            )}
                        </DropdownList>
                    </Dropdown>
                </FlexItem>
            </Flex>
          </CardFooter>
        </Card>
    </div>
  );
};

export default ScheduleCard;