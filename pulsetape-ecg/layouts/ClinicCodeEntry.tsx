import { Button } from '@/components/Button';
import { RHFControlledInputField } from '@/components/ControlledInputField';
import type { BackendModels, ClinicSearchSchema } from '@/types';
import { API } from '@/utils/api';
import { useSignals } from '@/utils/signalsRuntime';
import { deepSignal } from 'deepsignal/react';
import { debounce } from 'es-toolkit';
import { SearchIcon } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { GenericLoadingOverlay } from './LoadingOverlays';

type ClinicSearchQueryParams = ClinicSearchSchema['parameters']['query'];

export const SharedClinicCodeEntryState = deepSignal({
    isSearching: false,
    isFetching: false,
    searchResults: [] as BackendModels.Clinic[],
    selectedClinic: null as null | BackendModels.Clinic,
    resetState() {
        SharedClinicCodeEntryState.isSearching = false;
        SharedClinicCodeEntryState.isFetching = false;
        SharedClinicCodeEntryState.searchResults = [];
        SharedClinicCodeEntryState.selectedClinic = null;
    },
    get backAction(): undefined | (() => void) {
        if (SharedClinicCodeEntryState.selectedClinic) {
            return () => {
                SharedClinicCodeEntryState.selectedClinic = null;
            };
        } else if (SharedClinicCodeEntryState.isSearching) {
            return () => {
                SharedClinicCodeEntryState.isSearching = false;
            };
        }
    },
});

export const ClinicCard = ({ clinic }: { clinic: BackendModels.Clinic }) => {
    const TextBubble = ({ children: text }: { children: React.ReactNode | undefined }) => (
        <Text className="bg-background-0 rounded-lg p-2 text-typography-700 text-base">{text}</Text>
    );
    return (
        <View className="flex flex-col flex-wrap bg-info-0 w-full max-w-full p-3 rounded-lg my-2 gap-2 border-info-100 border">
            {/* Title / name */}
            <Text className="w-full text-left font-bold text-lg">{clinic.name}</Text>
            {/* Details */}
            <View className="w-full flex flex-row gap-2">
                <TextBubble>Zip: {clinic.zipcode}</TextBubble>
                <TextBubble># {clinic.clinic_code}</TextBubble>
            </View>
        </View>
    );
};

export const ClinicCodeSelector = ({
    onClinicSelect,
}: {
    onClinicSelect: (clinic: BackendModels.Clinic | null) => void | Promise<void>;
}) => {
    useSignals();
    const state = SharedClinicCodeEntryState;
    const searchForm = useForm({
        values: {
            clinic_code: '',
            zipcode: '',
            name: '',
        },
    });

    const performSearch = useRef(
        debounce(async (queryParams: ClinicSearchQueryParams) => {
            state.isFetching = true;
            const result = await API.client.GET('/api/clinic-search', {
                params: {
                    query: {
                        ...queryParams,
                    },
                },
            });
            state.searchResults = result.data?.items || [];
            state.isFetching = false;
        }, 100),
    );

    useEffect(() => {
        if (!state.isSearching) {
            return;
        }
        const { clinic_code, name, zipcode } = searchForm.getValues();

        performSearch.current({
            clinic_code: clinic_code || null,
            zipcode: zipcode || null,
            name: name || null,
        });
    }, [searchForm, searchForm.formState.isDirty, state.isSearching]);

    let topSection = (
        <View className="flex flex-col gap-2">
            <Text className="text-lg text-gray-600 mb-4">
                Enter the code provided by your clinic, or search by name or zip.
            </Text>
            <RHFControlledInputField
                name="clinic_code"
                type="text"
                label="Clinic Code"
                placeholder="Code"
                className="grow"
                form={searchForm}
            />
            <RHFControlledInputField
                name="zipcode"
                type="text"
                label="Clinic Zip Code"
                placeholder="Zip Code"
                className="grow"
                keyboardType="number-pad"
                form={searchForm}
            />
            <RHFControlledInputField
                name="name"
                type="text"
                label="Clinic Name"
                placeholder="Name"
                className="grow"
                form={searchForm}
            />
            <Button className="w-6/12 mt-4 px-4" onPress={() => (state.isSearching = true)}>
                <SearchIcon color="white" />
                <Text className="text-white text-base">Search</Text>
            </Button>
        </View>
    );

    const searchResultsContent =
        state.searchResults.length < 1 ? (
            <View>
                <Text className="text-base">No Clinics Found</Text>
            </View>
        ) : (
            <FlatList
                className="p-1"
                data={state.searchResults}
                renderItem={({ item: clinic }) => {
                    return (
                        <TouchableOpacity
                            className="flex-center"
                            onPress={() => {
                                state.selectedClinic = clinic;
                            }}
                        >
                            <ClinicCard clinic={clinic} />
                        </TouchableOpacity>
                    );
                }}
            />
        );
    let bottomSection = <></>;

    if (state.selectedClinic) {
        topSection = (
            <View className="flex flex-col">
                <Text className="font-bold w-full text-center py-8 text-xl">Please confirm:</Text>
                <Text className="w-full text-center px-4 text-base">
                    Is this the clinic you would like to share your report(s) with?
                </Text>
            </View>
        );
        bottomSection = (
            <View className="flex-center grow p-4">
                <ClinicCard clinic={state.selectedClinic} />

                {/* Action buttons */}
                <View className="flex flex-row flex-wrap gap-4 w-full justify-between mt-auto">
                    <Button
                        className="grow"
                        variant="info"
                        text="Yes, share with this clinic"
                        onPress={() => {
                            onClinicSelect(state.selectedClinic);
                        }}
                    />
                </View>
            </View>
        );
    } else if (state.isSearching) {
        topSection = <></>;
        bottomSection = searchResultsContent;
    } else {
    }

    return (
        <View className="relative flex flex-col flex-wrap pb-10">
            <View className="flex flex-col w-full p-4 gap-8">{topSection}</View>

            <View className="w-full grow">{bottomSection}</View>

            <GenericLoadingOverlay isLoading={state.isFetching} />
        </View>
    );
};
