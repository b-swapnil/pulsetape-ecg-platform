// @ts-check
import { assert } from 'es-toolkit';
import { readFileSync } from 'fs';

/** @typedef {import('jest').Config} JestConfig */
import _expoJestPreset from 'jest-expo/jest-preset.js';

import { pathsToModuleNameMapper } from 'ts-jest';

const DEBUG_JEST_SETUP = process.env.DEBUG_JEST_SETUP === '1';

/** @type {import('./tsconfig.json')} */
const tsconfig = JSON.parse(readFileSync('./tsconfig.json').toString());

// This is a super annoying workaround for Jest's complete mess of an ESM resolution system
const expoJestPreset = /** @type {JestConfig} */ (_expoJestPreset);
if (DEBUG_JEST_SETUP) {
    console.log('expoJestPreset', expoJestPreset);
}

const expoJestTransformerDefaults = expoJestPreset.transformIgnorePatterns;
assert(!!expoJestTransformerDefaults, 'transformer defaults are not defined');
// Patch the default transform ignore pattern:
const modifiedDefaultTransformPattern = expoJestTransformerDefaults[0].replace(
    /\)\)/,
    '|' +
        [
            '@gluestack-ui',
            '@legendapp/motion',
            '@react-navigation',
            '@react-navigation/native',
            'expo-router',
            'expo-router/testing-library',
        ].join('|') +
        '))',
);
const transformIgnorePatterns = [modifiedDefaultTransformPattern, ...expoJestTransformerDefaults.slice(1)];

// Sanity check the transform ignore pattern
const modifiedDefaultTransformPatternRegex = new RegExp(modifiedDefaultTransformPattern);
// should NOT match react-native
assert(
    !modifiedDefaultTransformPatternRegex.test('/node_modules/react-native/index.js'),
    'transformIgnorePatterns should NOT match react-native',
);

/** @type {import('jest').Config} */
const config = {
    ...expoJestPreset,
    // For additional docs on `jest-expo`, see: https://docs.expo.dev/develop/unit-testing/
    preset: 'jest-expo',
    silent: true,
    globalSetup: '<rootDir>/.jest/globalSetup.js',
    setupFilesAfterEnv: ['<rootDir>/.jest/setupAfterEnv.js'],
    moduleNameMapper: {
        '.*/global\\.css$': '<rootDir>/__mocks__/empty_noop.ts',
        '\\.(lottie)$': '<rootDir>/__mocks__/lottieMock.js',
        '@/components/Modal': '<rootDir>/__mocks__/Modal.tsx',
        'expo-task-manager': '<rootDir>/__mocks__/expo-task-manager.ts',
        'expo-background-task': '<rootDir>/__mocks__/expo-background-task.ts',
        'react-native-permissions': '<rootDir>/node_modules/react-native-permissions/mock',
        'expect/build': '<rootDir>/node_modules/expect/build',
        // This lets jest resolve `paths` / aliases defined in tsconfig
        ...pathsToModuleNameMapper(tsconfig.compilerOptions.paths, { prefix: '<rootDir>' }),
    },
    transformIgnorePatterns,
};

if (DEBUG_JEST_SETUP) {
    console.log('final config', config);
}

export default config;
