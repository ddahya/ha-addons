// src/components/ScheduleList.tsx
import React from 'react';
import { Gallery, Accordion, AccordionItem, AccordionToggle, AccordionContent } from '@patternfly/react-core';
import ScheduleCard from './ScheduleCard';
import { Schedule, SunTimesData, Entity } from '../types';

import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, rectSortingStrategy } from '@dnd-kit/sortable';

interface ScheduleListProps {
  schedules: Schedule[] | Record<string, Schedule[]>;
  allEntities: Entity[];
  onReorder: (schedules: Schedule[]) => void;
  onRunNow: (id: string) => void;
  onRunEnd: (id: string) => void;
  onRunBranch?: (id: string, branchId: string) => void;
  onClearOverride?: (id: string) => void;
  onEdit: (schedule: Schedule) => void;
  onDelete: (id: string) => void;
  onToggle: (id: string, currentEnabledState: boolean) => void;
  onDuplicate: (schedule: Schedule) => void;
  onViewTraces?: (schedule: Schedule) => void;
  onExportSingle?: (schedule: Schedule) => void;
  sunTimes: SunTimesData | null;
}

const ScheduleList: React.FC<ScheduleListProps> = ({ schedules, allEntities, onReorder, ...cardProps }) => {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 10 } }));
  const [expanded, setExpanded] = React.useState<string[]>([]);

  if (!schedules || Object.keys(schedules).length === 0) {
    return null;
  }

  const handleDragEnd = (event: DragEndEvent, flatSchedules: Schedule[]) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
        const oldIndex = flatSchedules.findIndex((s) => s.id === active.id);
        const newIndex = flatSchedules.findIndex((s) => s.id === over.id);
        if (oldIndex !== -1 && newIndex !== -1) {
            onReorder(arrayMove(flatSchedules, oldIndex, newIndex));
        }
    }
  };

  const onToggle = (id: string) => {
    const index = expanded.indexOf(id);
    const newExpanded = index >= 0 ? [...expanded.slice(0, index), ...expanded.slice(index + 1, expanded.length)] : [...expanded, id];
    setExpanded(newExpanded);
  };
  
  // RENDER GROUPED VIEW (ACCORDION)
  if (!Array.isArray(schedules)) {
    const sortedGroupKeys = Object.keys(schedules).sort();
    return (
        <Accordion asDefinitionList>
            {sortedGroupKeys.map((groupKey) => (
                <AccordionItem key={groupKey}>
                    <AccordionToggle
                        onClick={() => onToggle(groupKey)}
                        isExpanded={expanded.includes(groupKey)}
                        id={groupKey}
                    >
                        {allEntities.find(e => e.entity_id === groupKey)?.attributes?.friendly_name || groupKey} ({schedules[groupKey].length})
                    </AccordionToggle>
                    <AccordionContent id={`content-${groupKey}`} isHidden={!expanded.includes(groupKey)}>
                        <Gallery hasGutter minWidths={{ default: '100%', md: '48%', lg: '32%', xl: '24%' }}>
                            {schedules[groupKey].map((schedule) => (
                                <ScheduleCard key={schedule.id} schedule={schedule} allEntities={allEntities} {...cardProps} />
                            ))}
                        </Gallery>
                    </AccordionContent>
                </AccordionItem>
            ))}
        </Accordion>
    );
  }

  // RENDER FLAT VIEW (GALLERY with DND)
  if (schedules.length === 0) return null;
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(e) => handleDragEnd(e, schedules)}>
        <SortableContext items={schedules.map(s => s.id)} strategy={rectSortingStrategy}>
            <Gallery hasGutter minWidths={{ default: '100%', md: '48%', lg: '32%', xl: '24%' }}>
              {schedules.map((schedule) => (
                <ScheduleCard key={schedule.id} schedule={schedule} allEntities={allEntities} {...cardProps} />
              ))}
            </Gallery>
        </SortableContext>
    </DndContext>
  );
};

export default ScheduleList;