/**
 * @file Learn more https://docs.expo.io/guides/customizing-metro
 */
// @ts-check
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const { wrapWithReanimatedMetroConfig } = require('react-native-reanimated/metro-config');
const path = require('path');

const projectRoot = __dirname;

/**
 * @typedef {import('expo/metro-config').MetroConfig} ExpoMetroConfig
 * @typedef {import('type-fest').WritableDeep<ExpoMetroConfig>} WritableMetroConfig
 */

let config = /** @type {WritableMetroConfig} */ (getDefaultConfig(__dirname));

if (!config || !config.resolver) {
    throw new Error('Improperly constructed config');
}

config.resolver = {
    ...config.resolver,
};

config.resolver.unstable_conditionNames = ['require', 'browser', 'default', 'react-native'];
config.resolver.unstable_enablePackageExports = true;

/**
 * WARNING: There are a bunch of foot-guns with module resolution + Metro / Expo / RN
 *
 * This lets us tweak the default resolution strategy and manually resolve a few imports that
 * Metro normally can't figure out. The other piece to note here is that once you start modifying
 * some of these settings, Metro ejects you out of its automated strategy - which is a pain,
 * since needing to manually re-map a single import means that the automated mono-repo handling
 * breaks and now you also need to remap any modules that live outside of the apps root node_modules.
 *
 * @see https://docs.expo.dev/guides/monorepos/#automatic-configuration-migrating-to-sdk-52
 */
const extraNodeModules = {
    buffer: path.resolve(path.join(__dirname, 'node_modules', '@craftzdog/react-native-buffer')),
    'pan-tompkins-nitro': path.resolve(path.join(__dirname, '..', 'pan-tompkins-nitro')),
};
config.resolver.extraNodeModules = extraNodeModules;
config.watchFolders = [...(config.watchFolders || []), ...Object.values(extraNodeModules)];

config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];
config.resolver.disableHierarchicalLookup = false;

// For drizzle
config.resolver.sourceExts.push('sql');
// Lottie
config.resolver.assetExts.push('lottie');
// Docs
config.resolver.assetExts.push('pdf');

/**
 * This is a custom resolver, which lets us augment the default module resolution
 * strategy for the metro bundler
 *
 * @see https://docs.expo.dev/versions/latest/config/metro/#custom-resolving
 *
 * @type {import('metro-resolver').CustomResolver}
 */
const CustomResolver = (context, moduleName, platform) => {
    const NODE_PACKAGE_BLOCK_LIST = ['node:buffer', 'drizzle-orm/libsql', '@libsql/client/sqlite3'];

    if (NODE_PACKAGE_BLOCK_LIST.some((s) => moduleName.startsWith(s) || moduleName.includes(`node_modules/${s}`))) {
        return {
            type: 'empty',
        };
    }

    return context.resolveRequest(context, moduleName, platform);
};

config.resolver.resolveRequest = CustomResolver;

config.projectRoot = projectRoot;

/**
 * NOTE: The use of `inlineRem: false` below disables the default 14px base font size
 * injected by NativeWind, and allows us to override it inside of `global.css`
 * @see https://www.nativewind.dev/docs/tailwind/typography/font-size#disabling-inlinerem
 */
// @ts-expect-error NativeWind typedefs don't match instructions
config = withNativeWind(config, { input: './global.css', inlineRem: false });
config = /** @type {WritableMetroConfig} */ (wrapWithReanimatedMetroConfig(config));
module.exports = config;
