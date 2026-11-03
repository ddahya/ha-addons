// frontend/src/components/TagOverridesModal.tsx
import React, { useState } from 'react';
import {
    Modal, ModalVariant, Button, Flex, FlexItem, Label, Text,
    DataList, DataListItem, DataListItemRow, DataListItemCells,
    DataListCell, DataListAction, Alert, Badge
} from '@patternfly/react-core';
import { TagIcon } from '@patternfly/react-icons';
import { Schedule } from '../types';

interface TagOverridesModalProps {
    isOpen: boolean;
    onClose: () => void;
    availableCategories: string[];
    schedules: Schedule[];
    onToggleCategory: (category: string, enable: boolean) => Promise<void>;
}

const TagOverridesModal: React.FC<TagOverridesModalProps> = ({
    isOpen,
    onClose,
    availableCategories,
    schedules,
    onToggleCategory
}) => {
    const [actionLoadingTag, setActionLoadingTag] = useState<string | null>(null);

    const handleToggle = async (cat: string, enable: boolean) => {
        setActionLoadingTag(cat);
        try {
            await onToggleCategory(cat, enable);
        } finally {
            setActionLoadingTag(null);
        }
    };

    return (
        <Modal
            variant={ModalVariant.medium}
            width="680px"
            title="🏷️ Tag & Vacation Overrides"
            isOpen={isOpen}
            onClose={onClose}
            actions={[
                <Button key="close" variant="primary" onClick={onClose}>Close</Button>
            ]}
        >
            <Text component="p" className="pf-v5-u-mb-md" style={{ color: 'var(--pf-v5-global--Color--200)', fontSize: '13px' }}>
                Batch enable or disable schedules by tag. Ideal for Vacation Mode, seasonal changes, or temporary room overrides without touching individual schedules.
            </Text>

            {availableCategories.length === 0 ? (
                <Alert variant="info" isInline title="No custom tags found">
                    To use Tag & Vacation Overrides, assign tags to your schedules in <b>Tab 1 (Entity & Action)</b>.
                </Alert>
            ) : (
                <DataList aria-label="Tag overrides list" isCompact>
                    {availableCategories.map(cat => {
                        const matchingSchedules = schedules.filter(s => s.category === cat);
                        const enabledCount = matchingSchedules.filter(s => s.enabled).length;
                        const totalCount = matchingSchedules.length;
                        const isLoading = actionLoadingTag === cat;

                        return (
                            <DataListItem key={cat}>
                                <DataListItemRow>
                                    <DataListItemCells
                                        dataListCells={[
                                            <DataListCell key="tag-info">
                                                <Flex alignItems={{ default: 'alignItemsCenter' }} spaceItems={{ default: 'spaceItemsSm' }}>
                                                    <FlexItem>
                                                        <Label color="purple" icon={<TagIcon />}>
                                                            {cat}
                                                        </Label>
                                                    </FlexItem>
                                                    <FlexItem>
                                                        <span style={{ fontSize: '13px' }}>
                                                            <b>{enabledCount}</b> of <b>{totalCount}</b> schedules active
                                                        </span>
                                                    </FlexItem>
                                                    <FlexItem>
                                                        <Badge isRead={enabledCount === 0}>
                                                            {enabledCount === 0 ? 'All Disabled' : enabledCount === totalCount ? 'All Active' : 'Partial'}
                                                        </Badge>
                                                    </FlexItem>
                                                </Flex>
                                            </DataListCell>
                                        ]}
                                    />
                                    <DataListAction
                                        aria-labelledby={`tag-${cat}-action`}
                                        id={`tag-${cat}-action`}
                                        aria-label="Tag actions"
                                    >
                                        <Flex spaceItems={{ default: 'spaceItemsSm' }}>
                                            <FlexItem>
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    isDanger
                                                    isLoading={isLoading}
                                                    isDisabled={enabledCount === 0 || isLoading}
                                                    onClick={() => handleToggle(cat, false)}
                                                >
                                                    🏖️ Disable All (Vacation)
                                                </Button>
                                            </FlexItem>
                                            <FlexItem>
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    isLoading={isLoading}
                                                    isDisabled={enabledCount === totalCount || isLoading}
                                                    onClick={() => handleToggle(cat, true)}
                                                >
                                                    ✅ Enable All
                                                </Button>
                                            </FlexItem>
                                        </Flex>
                                    </DataListAction>
                                </DataListItemRow>
                            </DataListItem>
                        );
                    })}
                </DataList>
            )}
        </Modal>
    );
};

export default TagOverridesModal;