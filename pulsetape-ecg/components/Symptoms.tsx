import { Symptom } from '@/db/schema';
import { UseStateTuple } from '@/types';
import { clsx } from 'clsx';
import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import {
    ChestPainIcon,
    DizzyIcon,
    FaintedIcon,
    FatiguedIcon,
    PalpitationsIcon,
    PhysicalActivityActiveIcon,
    PhysicalActivityInactiveIcon,
    RacingHeartIcon,
    ShortnessOfBreathIcon,
} from './Icons';

export const SymptomMappings = {
    CHEST_PAIN: {
        symptomKey: 'CHEST_PAIN',
        displayStr: 'Chest Pain',
        icon: ChestPainIcon,
    },
    FAINTING: {
        symptomKey: 'FAINTING',
        displayStr: 'Passed Out',
        icon: FaintedIcon,
    },
    DIZZINESS: {
        symptomKey: 'DIZZINESS',
        displayStr: 'Dizziness',
        icon: DizzyIcon,
    },
    FATIGUE: {
        symptomKey: 'FATIGUE',
        displayStr: 'Fatigue',
        icon: FatiguedIcon,
    },
    SHORTNESS_OF_BREATH: {
        symptomKey: 'SHORTNESS_OF_BREATH',
        displayStr: 'Short of Breath',
        icon: ShortnessOfBreathIcon,
    },
    PALPITATIONS: {
        symptomKey: 'PALPITATIONS',
        displayStr: 'Palpitations',
        icon: PalpitationsIcon,
    },
    RACING_HEART: {
        symptomKey: 'RACING_HEART',
        displayStr: 'Racing Heart',
        icon: RacingHeartIcon,
    },
} satisfies Record<Symptom, SymptomMapping>;

type SymptomMapping = {
    symptomKey: Symptom;
    displayStr: string;
    icon: (...args: any[]) => React.JSX.Element;
};

const SYMPTOM_ROWS = [
    [SymptomMappings.PALPITATIONS, SymptomMappings.DIZZINESS, SymptomMappings.FATIGUE],
    [SymptomMappings.FAINTING, SymptomMappings.SHORTNESS_OF_BREATH],
    [SymptomMappings.RACING_HEART, SymptomMappings.CHEST_PAIN],
] satisfies Array<Array<SymptomMapping>>;

export const SymptomSelectionGrid = ({
    symptomState: [selectedSymptoms, setSelectedSymptoms],
    className,
}: {
    symptomState: UseStateTuple<Set<Symptom>>;
    className?: string;
}) => {
    const SymptomRow = ({ symptoms }: { symptoms: SymptomMapping[] }) => (
        <View className="flex flex-row flex-wrap w-full grow justify-evenly">
            {symptoms.map(({ symptomKey, displayStr, icon }) => {
                const isSelected = selectedSymptoms.has(symptomKey);
                return (
                    <TouchableOpacity
                        key={`symptom-btn-${symptomKey}sss`}
                        onPress={() => {
                            // Currently, we are restricting entries to a single symptom
                            const newSet = new Set<Symptom>([symptomKey]);
                            setSelectedSymptoms(newSet);
                        }}
                        className={clsx('p-2 md:p-4 flex-col items-center', {
                            'w-4/12': symptoms.length > 2,
                            'w-5/12': symptoms.length <= 2,
                        })}
                    >
                        {/* Icon wrapper / icon */}
                        <View
                            className={clsx(
                                'border-2 p-4 w-full flex-center h-24 rounded-full aspect-square bg-secondary-200',
                                {
                                    'border-info-500': isSelected,
                                    'border-transparent': !isSelected,
                                },
                            )}
                        >
                            {icon({ color: isSelected ? '#0DA6F2' : 'black', width: '100%', height: '100%' })}
                        </View>

                        <Text
                            className={clsx('font-bold w-full text-center pt-2 text-base xl:text-lg', {
                                'text-info-500': isSelected,
                            })}
                        >
                            {displayStr}
                        </Text>
                    </TouchableOpacity>
                );
            })}
        </View>
    );

    return (
        <View className={className}>
            {SYMPTOM_ROWS.map((r) => (
                <SymptomRow key={r.map((r) => r.symptomKey).join('-')} symptoms={r} />
            ))}
        </View>
    );
};

export const SymptomActivitySelector = ({
    physicalActivityIndicated,
    onChange,
}: {
    physicalActivityIndicated?: boolean;
    onChange: (updated: boolean) => void;
}) => {
    const ActivityButton = ({ type }: { type: 'Active' | 'Inactive' }) => {
        const screenSide = type === 'Active' ? 'left' : 'right';
        const isSelected =
            typeof physicalActivityIndicated === 'boolean' &&
            {
                Active: true,
                Inactive: false,
            }[type] === physicalActivityIndicated;
        const ActivityIcon = type === 'Active' ? PhysicalActivityActiveIcon : PhysicalActivityInactiveIcon;

        return (
            <TouchableOpacity
                activeOpacity={0.9}
                className={clsx(
                    'grow flex flex-row items-center justify-center gap-2 flex-nowrap py-4',
                    {
                        'bg-secondary-600 shadow-xs !border-transparent': !isSelected,
                        'bg-brand-blue-400 shadow-brand-blue-600/80 shadow-lg': isSelected,
                    },
                    screenSide === 'left' ? 'rounded-l-full' : 'rounded-r-full',
                )}
                onPress={() => onChange(type === 'Active')}
            >
                <ActivityIcon color="white" />
                <Text className={clsx('text-white text-lg', { 'font-bold': isSelected })}>{type}</Text>
            </TouchableOpacity>
        );
    };

    return (
        <View className={clsx('flex flex-row gap-2 w-full flex-nowrap')}>
            <ActivityButton type="Active" />
            <ActivityButton type="Inactive" />
        </View>
    );
};
