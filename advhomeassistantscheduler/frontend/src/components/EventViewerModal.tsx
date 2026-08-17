// frontend/src/components/EventViewerModal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { Modal, ModalVariant, Button, TextInput, FormGroup, Flex, FlexItem, FormSelect, FormSelectOption, Tooltip } from '@patternfly/react-core';
import { ExpandIcon, CompressIcon } from '@patternfly/react-icons';
import { listenToEvent, pollEvents, fetchAvailableEvents } from '../api';

interface EventViewerModalProps {
    isOpen: boolean;
    onClose: () => void;
}

const EventViewerModal: React.FC<EventViewerModalProps> = ({ isOpen, onClose }) => {
    const [availableEvents, setAvailableEvents] = useState<string[]>([]);
    const [selectedEvent, setSelectedEvent] = useState('state_changed');
    const [isCustom, setIsCustom] = useState(false);
    const [customEvent, setCustomEvent] = useState('');
    const [isListening, setIsListening] = useState(false);
    const [events, setEvents] = useState<any[]>([]);
    const [isMaximized, setIsMaximized] = useState(false);
    
    const lastIdRef = useRef<string | undefined>(undefined);

    useEffect(() => {
        if (isOpen) {
            fetchAvailableEvents()
                .then(eventsList => {
                    setAvailableEvents(eventsList);
                    if (eventsList.length > 0 && !eventsList.includes('state_changed')) {
                        setSelectedEvent(eventsList[0]);
                    }
                })
                .catch(err => console.error("Error fetching available events:", err));
        }
    }, [isOpen]);

    useEffect(() => {
        let interval: ReturnType<typeof setInterval>;
        const activeEventType = isCustom ? customEvent : selectedEvent;

        if (isListening && activeEventType.trim() !== '') {
            listenToEvent(activeEventType).then(() => {
                interval = setInterval(async () => {
                    try {
                        const newEvents = await pollEvents(activeEventType, lastIdRef.current);
                        if (newEvents && newEvents.length > 0) {
                            lastIdRef.current = newEvents[newEvents.length - 1].id;
                            setEvents(prev => [...newEvents.slice().reverse(), ...prev].slice(0, 150));
                        }
                    } catch (e) { 
                        console.error("Polling error", e); 
                    }
                }, 1000);
            });
        }

        return () => {
            if (interval) clearInterval(interval);
        };
    }, [isListening, isCustom, customEvent, selectedEvent]);

    const handleClose = () => {
        setIsListening(false);
        setEvents([]);
        lastIdRef.current = undefined;
        onClose();
    };

    const toggleListening = () => {
        if (!isListening) {
            setEvents([]);
            lastIdRef.current = undefined;
        }
        setIsListening(!isListening);
    };

    const activeEventType = isCustom ? customEvent : selectedEvent;
    const isStartDisabled = isCustom && customEvent.trim() === '';

    return (
        <Modal
            variant={ModalVariant.large}
            width={isMaximized ? '96vw' : '85vw'}
            title="Home Assistant Event Viewer"
            isOpen={isOpen}
            onClose={handleClose}
            actions={[
                <Button key="close" variant="primary" onClick={handleClose}>Close</Button>
            ]}
        >
            <Flex alignItems={{ default: 'alignItemsFlexEnd' }} className="pf-v5-u-mb-md">
                <FlexItem grow={{ default: 'grow' }}>
                    <FormGroup label="Event Type" fieldId="event-select">
                        <FormSelect
                            id="event-select"
                            value={isCustom ? '__custom__' : selectedEvent}
                            onChange={(_e, val) => {
                                if (val === '__custom__') {
                                    setIsCustom(true);
                                } else {
                                    setIsCustom(false);
                                    setSelectedEvent(val);
                                }
                            }}
                            isDisabled={isListening}
                        >
                            {availableEvents.map(e => <FormSelectOption key={e} value={e} label={e} />)}
                            {availableEvents.length === 0 && <FormSelectOption value="state_changed" label="state_changed (default)" />}
                            <FormSelectOption value="__custom__" label="-- Other (Type custom event) --" />
                        </FormSelect>
                    </FormGroup>
                </FlexItem>

                {isCustom && (
                    <FlexItem grow={{ default: 'grow' }}>
                        <FormGroup label="Custom Event Name" fieldId="custom-event-input">
                            <TextInput
                                id="custom-event-input"
                                value={customEvent}
                                onChange={(_e, val) => setCustomEvent(val)}
                                isDisabled={isListening}
                                placeholder="e.g. zha_event, deconz_event"
                            />
                        </FormGroup>
                    </FlexItem>
                )}

                <FlexItem>
                    <Button 
                        variant={isListening ? 'danger' : 'primary'} 
                        onClick={toggleListening} 
                        isDisabled={isStartDisabled}
                    >
                        {isListening ? 'Stop Listening' : 'Start Listening'}
                    </Button>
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
            
            <div style={{
                backgroundColor: '#151515',
                color: '#10B981',
                fontFamily: 'monospace',
                padding: '1rem',
                height: isMaximized ? 'calc(85vh - 200px)' : '60vh',
                overflowY: 'auto',
                borderRadius: '6px',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-all',
                fontSize: '12px'
            }}>
                {events.length === 0 && isListening && `Listening for '${activeEventType}' events...`}
                {events.length === 0 && !isListening && "Select an event type and click Start Listening."}
                {events.map((evt) => (
                    <div key={evt.id} style={{ marginBottom: '1rem', borderBottom: '1px solid #333', paddingBottom: '0.5rem' }}>
                        <div style={{ color: '#888', marginBottom: '4px' }}>[{new Date(evt.time).toLocaleTimeString()}] {activeEventType}</div>
                        {JSON.stringify(evt.data, null, 2)}
                    </div>
                ))}
            </div>
        </Modal>
    );
};

export default EventViewerModal;