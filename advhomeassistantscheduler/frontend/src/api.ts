// /addons/scheduler_unified/frontend/src/api.ts
import {
    Schedule, Entity, SunTimesData, HaServicesCatalog, TraceRunItem,
    HomeSettings, HomeSettingsResponse, PvCalibrationResult, SafetyOverviewResponse
} from './types';

const API_BASE = 'api';

export async function fetchSchedules(): Promise<Schedule[]> {
    const response = await fetch(`${API_BASE}/schedules`);
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function fetchEntities(domain?: string): Promise<Entity[]> {
    const response = await fetch(`${API_BASE}/entities`);
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    const entities: Entity[] = await response.json();
    if (domain && domain !== 'system' && domain !== 'all') {
        return entities.filter((entity) => entity.entity_id.startsWith(domain + '.'));
    }
    return entities;
}

export async function fetchEntityDetails(entityId: string): Promise<Entity | null> {
    const response = await fetch(`${API_BASE}/entities/${encodeURIComponent(entityId)}`);
    if (response.status === 404) { return null; }
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function fetchHaServicesCatalog(): Promise<HaServicesCatalog> {
    const response = await fetch(`${API_BASE}/ha_services`);
    if (!response.ok) {
        return { domains: {}, notify_services: [] };
    }
    return await response.json();
}

export async function fetchScheduleTraces(scheduleId: string): Promise<TraceRunItem[]> {
    const response = await fetch(`${API_BASE}/schedules/${scheduleId}/traces`);
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function clearScheduleTraces(scheduleId: string): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/${scheduleId}/traces`, { method: 'DELETE' });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function clearManualOverride(id: string): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/${id}/clear_override`, { method: 'POST' });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function saveSchedule(scheduleData: Omit<Schedule, 'id' | 'enabled'>, id?: string): Promise<any> {
    const method = id ? 'PUT' : 'POST';
    const url = id ? `${API_BASE}/schedules/${id}` : `${API_BASE}/schedules`;
    const response = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scheduleData),
    });
    if (!response.ok) {
        const errorData = await response.json().catch(() => ({ message: 'Unknown error saving schedule' }));
        throw new Error(errorData.message || `HTTP error! status: ${response.status}`);
    }
    return await response.json();
}

export async function saveScheduleOrder(orderedIds: string[]): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(orderedIds),
    });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function deleteSchedule(id: string): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/${id}`, { method: 'DELETE' });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function toggleSchedule(id: string): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/${id}/toggle`, { method: 'POST' });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function toggleCategory(category: string, enabled: boolean): Promise<any> {
    const response = await fetch(`${API_BASE}/categories/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, enabled }),
    });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function fetchSunTimes(date: string): Promise<SunTimesData> {
    const response = await fetch(`${API_BASE}/sun/${date}`);
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function runScheduleNow(id: string): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/${id}/run`, { method: 'POST' });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function runScheduleEndNow(id: string): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/${id}/run_end`, { method: 'POST' });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function runScheduleBranchNow(id: string, branchId: string): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/${id}/run_branch/${branchId}`, { method: 'POST' });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function downloadSingleSchedule(id: string, filename?: string): Promise<void> {
    const response = await fetch(`${API_BASE}/schedules/${id}/export`);
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || `${id}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
}

export async function fetchAvailableEvents(): Promise<string[]> {
    const response = await fetch(`${API_BASE}/events/available`);
    if (!response.ok) throw new Error("Failed to fetch available events");
    return await response.json();
}

export async function listenToEvent(eventType: string): Promise<any> {
    const response = await fetch(`${API_BASE}/events/listen`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_type: eventType })
    });
    if (!response.ok) throw new Error("Failed to subscribe to event");
    return await response.json();
}

export async function pollEvents(eventType: string, lastId?: string): Promise<any[]> {
    let url = `${API_BASE}/events/poll/${eventType}`;
    if (lastId) url += `?last_id=${lastId}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error("Failed to poll events");
    return await response.json();
}

export async function fetchSystemLogs(): Promise<any[]> {
    const response = await fetch(`${API_BASE}/logs`);
    if (!response.ok) throw new Error("Failed to fetch logs");
    return await response.json();
}

export async function importSchedules(schedulesData: object, overwrite: boolean): Promise<any> {
    const response = await fetch(`${API_BASE}/schedules/import?overwrite=${overwrite}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(schedulesData),
    });
    if (!response.ok) throw new Error("Failed to import schedules");
    return await response.json();
}

export async function reloadSchedulesFromDisk(): Promise<{ message: string; count: number }> {
    const response = await fetch(`${API_BASE}/schedules/reload`, { method: 'POST' });
    if (!response.ok) {
        const err = await response.json().catch(() => ({ message: 'Failed to reload schedules' }));
        throw new Error(err.message || `HTTP error! status: ${response.status}`);
    }
    return await response.json();
}

export async function restartAddon(): Promise<{ message: string }> {
    const response = await fetch(`${API_BASE}/app/restart`, { method: 'POST' });
    if (!response.ok) {
        const err = await response.json().catch(() => ({ message: 'Failed to restart add-on' }));
        throw new Error(err.message || `HTTP error! status: ${response.status}`);
    }
    return await response.json();
}

export async function fetchHomeSettings(): Promise<HomeSettingsResponse> {
    const response = await fetch(`${API_BASE}/home-settings`);
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function saveHomeSettings(settings: HomeSettings): Promise<HomeSettingsResponse> {
    const response = await fetch(`${API_BASE}/home-settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
    });
    if (!response.ok) {
        const err = await response.json().catch(() => ({ message: 'Failed to save home settings' }));
        throw new Error(err.message || `HTTP error! status: ${response.status}`);
    }
    return await response.json();
}

export async function calibratePvFromHistory(params: {
    inverter_power_entity: string;
    days?: number;
    min_elevation_deg?: number;
    elevation_exponent?: number;
}): Promise<PvCalibrationResult> {
    const response = await fetch(`${API_BASE}/home-settings/pv-calibrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
    });
    const data = await response.json().catch(() => ({ ok: false, message: 'Calibration failed' }));
    if (!response.ok) {
        throw new Error(data.message || `HTTP error! status: ${response.status}`);
    }
    return data;
}

export async function fetchSafetyOverview(): Promise<SafetyOverviewResponse> {
    const response = await fetch(`${API_BASE}/safety/overview`);
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export async function clearDeferredGuard(entityId: string): Promise<{ message: string }> {
    const response = await fetch(`${API_BASE}/safety/deferred-guard/${encodeURIComponent(entityId)}`, {
        method: 'DELETE',
    });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}

export function getHouseImageUrl(version?: string | number): string {
    return `${API_BASE}/home-settings/house-image${version ? `?v=${version}` : ''}`;
}

export async function uploadHouseImage(file: File): Promise<HomeSettingsResponse> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetch(`${API_BASE}/home-settings/house-image`, {
        method: 'POST',
        body: formData,
    });
    const data = await response.json().catch(() => ({ message: 'Failed to upload image' }));
    if (!response.ok) {
        throw new Error(data.message || `HTTP error! status: ${response.status}`);
    }
    return data;
}

export async function deleteHouseImage(): Promise<HomeSettingsResponse> {
    const response = await fetch(`${API_BASE}/home-settings/house-image`, {
        method: 'DELETE',
    });
    if (!response.ok) { throw new Error(`HTTP error! status: ${response.status}`); }
    return await response.json();
}