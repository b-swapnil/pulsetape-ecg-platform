/**
 * @file This is a modified version of the main app config, mean to be used to generate
 * some CSS for the Django backend / admin portal
 */

import plugin from 'tailwindcss/plugin';
import { darkColors, lightColors } from './components/vendor/gluestack/gluestack-ui-provider/colors.js';
import { MobileAppTailwindConfig } from './tailwind.config.js';

const DjangoTailwindConfig = {
    ...MobileAppTailwindConfig,
    // No content to scan (at the moment)
    content: [],
    // Override safelist and set to empty to optimize filesize
    safelist: [],
    plugins: [
        ...MobileAppTailwindConfig.plugins,
        plugin(({ addBase }) => {
            addBase({
                ':root': {
                    ...lightColors,
                    ...darkColors,
                },
            });
        }),
    ],
};

export default DjangoTailwindConfig;
