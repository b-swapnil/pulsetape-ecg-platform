// @ts-check

/**
 * Runs before all tests
 * @see https://jestjs.io/docs/configuration#globalsetup-string
 * @param {import('@jest/types').Config.GlobalConfig} globalConfig
 * @param {import('@jest/types').Config.ProjectConfig} projectConfig
 */
const globalSetup = async (globalConfig, projectConfig) => {
    // Set environment variables
    process.env.EXPO_PUBLIC_ENABLE_DEBUG = 'false';
    process.env.EXPO_PUBLIC_BACKEND_API_BASE_URL = '';
};

module.exports = globalSetup;
