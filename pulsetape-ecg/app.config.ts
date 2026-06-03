import { ConfigContext, ExpoConfig } from 'expo/config';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const IS_DEV = process.env.EXPO_PUBLIC_ENABLE_DEBUG === 'true';

export default ({ config }: ConfigContext): ExpoConfig => ({
    ...config,
    slug: 'pulsetape-ecg',
    name: 'PulseTape ECG',
});
