// @ts-check
/** @typedef {import('eslint').Linter.Config} LinterConfig */

// https://docs.expo.dev/guides/using-eslint/
const expoConfig = require('eslint-config-expo/flat');
const eslintPluginPrettierRecommended = require('eslint-plugin-prettier/recommended');
const { defineConfig, globalIgnores } = require('eslint/config');
const tailwindPlugin = require('eslint-plugin-tailwindcss');
const typescriptEslint = require('@typescript-eslint/eslint-plugin');

const tailwindPluginConfig = /** @type {LinterConfig} */ (tailwindPlugin.configs['flat/recommended']);

const STRICT_LINTING = !!process.env.CI || !!process.env.STRICT_LINTING;

module.exports = defineConfig([
    expoConfig,
    eslintPluginPrettierRecommended,
    tailwindPluginConfig,
    {
        rules: {
            // Generally, I like following the recommended order. ***However***, having the
            // classnames constantly switch around on save makes for a confusing development
            // & diff review experience
            'tailwindcss/classnames-order': 'off',
            // This can be really "noisy" while typing, and prettier should be configured
            // to auto-fix / auto-format on save anyways, so it makes sense to turn this
            // off completely except in CI
            'prettier/prettier': STRICT_LINTING ? 'error' : 'off',
            'react/no-unescaped-entities': ['error', { forbid: ['>', '}'] }],
        },
    },
    {
        files: ['**/*.{js,mjs,cjs,ts,jsx,tsx}'],
        plugins: {
            // @ts-expect-error
            '@typescript-eslint': typescriptEslint,
        },
        rules: {
            '@typescript-eslint/array-type': 'off',
            // Note: you must disable the base rule as it can report incorrect errors
            'no-unused-vars': 'off',
            '@typescript-eslint/no-unused-vars': [
                'warn',
                {
                    varsIgnorePattern: '^_',
                    args: 'none',
                },
            ],
        },
    },
    globalIgnores(['/dist/*', '**/staticfiles/**', '**/expo-env.d.ts', '**/debug/**/scratchpad.tsx']),
]);
