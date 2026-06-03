// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import journal from './meta/_journal.json';
import m0000 from './0000_init.sql';
import m0001 from './0001_add-live-data-stream-usage-tracking.sql';
import m0002 from './0002_make-chunks-nullable.sql';
import m0003 from './0003_add-device-ecg-sample-rate.sql';

export default {
    journal,
    migrations: {
        m0000,
        m0001,
        m0002,
        m0003,
    },
};
