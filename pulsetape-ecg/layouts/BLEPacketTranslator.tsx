import { parsePacketWrapper } from '@/common/ble_spec';
import { ControlledInputField } from '@/components/ControlledInputField';
import { base64ToDataView } from '@/utils/buffers';
import { useState } from 'react';
import { Text, View } from 'react-native';

const NULL_STRING = '[NA]';

export const BLEPacketTranslator = () => {
    const [encoded, setEncoded] = useState(NULL_STRING);
    const [decoded, setDecoded] = useState(NULL_STRING);

    return (
        <View className="w-full flex flex-row flex-nowrap p-8">
            <View className="w-6/12 flex flex-col flex-wrap">
                <ControlledInputField
                    className="w-full"
                    type="text"
                    value={encoded}
                    onChangeText={(updatedText) => {
                        setEncoded(updatedText);
                        try {
                            const decodedWrapper = parsePacketWrapper(base64ToDataView(updatedText));
                            setDecoded(JSON.stringify(decodedWrapper, null, 2));
                        } catch {
                            setDecoded(NULL_STRING);
                        }
                    }}
                />
            </View>
            <View className="w-6/12 flex flex-col flex-wrap">
                <Text>{decoded}</Text>
            </View>
        </View>
    );
};
