// frontend/src/components/TraceViewerModal.tsx
import React, { useState, useEffect } from 'react';
import {
    Modal, ModalVariant, Button, Flex, FlexItem, Label, Text,
    Spinner, Bullseye, Alert, Tooltip, Divider, Card, CardBody
} from '@patternfly/react-core';
import {
    RedoIcon, TrashIcon, ExpandIcon, CompressIcon,
    CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon, InfoCircleIcon
} from '@patternfly/react-icons';
import { Schedule, TraceRunItem, TraceStepItem } from '../types';
import { fetchScheduleTraces, clearScheduleTraces } from '../api';

interface TraceViewerModalProps {
    isOpen: boolean;
    onClose: () => void;
    schedule: Schedule | null;
}

const getStatusLabel = (status: TraceRunItem['status']) => {
    switch (status) {
        case 'success':
            return <Label isCompact color="green" icon={<CheckCircleIcon />}>Executed</Label>;
        case 'deferred':
            return <Label isCompact color="gold" icon={<ExclamationTriangleIcon />}>Deferred (Guard)</Label>;
        case 'skipped':
            return <Label isCompact color="grey" icon={<InfoCircleIcon />}>Skipped (Condition)</Label>;
        case 'error':
            return <Label isCompact color="red" icon={<ExclamationCircleIcon />}>Error</Label>;
        default:
            return <Label isCompact color="blue">{status}</Label>;
    }
};

const getStepColorAndIcon = (status: TraceStepItem['status']) => {
    switch (status) {
        case 'pass':
            return { color: '#10B981', icon: '✅', badge: 'green' as const };
        case 'fail':
            return { color: '#EF4444', icon: '❌', badge: 'red' as const };
        case 'warn':
            return { color: '#F59E0B', icon: '⚠️', badge: 'gold' as const };
        case 'error':
            return { color: '#EF4444', icon: '🚨', badge: 'red' as const };
        default:
            return { color: '#38BDF8', icon: 'ℹ️', badge: 'blue' as const };
    }
};

const TraceViewerModal: React.FC<TraceViewerModalProps> = ({ isOpen, onClose, schedule }) => {
    const [traces, setTraces] = useState<TraceRunItem[]>([]);
    const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isMaximized, setIsMaximized] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const loadTraces = async () => {
        if (!schedule) return;
        setIsLoading(true);
        setError(null);
        try {
            const data = await fetchScheduleTraces(schedule.id);
            setTraces(data);
            if (data.length > 0 && (!selectedTraceId || !data.some(t => t.id === selectedTraceId))) {
                setSelectedTraceId(data[0].id);
            }
        } catch (err: any) {
            setError(err.message || 'Failed to load execution traces.');
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        if (isOpen && schedule) {
            setSelectedTraceId(null);
            loadTraces();
        }
    }, [isOpen, schedule]);

    const handleClear = async () => {
        if (!schedule) return;
        try {
            await clearScheduleTraces(schedule.id);
            setTraces([]);
            setSelectedTraceId(null);
        } catch (err: any) {
            setError(err.message || 'Failed to clear traces.');
        }
    };

    const selectedTrace = traces.find(t => t.id === selectedTraceId) || traces[0] || null;

    return (
        <Modal
            variant={ModalVariant.large}
            width={isMaximized ? '96vw' : '88vw'}
            title={`🔍 Execution Traces: ${schedule?.name || ''}`}
            isOpen={isOpen}
            onClose={onClose}
            actions={[
                <Button key="close" variant="primary" onClick={onClose}>Close</Button>
            ]}
        >
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-md">
                <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                    <FlexItem>
                        <Button variant="secondary" size="sm" icon={<RedoIcon />} onClick={loadTraces} isLoading={isLoading}>
                            Refresh Traces
                        </Button>
                    </FlexItem>
                    {traces.length > 0 && (
                        <FlexItem>
                            <Button variant="secondary" isDanger size="sm" icon={<TrashIcon />} onClick={handleClear}>
                                Clear History
                            </Button>
                        </FlexItem>
                    )}
                </Flex>
                <FlexItem>
                    <Tooltip content={isMaximized ? 'Restore size' : 'Maximize window'}>
                        <Button variant="plain" onClick={() => setIsMaximized(!isMaximized)}>
                            {isMaximized ? <CompressIcon /> : <ExpandIcon />}
                        </Button>
                    </Tooltip>
                </FlexItem>
            </Flex>

            {error && <Alert variant="danger" isInline title={error} className="pf-v5-u-mb-md" />}

            {isLoading && traces.length === 0 ? (
                <Bullseye style={{ height: '300px' }}><Spinner size="xl" /></Bullseye>
            ) : traces.length === 0 ? (
                <Alert variant="info" isInline title="No execution traces recorded yet">
                    Traces are recorded automatically whenever this schedule is evaluated at its trigger time, triggered by a device event, or run manually via the card menu.
                </Alert>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '310px 1fr', gap: '1rem', height: isMaximized ? 'calc(85vh - 180px)' : '62vh' }}>
                    {/* LEFT PANEL: RUN TIMELINE LIST */}
                    <div style={{ borderRight: '1px solid var(--pf-v5-global--BorderColor--100)', overflowY: 'auto', paddingRight: '0.5rem' }}>
                        <Text component="small" style={{ fontWeight: 'bold', display: 'block', marginBottom: '8px', color: 'var(--pf-v5-global--Color--200)' }}>
                            RECENT RUNS ({traces.length})
                        </Text>
                        {traces.map((tr) => {
                            const isSelected = selectedTrace?.id === tr.id;
                            const localDate = new Date(tr.timestamp).toLocaleString('en-NZ', {
                                day: '2-digit',
                                month: '2-digit',
                                year: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                                hour12: true
                            });
                            return (
                                <div
                                    key={tr.id}
                                    onClick={() => setSelectedTraceId(tr.id)}
                                    style={{
                                        padding: '10px',
                                        marginBottom: '8px',
                                        borderRadius: '6px',
                                        cursor: 'pointer',
                                        border: isSelected ? '1px solid var(--pf-v5-global--info-color--100)' : '1px solid var(--pf-v5-global--BorderColor--100)',
                                        backgroundColor: isSelected ? 'rgba(56, 189, 248, 0.12)' : 'transparent'
                                    }}
                                >
                                    <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                        <FlexItem>{getStatusLabel(tr.status)}</FlexItem>
                                        <FlexItem><span style={{ fontSize: '11px', color: 'var(--pf-v5-global--Color--200)' }}>{tr.duration_ms}ms</span></FlexItem>
                                    </Flex>
                                    <div style={{ fontSize: '12px', fontWeight: 'bold', marginTop: '6px' }}>{localDate}</div>
                                    <div style={{ fontSize: '11px', color: 'var(--pf-v5-global--Color--200)', marginTop: '2px' }}>
                                        {tr.trigger_description || tr.trigger_type}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* RIGHT PANEL: STEP-BY-STEP FLOW & PAYLOAD INSPECTOR */}
                    <div style={{ overflowY: 'auto', paddingLeft: '0.5rem' }}>
                        {selectedTrace && (
                            <>
                                <Card isFlat style={{ marginBottom: '1rem', backgroundColor: '#1E293B' }}>
                                    <CardBody>
                                        <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                            <FlexItem>
                                                <Text component="h3" style={{ fontWeight: 'bold', color: '#F8FAFC' }}>
                                                    {selectedTrace.summary || selectedTrace.trigger_description}
                                                </Text>
                                                <div style={{ fontSize: '12px', color: '#94A3B8', marginTop: '4px' }}>
                                                    Trigger: <b>{selectedTrace.trigger_type}</b> &bull; Action: <b>{selectedTrace.which.toUpperCase()}</b> &bull; Total Duration: <b>{selectedTrace.duration_ms}ms</b>
                                                </div>
                                            </FlexItem>
                                            <FlexItem>{getStatusLabel(selectedTrace.status)}</FlexItem>
                                        </Flex>

                                        {selectedTrace.variables && Object.keys(selectedTrace.variables).length > 0 && (
                                            <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px solid #334155', fontSize: '12px', color: '#E2E8F0' }}>
                                                <b>Captured Run Variables:</b>
                                                <pre style={{ margin: '4px 0 0 0', padding: '6px', backgroundColor: '#0F172A', borderRadius: '4px', fontSize: '11px', whiteSpace: 'pre-wrap' }}>
                                                    {JSON.stringify(selectedTrace.variables, null, 2)}
                                                </pre>
                                            </div>
                                        )}
                                    </CardBody>
                                </Card>

                                <Text component="small" style={{ fontWeight: 'bold', display: 'block', marginBottom: '8px', color: 'var(--pf-v5-global--Color--200)' }}>
                                    STEP-BY-STEP EXECUTION TIMELINE ({selectedTrace.steps.length} steps)
                                </Text>

                                {selectedTrace.steps.map((step, idx) => {
                                    const meta = getStepColorAndIcon(step.status);
                                    return (
                                        <div
                                            key={idx}
                                            style={{
                                                borderLeft: `3px solid ${meta.color}`,
                                                paddingLeft: '12px',
                                                marginBottom: '12px',
                                                paddingBottom: '8px',
                                                borderBottom: '1px solid var(--pf-v5-global--BorderColor--100)'
                                            }}
                                        >
                                            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }}>
                                                <FlexItem>
                                                    <span style={{ marginRight: '6px' }}>{meta.icon}</span>
                                                    <b>{idx + 1}. {step.step}</b>
                                                </FlexItem>
                                                <FlexItem>
                                                    <Label isCompact color={meta.badge}>+{step.elapsed_ms}ms</Label>
                                                </FlexItem>
                                            </Flex>
                                            {step.detail && (
                                                <div style={{ fontSize: '12px', marginTop: '4px', color: 'var(--pf-v5-global--Color--100)' }}>
                                                    {step.detail}
                                                </div>
                                            )}
                                            {step.data && (
                                                <pre style={{
                                                    marginTop: '6px',
                                                    padding: '8px',
                                                    backgroundColor: '#0F172A',
                                                    color: '#38BDF8',
                                                    borderRadius: '4px',
                                                    fontSize: '11px',
                                                    whiteSpace: 'pre-wrap',
                                                    wordBreak: 'break-all'
                                                }}>
                                                    {JSON.stringify(step.data, null, 2)}
                                                </pre>
                                            )}
                                        </div>
                                    );
                                })}
                            </>
                        )}
                    </div>
                </div>
            )}
            <Divider className="pf-v5-u-mt-md" />
        </Modal>
    );
};

export default TraceViewerModal;