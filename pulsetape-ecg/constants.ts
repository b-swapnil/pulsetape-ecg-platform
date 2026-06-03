import { default as BUILD_INFO } from './build_info.json';
export { BUILD_INFO };

export const APP_NAME = 'PulseTape ECG';

/**
 * @TODO exact value TBD
 */
export const DEVICE_SETUP_PREMATURE_BATTERY_DISCHARGE_THRESHOLD = 25;
/**
 * @TODO exact value TBD
 */

export const LOW_BATTERY_DISCHARGE_THRESHOLD = 25;
/**
 * @TODO exact value TBD
 */
export const CRITICAL_BATTERY_DISCHARGE_THRESHOLD = 10;

/**
 * If a device is not configured with a preset recording duration, default to the
 * standard estimated lifetime
 */
export const DEFAULT_MAX_RECORDING_DURATION_HOURS = 24 * 14;
export const DEFAULT_MAX_RECORDING_DURATION_MINUTES = DEFAULT_MAX_RECORDING_DURATION_HOURS * 60;

/**
 * How frequently to run the _foreground_ task(s)
 */
export const FOREGROUND_TASK_INTERVAL_MINUTES = 2;

/**
 * If set to true, this duplicates stdout / console logs to the local database
 *
 * There is a large amount of overhead for this, if there is lots of logging, so
 * ideally this is off most of the time.
 */
export const ENABLE_DB_LOGGING = false;

export const PUBLIC_BACKEND_API_BASE_URL = process.env.EXPO_PUBLIC_BACKEND_API_BASE_URL || 'http://localhost:8000';

export const SUPPORT_EMAIL = 'support@example.md';

export const RECURRING_TASK_IDS = {
    DEVICE_CHECK_IN_AND_SYNC: 'DEVICE_CHECK_IN_AND_SYNC',
    SYSTEM_CHECK: 'SYSTEM_CHECK',
    SERVER_SYNC: 'SERVER_SYNC',
} as const;
export type RecurringTaskID = keyof typeof RECURRING_TASK_IDS;

/**
 * What MTU to try to negotiate to
 * (This is a noop on iOS, as you cannot request MTU)
 */
export const DESIRED_MTU_TO_REQUEST = 256;

/**
 * If under this limit, a secondary warning message will be shown when a user tries
 * to initiate an early recording stop
 */
export const MIN_RECORDING_MINUTES_TO_DISABLE_SECONDARY_WARNING = 60 * 24 * 13;

export const WARNING_MESSAGES = {
    restrictedBattery: 'Please disable battery optimizations to ensure PulseTape connectivity.',
};

/**
 * A list of compatible HMD firmware versions
 */
export const VALID_FIRMWARE_VERSIONS = ['1.4.0', '1.5.0'];

export const RELEASE_NOTES_CHANGELOG: Record<
    `v${string}`,
    { heading: string; uxNotes: string[]; developerNotes: string[] }
> = {
    'v0.4.0': {
        heading: 'Production hardening, security improvements, and build system enhancements',
        uxNotes: [
            'Security: Local database now encrypted for enhanced privacy',
            'Support Page: Added display of global feature flags',
        ],
        developerNotes: [
            'Security: Enforced production environment checks, headers, and cookie policies',
            'Access Control: Added cross-patient guards to sync endpoints',
            'Build System: Added release loading, iOS signing fixes, and build flags',
            'Infrastructure: Unified Nginx configuration for dev and prod',
            'Backend: Simplified runtime environment checks and validation',
            'Docker: Optimized image pulling and container configuration',
        ],
    },
    'v0.3.0': {
        heading: 'Stability improvements, enhanced readability, and clinic code validation',
        uxNotes: [
            'Visuals: Base font size increased for better readability',
            'Registration: Added clinic code validation and error feedback',
            'Registration: Fixed bug causing duplicate account registration issues',
            'Registration: Improved form error handling and field validation',
            'Navigation: Fixed auto-navigation issues on welcome screen',
            'Stability: Resolved navigation crashes',
            'Setup: Removed outdated references to IFU sections',
        ],
        developerNotes: [
            'Demo Mode: Added websocket commands and form auto-completion',
            'Navigation: Overhauled router hooks and history management',
            'API: Enhanced error response handling and logging safety',
            'Testing: Added regression tests for user registration flow',
            'Config: Made base font size configurable via validation',
            'Database: Fixed deterministic user loading on app restart',
        ],
    },
    'v0.2.1': {
        heading: 'Stability improvements, iOS compatibility, and background sync optimization',
        uxNotes: [
            'UI: Fixed header bar layout issues on newer iOS versions',
            'Sync: Improved performance by clearing local data after successful upload',
        ],
        developerNotes: [
            'Build: Migrated Python dependency management from Poetry to uv',
            'Backend: Upgraded Django and fixed version compatibility issues',
            'App: Added database migrations for nullable sensor data',
            'Testing: Added unit tests for bulk data synchronization',
            'Deps: Upgraded react-native-screens and backend dependencies',
            'Dev: Improved development environment setup and logging',
        ],
    },
    'v0.2.0': {
        heading: 'Setup improvements, HR accuracy enhancements, and strengthened backend security',
        uxNotes: [
            'Setup: Refined instructions, visuals, and overall onboarding flow',
            'Live ECG: Improved heart rate calculation accuracy',
            'Dashboard: Optimized battery icon placement for better visibility',
            'Notifications: Added email alerts for new clinic enrollments',
            'Profile: Fixed bug when saving assigned clinic information',
        ],
        developerNotes: [
            'Security: Enhanced backend authorization controls and access guards',
            'Reports: Implemented initial report generation endpoints and emails',
            'Experiments: Added B-Secur HeartKey playground and analysis notebook',
            'Testing: Expanded backend test coverage and schema validation',
            'Maintenance: Removed legacy firmware testing mode and improved linting',
            'Documentation: Added comprehensive new developer documentation',
        ],
    },
    'v0.1.11': {
        heading: 'Improved beat detection accuracy, waveform rendering, and support resources',
        uxNotes: [
            'Heart Rate: Overhauled beat detection algorithm for improved accuracy',
            'Waveform: Smoother rendering and fixed display scaling issues',
            'FAQ: Added live search, categories, and updated content',
            'Support: Added Privacy Policy, TOS, and improved styling',
        ],
        developerNotes: [
            'Algorithms: Integrated C++ Pan-Tompkins QRS detection via Nitro',
            'Debugging: Added live beat visualizer and enhanced BLE packet debugger',
            'Testing: Improved isomorphic test cases and simulation accuracy',
            'Build: Enhanced cross-compilation support and scripting portability',
        ],
    },
    'v0.1.10': {
        heading: 'Overhaul device setup workflow, update simulator data',
        uxNotes: [
            'Device Setup: Overhauled interactive pairing steps and images',
            'Changelog: Added release notes on new build',
            'Live Data: Adjusted duration and daily rate limits',
            'UI: Updated live waveform trigger icon',
        ],
        developerNotes: [
            'Demo: Added demo reset tool and command',
            'Simulator: Updated CSV parser and data exports',
            'Tests: Updated live data restriction tests',
        ],
    },
    'v0.1.9': {
        heading: 'Overhauled setup and navigation, plus improved offline support and testing',
        uxNotes: [
            'Device Setup: Overhauled workflow details to align with IFU',
            'Navigation: Major router overhaul for improved stability and flow',
            'Live Data: Added rate-limiting warnings and refresh button soft-disable',
            'Connectivity: Added user notifications for prolonged internet outages',
            'Compatibility: Implemented checks and errors for incompatible OS versions',
            'Profile: Added configured recording duration and improved date legibility',
            'UI Polish: Fixed text wrapping, shadows, and loading overlay behavior',
            'Error Handling: Improved behavior of error bars and error pages',
            'Email: Updated email templates based on feedback',
            'Logic: Updated elapsed duration calculation to use connection time',
        ],
        developerNotes: [
            'Testing: Significantly expanded test coverage and improved test utilities',
            'Mocks: Revamped device simulation and mock ID handling',
            'Debugging: Enhanced state debugger and added manual error triggers',
            'Logging: Added warnings for routing issues and error logs',
            'Refactoring: Reduced enum usage and refactored BLE setting logic',
            'Stability: Fixed various regressions and Jest teardown issues',
        ],
    },
    'v0.1.8': {
        heading: 'UX polish for Onboarding, Symptoms, and Navigation',
        uxNotes: [
            'Get Started: Improved button styling and reduced shadow',
            'Symptoms: Improved deletion modal and action button spacing',
            'Login: Code entry field appears only after request',
            'Navigation: Fixed navigation stack reset after logout',
            'Pairing: Updated help page content and layout',
            'FAQ: Fixed typos and updated expand icon colors',
            'Error Handling: Added user-friendly content for generic errors',
        ],
        developerNotes: [
            'Build: Added auto-staging for version bumps; fixed scripts',
            'Error Handling: Added hook to trigger global error boundary',
            'Linting: Fixed configuration and resolved outstanding issues',
            'Settings: Clarified text for data clearing preference',
            'Dependencies: Added expo-linear-gradient package',
        ],
    },
    'v0.1.7': {
        heading: 'Visual polish, improved error handling, and rebranding',
        uxNotes: [
            'Branding: Updated application name to PulseTape ECG',
            'Error Handling: Expanded error pages and reduced login noise',
            'Layout: Improved detailed spacing for FAQ and global header',
            'Styling: Fixed waveform background contrast and sidebar navigation',
        ],
        developerNotes: ['Utilities: Added color string generation helper function'],
    },
    'v0.1.6': {
        heading: 'Usability improvements for Login, Date Picker, and Symptom Entry',
        uxNotes: [
            'Symptom Entry: Enforced single selection and improved mobile layout',
            'Login: Reduced layout shift during OTP entry',
            'Date Picker: Improved save button behavior and mobile layout',
            'UI: Standardized active and inactive button colors',
        ],
        developerNotes: ['Maintenance: Version bump and merge of UX feedback PR'],
    },
    'v0.1.5': {
        heading: 'UX refinements for Pairing, Dashboard, and Emails',
        uxNotes: [
            'Dashboard: Auto-runs live data on initial device open',
            'Email: Improved styling for better readability',
            'Pairing: Adjusted spacing and sizing for better usability',
            'Instructions: Improved device disposal instructions',
        ],
        developerNotes: [
            'Testing: Expanded Skia mocks for better test coverage',
            'Tooling: Improved version string commands',
        ],
    },
    'v0.1.4': {
        heading: 'Battery monitoring, readability improvements, and enhanced UI components',
        uxNotes: [
            'Dashboard: Added HMD battery level indicator',
            'Support Page: Improved layout, spacing, and scrolling behavior',
            'Datepicker: Updated interface for easier date selection',
            'Login: Cleaned up workflow and improved OTP visibility',
            'Readability: Increased font sizes for text and buttons',
            'Symptom Reporting: Improved styling and activity selector UI',
        ],
        developerNotes: [
            'Refactor: Namespaced backend types for better organization',
            'Data: Improved user data synchronization and merging logic',
            'Analytics: Implemented live data stream usage tracking',
            'Dependencies: Added datetimepicker library and updated native builds',
        ],
    },
    'v0.1.3': {
        heading: 'UX refinements, connectivity fixes, and developer tooling improvements',
        uxNotes: [
            'Connectivity: Improved pairing, auto-connect, and record handling reliability',
            'Symptom Reporting: Workflow improvements and visual polish',
            'Dashboard: Visual refinements and waveform consistency updates',
            'Navigation: Removed home button and updated disposal workflow',
            'Onboarding: Revised clinic selection and initial error handling UX',
            'Support: Updated support button to full-width menu style',
            'UI: Fixed various clipping, spacing, and icon rendering issues',
        ],
        developerNotes: [
            'Firmware: Improved testing tools, memory usage, and debug options',
            'DX: Restored isomorphic setup and general DevOps improvements',
            'Refactor: Type improvements and navigation logic updates',
            'Error Handling: General infrastructure improvements for error management',
        ],
    },
    'v0.1.2': {
        heading: 'Firmware testing mode, stability fixes, and improved developer tools',
        uxNotes: [
            'Login: Fixed redirects and action button behavior',
            'Stability: Fixed crash occurring on first application launch',
        ],
        developerNotes: [
            'Firmware: Implemented dedicated firmware testing mode and workflow',
            'DX: Added demo mode, new commands, and improved logging',
            'Testing: Added API mocks and improved auto-connect hooks',
            'Database: Corrected migration order to prevent initialization crashes',
            'API: Refactored backend API structure',
            'Dependencies: Added pandas for development workflows',
        ],
    },
    'v0.1.1': {
        heading: 'MVP Polish, HeartKey Prep, & Infrastructure Hardening',
        uxNotes: [
            'Authentication: Overhauled OTP flow and improved login/registration usability',
            'Pairing: Added confirmation prompts, help page, and status visibility',
            'Visuals: Updated icons, waveform color, and aligned UI with Figma',
            'Device Setup: Re-added clinic code step; improved connection handling',
            'Onboarding: Added animated Tips page and legal disclaimer popup',
            'Alerts: New sticky alert bar and popup-style toast notifications',
            'Dashboard: Simplified layout and added time-remaining fuel gauge',
            'Symptoms: Enhanced symptom reporting list and editor interface',
        ],
        developerNotes: [
            'Debugging: Added state debugger, central logging, and remote upload',
            'Simulation: Enhanced simulator for battery, signal, and connection testing',
            'Builds: Automated SBOM generation, versioning, and build info integration',
            'Data Sync: Implemented HDF5 export and offline data synchronization',
            'Testing: Expanded Jest coverage; fixed async testing infrastructure',
            'Backend: Centralized logging API and HeartKey integration preparation',
            'Infrastructure: Optimized Docker/Nginx configuration and container setups',
            'Config: Added developer overrides for backend URLs and simulation',
        ],
    },
    'v0.1.0': {
        heading: 'Initial MVP Internal Release',
        uxNotes: [
            'Initial implementation of device pairing / setup workflows',
            'BLE communication implementation',
            'BLE authentication / encryption implementation',
            'Initial UX build out',
            'Initial implementation of custom waveform renderer',
            'Add notification system',
            'Initial implementation of symptom tracker',
            'Initial implementation of (multiple) data sync mechanisms',
            'Implement profile editor, clinic code association',
            'Implement user registration, login, OTP emails',
        ],
        developerNotes: [
            'Scaffold out frontend project structure, build system, scripting',
            'Scaffold out backend project structure, runtime, testing infrastructure',
            'Build out local reactive state, data store',
            'Build out local database, migrations',
            'Build out BLE debugger UX / dev-tools',
            'Initial build out of embedded emulator / simulator',
            'Implementation of BLE logic layer, communication',
            'Build out mobile app test infrastructure, tests',
        ],
    },
};
