// frontend/src/components/ImportModal.tsx
import React, { useState } from 'react';
import {
    Modal, ModalVariant, Button, FileUpload, Form, FormGroup, Checkbox, Alert
} from '@patternfly/react-core';
import { importSchedules } from '../api';

interface ImportModalProps {
    isOpen: boolean;
    onClose: () => void;
    onImportSuccess: () => void;
}

const ImportModal: React.FC<ImportModalProps> = ({ isOpen, onClose, onImportSuccess }) => {
    const [fileContent, setFileContent] = useState<string>('');
    const [filename, setFilename] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [overwrite, setOverwrite] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleFileChange = (_event: any, file: File) => {
        if (!file) return;
        setFilename(file.name);
        const reader = new FileReader();
        reader.onload = (e) => {
            const text = e.target?.result as string;
            setFileContent(text);
        };
        reader.readAsText(file);
    };

    const handleSubmit = async () => {
        setError(null);
        if (!fileContent) {
            setError("Please select a file to import.");
            return;
        }

        let parsedJson;
        try {
            parsedJson = JSON.parse(fileContent);
        } catch (e) {
            setError("Invalid JSON file. Please check the file content.");
            return;
        }

        setIsLoading(true);
        try {
            await importSchedules(parsedJson, overwrite);
            onImportSuccess();
            handleClose();
        } catch (err: any) {
            setError(err.message || "An unknown error occurred during import.");
        } finally {
            setIsLoading(false);
        }
    };

    const handleClose = () => {
        setFileContent('');
        setFilename('');
        setOverwrite(false);
        setError(null);
        onClose();
    };

    return (
        <Modal
            variant={ModalVariant.medium}
            width="650px"
            title="Import Schedules"
            isOpen={isOpen}
            onClose={handleClose}
            actions={[
                <Button key="import" variant="primary" onClick={handleSubmit} isLoading={isLoading} isDisabled={!fileContent || isLoading}>
                    Import Schedules
                </Button>,
                <Button key="cancel" variant="link" onClick={handleClose}>
                    Cancel
                </Button>
            ]}
        >
            <Form>
                {error && <Alert variant="danger" isInline title={error} className="pf-v5-u-mb-md" />}
                <FormGroup label="Schedules File (.json)" isRequired fieldId="file-upload">
                    <FileUpload
                        id="file-upload"
                        value={fileContent}
                        filename={filename}
                        onFileInputChange={handleFileChange}
                        type="text"
                        browseButtonText="Upload File..."
                    />
                </FormGroup>
                <FormGroup fieldId="overwrite-checkbox">
                    <Checkbox
                        label="Overwrite all existing schedules"
                        id="overwrite-checkbox"
                        isChecked={overwrite}
                        onChange={(_event, checked) => setOverwrite(checked)}
                        description="If checked, existing schedules will be replaced with those from this file."
                    />
                </FormGroup>
            </Form>
        </Modal>
    );
};

export default ImportModal;