import { clsx } from 'clsx';
import { Asset } from 'expo-asset';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleProp, Text, View, ViewStyle } from 'react-native';
import { WebView } from 'react-native-webview';

export const PDFWebView = ({
    source,
    className,
}: {
    /** Asset source from require(), e.g. require('@/assets/docs/file.pdf'), or the actual localURI */
    source: number | string | null;
    style?: StyleProp<ViewStyle>;
    className?: string;
}) => {
    const [uri, setUri] = useState<string | null>(null);

    useEffect(() => {
        if (typeof source !== 'number') {
            setUri(source);
            return;
        }
        Asset.fromModule(source)
            .downloadAsync()
            .then((asset) => {
                setUri(asset.localUri);
            });
    }, [source]);

    if (!uri) {
        return (
            <View className={clsx('flex-center', className)}>
                <Text className="text-base">Loading...</Text>
                <ActivityIndicator />
            </View>
        );
    }

    return (
        <View className={className}>
            <WebView source={{ uri }} originWhitelist={['*']} allowFileAccess />
        </View>
    );
};
