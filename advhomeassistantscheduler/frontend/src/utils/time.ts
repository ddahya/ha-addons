// scheduler_unified/frontend/src/utils/time.ts
import { Schedule, SunTimesData } from '../types';

// formatTime function (restored)
export function formatTime(time24?: string): string {
    if (!time24) return 'N/A';
    try {
        const [hoursStr, minutesStr] = time24.split(':');
        const hours = parseInt(hoursStr, 10);
        const minutes = parseInt(minutesStr, 10);
        if (isNaN(hours) || isNaN(minutes)) return time24;
        const ampm = hours >= 12 ? 'PM' : 'AM';
        const hours12 = hours % 12 || 12;
        return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${ampm}`;
    } catch (e) {
        console.error("Error formatting time:", time24, e);
        return time24;
    }
}

// calculateSunTimeDisplay function (restored with icon fix)
export const calculateSunTimeDisplay = (schedule: Schedule, sunTimes: SunTimesData | null): { display: string, tooltip?: string } => {
    if (!schedule.sun_event || !sunTimes) {
        return { display: formatTime(schedule.start_time) };
    }
    const eventTimeUTC = schedule.sun_event === 'sunrise' ? sunTimes.sunrise_utc : sunTimes.sunset_utc;
    if (!eventTimeUTC) {
        const eventNameFallback = schedule.sun_event.charAt(0).toUpperCase() + schedule.sun_event.slice(1);
        return { display: `${eventNameFallback} (Time Unavailable)` };
    }
    try {
        const eventDate = new Date(eventTimeUTC);
        let offsetMilliseconds = 0;
        if (schedule.sun_offset) {
            const sign = schedule.sun_offset.startsWith('-') ? -1 : 1;
            const offsetStr = schedule.sun_offset.replace(/^[+-]/, '');
            const [hours = 0, minutes = 0] = offsetStr.split(':').map(Number);
            offsetMilliseconds = sign * ((hours * 60 * 60 * 1000) + (minutes * 60 * 1000));
        }
        const triggerDate = new Date(eventDate.getTime() + offsetMilliseconds);
        const localHours = triggerDate.getHours().toString().padStart(2, '0');
        const localMinutes = triggerDate.getMinutes().toString().padStart(2, '0');
        const localTime = `${localHours}:${localMinutes}`;
        
        const eventName = schedule.sun_event === 'sunrise' ? '☀️' : '🌙';
        const offsetDisplay = schedule.sun_offset && schedule.sun_offset !== '+00:00' && schedule.sun_offset !== '-00:00' ? ` ${schedule.sun_offset}` : '';
        return {
            display: `${eventName}${offsetDisplay}`,
            tooltip: `Calculated: ~${formatTime(localTime)} (Your Local Time)`
        };
    } catch (error) {
        console.error("Error calculating sun time:", error);
        const eventNameFallback = schedule.sun_event.charAt(0).toUpperCase() + schedule.sun_event.slice(1);
        return { display: `${eventNameFallback} (Error)` };
    }
};

// formatDays function (restored)
export const formatDays = (daysArray: string[]): string[] => {
    if (!daysArray || daysArray.length === 0) return ['Never'];
    const daysMap: { [key: string]: string } = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
    const dayList = daysArray.map(d => daysMap[d.trim().toLowerCase()]).filter(Boolean);
    if (dayList.length === 7) return ['Daily'];
    const daySet = new Set(daysArray.map(d => d.trim().toLowerCase()));
    if (daySet.size === 5 && ['mon', 'tue', 'wed', 'thu', 'fri'].every(d => daySet.has(d))) return ['Weekdays'];
    if (daySet.size === 2 && ['sat', 'sun'].every(d => daySet.has(d))) return ['Weekends'];
    return dayList.length > 0 ? dayList : ['Never'];
};