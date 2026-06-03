import { RELEASE_NOTES_CHANGELOG } from '@/constants';
import { FlatList, Text, View } from 'react-native';

export const ReleaseNotes = () => {
    return (
        <FlatList
            className="size-full"
            data={Object.entries(RELEASE_NOTES_CHANGELOG)}
            renderItem={({ item: [versionString, { heading, developerNotes, uxNotes }], index }) => (
                <View className="w-full flex flex-col gap-4">
                    <Text className="w-full text-center font-bold text-base">
                        {versionString}: {heading}
                    </Text>
                    <View className="flex flex-col gap-4 pl-2">
                        <Text className="font-semibold italic text-base">UX Changes:</Text>
                        <View className="w-full flex flex-col pl-4 gap-2">
                            {uxNotes.map((note) => (
                                <Text className="text-base" key={`${versionString}-ux-${note}`}>
                                    - {note}
                                </Text>
                            ))}
                        </View>
                        <Text className="font-semibold italic text-base">Developer Notes:</Text>
                        <View className="w-full flex flex-col pl-4 gap-2">
                            {developerNotes.map((note) => (
                                <Text className="text-base" key={`${versionString}-dev-${note}`}>
                                    - {note}
                                </Text>
                            ))}
                        </View>
                    </View>
                    {index < Object.entries(RELEASE_NOTES_CHANGELOG).length - 1 && (
                        <View className="w-full h-1 bg-typography-200/50 my-2"></View>
                    )}
                </View>
            )}
        />
    );
};
