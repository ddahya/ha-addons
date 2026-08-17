// frontend/src/components/LogViewerModal.tsx
import React, { useState, useEffect } from 'react';
import { Modal, ModalVariant, Button, Flex, FlexItem, Tooltip } from '@patternfly/react-core';
import { ExpandIcon, CompressIcon, RedoIcon } from '@patternfly/react-icons';
import { fetchSystemLogs } from '../api';

interface LogViewerModalProps {
    isOpen: boolean;
    onClose: () => void;
}

const LogViewerModal: React.FC<LogViewerModalProps> = ({ isOpen, onClose }) => {
    const [logs, setLogs] = useState<any[]>([]);
    const [autoRefresh, setAutoRefresh] = useState(true);
    const [isMaximized, setIsMaximized] = useState(false);

    useEffect(() => {
        let interval: ReturnType<typeof setInterval>;
        if (isOpen) {
            const loadLogs = () => {
                fetchSystemLogs().then(data => setLogs(data.slice().reverse())).catch(console.error);
            };
            loadLogs();
            if (autoRefresh) {
                interval = setInterval(loadLogs, 2000);
            }
        }
        return () => { if (interval) clearInterval(interval); };
    }, [isOpen, autoRefresh]);

    return (
        <Modal
            variant={ModalVariant.large}
            width={isMaximized ? '96vw' : '85vw'}
            title="Advance Scheduler - Add-on Logs"
            isOpen={isOpen}
            onClose={onClose}
            actions={[
                <Button key="close" variant="primary" onClick={onClose}>Close</Button>
            ]}
        >
            <Flex justifyContent={{ default: 'justifyContentSpaceBetween' }} alignItems={{ default: 'alignItemsCenter' }} className="pf-v5-u-mb-md">
                <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                    <FlexItem>
                        <Button variant="secondary" size="sm" icon={<RedoIcon />} onClick={() => fetchSystemLogs().then(data => setLogs(data.slice().reverse()))}>
                            Refresh Logs
                        </Button>
                    </FlexItem>
                    <FlexItem>
                        <Button variant={autoRefresh ? 'tertiary' : 'plain'} size="sm" onClick={() => setAutoRefresh(!autoRefresh)}>
                            {autoRefresh ? 'Auto-refresh: ON (2s)' : 'Auto-refresh: OFF'}
                        </Button>
                    </FlexItem>
                </Flex>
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
            
            <div style={{
                backgroundColor: '#0F172A',
                color: '#E2E8F0',
                fontFamily: 'monospace',
                padding: '1rem',
                height: isMaximized ? 'calc(85vh - 200px)' : '60vh',
                overflowY: 'auto',
                borderRadius: '6px',
                fontSize: '12px',
                lineHeight: '1.6'
            }}>
                {logs.length === 0 && "Loading system logs..."}
                {logs.map((logItem, idx) => (
                    <div key={idx} style={{ borderBottom: '1px solid #1E293B', paddingBottom: '4px', marginBottom: '4px' }}>
                        <span style={{ color: '#64748B', marginRight: '8px' }}>[{new Date(logItem.time).toLocaleTimeString()}]</span>
                        <span style={{ 
                            color: logItem.level === 'ERROR' ? '#EF4444' : logItem.level === 'WARNING' ? '#F59E0B' : '#38BDF8',
                            fontWeight: 'bold',
                            marginRight: '8px'
                        }}>[{logItem.level}]</span>
                        <span>{logItem.message}</span>
                    </div>
                ))}
            </div>
        </Modal>
    );
};

export default LogViewerModal;