import { APP_NAME, ENABLE_DB_LOGGING } from '@/constants';
import { internalLogMessagesTable, type LogLevel as AppLogLevel } from '@/db/schema';
import { API } from '@/utils/api';
import {
    getConsoleSink,
    getLogger,
    getTextFormatter,
    configure as logTapeConfigure,
    LogLevel as LogTapeLogLevel,
} from '@logtape/logtape';
import { drizzleDb, IS_DEV, IS_REACT_NATIVE, IS_TEST } from './isomorphic';

export const APP_NAME_LOGGER = APP_NAME.replace(/ /g, '-');

const localDBFormatter = getTextFormatter({
    category: ':',
});

const LogTapeLevelToPythonLevel = {
    fatal: 'CRITICAL',
    error: 'ERROR',
    warning: 'WARNING',
    info: 'INFO',
    debug: 'DEBUG',
    trace: 'DEBUG',
} satisfies Record<LogTapeLogLevel, AppLogLevel>;

const COMMON_SINKS = IS_REACT_NATIVE ? ['console', 'localDB', 'centralRemote'] : ['console'];

logTapeConfigure({
    sinks: {
        console: getConsoleSink({
            formatter: getTextFormatter({
                timestamp: 'rfc3339',
                category: ':',
                value: (v) => {
                    if (v instanceof Error) {
                        return v.stack || v.message;
                    }
                    if (typeof v === 'object') {
                        try {
                            return JSON.stringify(v, null, 2);
                        } catch {
                            return '[Object]';
                        }
                    }
                    return v + '';
                },
            }),
        }),
        /**
         * This sink saves log messages to the local database (sqlite), but
         * only in dev mode. This is useful for things like background activity
         * tracking or crash analysis, where an interactive debugger and/or
         * streaming logs might be trickier to persist.
         */
        localDB: (logRecord) => {
            if (!IS_DEV || !ENABLE_DB_LOGGING) {
                return;
            }
            const message = localDBFormatter(logRecord);
            if (!message) {
                return;
            }

            drizzleDb
                .insert(internalLogMessagesTable)
                .values({
                    message,
                    source: logRecord.category.join(':'),
                    level: LogTapeLevelToPythonLevel[logRecord.level],
                })
                .execute();
        },
        /**
         * This sink POSTs log messages to the central logging API, with automated metadata
         *
         * The POST operation is wrapped in a `try {}` to avoid an infinite logging loop
         */
        centralRemote: (logRecord) => {
            try {
                if (
                    !(
                        logRecord.level === 'error' ||
                        logRecord.level === 'fatal' ||
                        (IS_DEV && logRecord.level === 'warning')
                    )
                ) {
                    return;
                }
                const message = localDBFormatter(logRecord);
                if (!message) {
                    return;
                }
                API.log({
                    log_level: LogTapeLevelToPythonLevel[logRecord.level],
                    message,
                    extra_details: Object.keys(logRecord.properties || {}).length
                        ? JSON.stringify(logRecord.properties)
                        : undefined,
                });
            } catch {}
        },
    },
    loggers: [
        {
            category: APP_NAME_LOGGER,
            lowestLevel: IS_DEV || IS_TEST ? 'trace' : 'warning',
            sinks: COMMON_SINKS,
        },
        {
            category: [APP_NAME_LOGGER, 'ble'],
            lowestLevel: IS_TEST ? 'debug' : IS_DEV ? 'info' : 'error',
            sinks: COMMON_SINKS,
            parentSinks: 'override',
        },
        {
            category: [APP_NAME_LOGGER, 'tasks'],
            lowestLevel: IS_DEV || IS_TEST ? 'debug' : 'warning',
            sinks: COMMON_SINKS,
            parentSinks: 'override',
        },
    ],
});

export const RootLogger = getLogger(APP_NAME_LOGGER);
export const BLELogger = RootLogger.getChild('ble');
export const TaskLogger = RootLogger.getChild('tasks');
