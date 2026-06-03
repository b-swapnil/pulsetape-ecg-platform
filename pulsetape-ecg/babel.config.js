const IS_DEV = process.env.EXPO_PUBLIC_ENABLE_DEBUG === 'true';

module.exports = function (api) {
    api.cache(!IS_DEV);
    return {
        presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],
        plugins: [
            'react-native-reanimated/plugin',
            // drizzle
            ['inline-import', { extensions: ['.sql'] }],
            '@babel/plugin-transform-flow-strip-types',
        ],
    };
};
