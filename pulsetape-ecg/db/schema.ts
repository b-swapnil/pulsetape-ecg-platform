import type {
    SensorKey as _SensorKey,
    ComputedSampleTrackingInfo,
    ParsedShapeOfSensor,
    Sensors,
    XMDSetting__Readable,
    XMDSettingToParsedReadShape,
} from '@/common/ble_spec';
import { RLEPackedArray } from '@/utils/buffers';
import { Buffer as RNBuffer } from '@craftzdog/react-native-buffer';
import { relations } from 'drizzle-orm';
import { customType, int, integer, real, SQLiteColumnBuilderBase, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppStateStatus } from 'react-native';
import uuid from 'react-native-uuid';

const AppStateStatusEnumValue = [
    'active',
    'background',
    'inactive',
    'unknown',
    'extension',
] as const satisfies Array<AppStateStatus>;

type GenericTableSchema = Record<string, SQLiteColumnBuilderBase>;

/**
 * Abstraction layer over binary blob conversion details that are more complicated
 * due to RN's divergence from standard buffers
 */
const rnBlob = customType<{
    data: RNBuffer;
    driverData: Uint8Array;
}>({
    dataType() {
        return 'blob';
    },
    fromDriver(buffer) {
        return RNBuffer.from(buffer);
    },
    toDriver(buffer) {
        return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length);
    },
});

const FieldsToSupportRemoteSync = {
    /**
     * The ID (i.e. primary key UUID) of this item, *in the* ***remote*** database
     */
    remote_copy_id: text(),
    /**
     * Is the local copy (app / sqlite) in sync with the remote (Django)?
     *
     * Gets auto-set to false whenever the row is modified, unless manually specified
     */
    sync_up_to_date: integer({ mode: 'boolean' })
        .default(false)
        .$onUpdateFn(() => false),
};

const BaseModel = {
    // There is no auto-uuid type, so we have to manually set it
    id: text()
        .$defaultFn(() => uuid.v4())
        .primaryKey(),
    // Timestamps
    createdAt: int({ mode: 'timestamp_ms' })
        .$defaultFn(() => new Date())
        .notNull(),
    modifiedAt: int({ mode: 'timestamp_ms' })
        .$defaultFn(() => new Date())
        .$onUpdateFn(() => new Date()),
    // Technically, not *every* model will need to support syncing to the backend, but
    // the vast majority will, and it doesn't hurt to have on those that don't
    ...FieldsToSupportRemoteSync,
} satisfies GenericTableSchema;

export const userTable = sqliteTable('users', {
    ...BaseModel,
    first_name: text().notNull(),
    last_name: text().notNull(),
    email: text().notNull().unique(),
    phone_number: text().notNull(),
    // YYYY-MM-DD
    date_of_birth: text().notNull(),
    sex_at_birth: text().notNull(),
    email_confirmed: int({ mode: 'boolean' })
        .$defaultFn(() => false)
        .notNull(),
    auth_token: text({ mode: 'json' }).$type<{
        token: string;
        expires_at_ms: number;
    }>(),
});

const userRelation = text('user_id')
    .references(() => userTable.id, { onDelete: 'cascade' })
    .notNull();

export const deviceTable = sqliteTable('devices', {
    ...BaseModel,
    // System info / device internals
    firmware_version: text().notNull(),
    /**
     * @example '7f60f2621efc980f'
     */
    deviceIdHex: text().notNull().unique(),
    deviceIdRaw: rnBlob({ mode: 'buffer' }).notNull(),
    serial_number: rnBlob({ mode: 'buffer' }).notNull(),
    manufacturing_data: rnBlob({ mode: 'buffer' }).notNull(),
    // OS-level
    bleUUID: text().notNull().unique(),
    name: text(),
    localName: text(),
    /**
     * Assumed to be stable across the lifetime of the device
     */
    ecg_sample_rate_hz: real().notNull(),
    /**
     * If null (default), indicates that the device has not yet been configured
     */
    configuredSessionDurationInHours: int(),
    /**
     * If true, indicates that any ER-focused features (ad-hoc report
     * generation, etc.) should be disabled.
     */
    er_mode_disabled: integer({ mode: 'boolean' }).default(true).notNull(),
    /**
     * Stored auth key for re-connecting with HMD
     */
    auth_2_stored_hash: rnBlob({ mode: 'buffer' }),
    /**
     * If set, indicates at what point the power OFF command has been sent to the
     * HMD and it should be considered decommissioned / disposed
     */
    terminated_at: int({ mode: 'timestamp_ms' }),
});

const deviceRelation = text('device_id')
    .references(() => deviceTable.id, { onDelete: 'cascade' })
    .notNull();

export type CheckInConnectionDetails = {
    rssi: number | null;
} & Partial<Pick<XMDSettingToParsedReadShape, 'BATTERY_STATUS' | 'MEMORY_STATUS'>>;

const CheckInInitiators = ['USER', 'APP_BACKGROUND_TASK', 'APP_FOREGROUND', 'HMD'] as const;
export type CheckInInitiator = (typeof CheckInInitiators)[number];

export const deviceCheckInTable = sqliteTable('device_check_ins', {
    ...BaseModel,
    device: deviceRelation,
    connected: int({ mode: 'boolean' }).notNull(),
    initiator: text({ enum: CheckInInitiators }).notNull(),
    appStateStatus: text({ enum: AppStateStatusEnumValue }).notNull(),
    step_count_synced: int({ mode: 'boolean' }).default(false).notNull(),
    temperature_synced: int({ mode: 'boolean' }).default(false).notNull(),
    // Note: No need to record things like sample indexes, since these are tracked
    // along with the actual values in `recorded_samples`
    ecg_data_synced: int({ mode: 'boolean' }).default(false).notNull(),
    sync_details: text({ mode: 'json' }),
    // Optional, depending on connection and what gets fetched
    connection_details: text({ mode: 'json' }).$type<CheckInConnectionDetails>(),
});

const DeviceDataTransferOutcomes = ['SUCCESS', 'FAILED_TO_START', 'TIMEOUT_REACHED', 'UNKNOWN_ERROR'] as const;

export const deviceDataTransferRecordsTable = sqliteTable('device_data_transfer_records', {
    ...BaseModel,
    // Relationships
    device: deviceRelation,
    device_check_in_id: text('device_check_in_id').references(() => deviceCheckInTable.id, { onDelete: 'cascade' }),
    session_id: text('session_id').references(() => recordingSessionsTable.id, { onDelete: 'cascade' }),

    // Setup / config
    reqStartIdx: int().notNull(),
    reqSampleCount: text(),
    maxBatchSize: int(),
    maxRunTimeMs: int(),

    // Tracking info
    triggered_at: integer({ mode: 'timestamp_ms' }).notNull(),
    started_at: integer({ mode: 'timestamp_ms' }).notNull(),
    ended_at: integer({ mode: 'timestamp_ms' }).notNull(),
    consumedRunTimeMs: int().notNull(),
    totalRequestsMadeCount: int().notNull(),
    transfer_details: text({ mode: 'json' }),

    // Final outcome
    status: text({ enum: DeviceDataTransferOutcomes }).notNull(),
    exception: text(),
});

export const recordingStudiesTable = sqliteTable('recording_study', {
    ...BaseModel,
    user: userRelation,
    device: deviceRelation,
    started_at: integer({ mode: 'timestamp_ms' }).notNull(),
    // This can be used dual-purpose, as both the timestamp, and a flag to indicate
    // that this study is complete and cannot be reused
    ended_at: integer({ mode: 'timestamp_ms' }),
});

export const recordingSessionsTable = sqliteTable('recording_sessions', {
    ...BaseModel,
    user: userRelation,
    device: deviceRelation,
    study_id: text('study_id')
        .references(() => recordingStudiesTable.id, { onDelete: 'cascade' })
        .notNull(),
});

/**
 * Data points are time-based and should be represented as contiguous chunks.
 *
 * It is assumed that _within_ a single chunk, each data point is x +/- 1 from
 * its neighbor, but _between_ chunks, there might be gaps of x size
 */
export type ContiguousSampleChunk<SensorKey extends _SensorKey = 'ECG'> = ComputedSampleTrackingInfo & {
    samples: RLEPackedArray<ParsedShapeOfSensor<Sensors[SensorKey]>['data'][number] | null>;
};

export const recordedSamplesTable = sqliteTable('recorded_samples', {
    ...BaseModel,
    session_id: text('session_id')
        .references(() => recordingSessionsTable.id, { onDelete: 'cascade' })
        .notNull(),
    sensor_type_id: integer().notNull(),
    chunks: text({ mode: 'json' }).$type<Array<ContiguousSampleChunk>>(),
    sample_rate_in_hertz: integer().notNull(),
    /**
     * From the very first sample, of the very first chunk
     */
    sample_id_start: integer().notNull(),
    /**
     * From the very first sample, of the very first chunk
     */
    start_timestamp_relative_micro_second: integer().notNull(),
    /**
     * From the very last sample, of the very last chunk
     */
    sample_id_end: integer().notNull(),
    /**
     * From the very last sample, of the very last chunk
     */
    end_timestamp_relative_microsecond: integer().notNull(),
});

export const liveDataStreamUsageTable = sqliteTable('live_data_stream_usage', {
    ...BaseModel,
    device: deviceRelation,
    max_duration_seconds: integer(),
    user_initiated: integer({ mode: 'boolean' }).notNull(),
    min_sample_count: integer(),
    started_at: integer({ mode: 'timestamp_ms' }).notNull(),
    // Nullable, in instances where this is still running
    ended_at: integer({ mode: 'timestamp_ms' }),
    retrieved_sample_count: integer(),
});

export type SettingValuesOverTime<SettingKey extends XMDSetting__Readable['key'] = 'MEMORY_STATUS'> = Array<{
    value: XMDSettingToParsedReadShape[SettingKey];
    timestamp_millisecond: number;
}>;

export const recordedSettingValuesTable = sqliteTable('recorded_setting_values', {
    ...BaseModel,
    session_id: text('session_id')
        .references(() => recordingSessionsTable.id, { onDelete: 'cascade' })
        .notNull(),
    setting_id: integer().notNull(),
    data: text({ mode: 'json' }).$type<Array<SettingValuesOverTime>>().notNull(),
});

export const samplesToSessionRelationships = relations(recordedSamplesTable, ({ one, many }) => ({
    session: one(recordingSessionsTable, {
        relationName: 'sample_to_sessions',
        references: [recordingSessionsTable.id],
        fields: [recordedSamplesTable.session_id],
    }),
}));

export const sessionToSamplesRelationships = relations(recordingSessionsTable, ({ one, many }) => ({
    samples: many(recordedSamplesTable, {
        relationName: 'sample_to_sessions',
    }),
}));

/**
 * WARNING: This enum is mostly enforced through static-typing, so care should
 * be taken when changing (e.g., write migrations if product has existing users)
 */
export const SYMPTOM_TYPES = [
    'CHEST_PAIN',
    'FAINTING',
    'RACING_HEART',
    'SHORTNESS_OF_BREATH',
    'PALPITATIONS',
    'DIZZINESS',
    'FATIGUE',
] as const;
export type Symptom = (typeof SYMPTOM_TYPES)[number];

export const symptomTrackerTable = sqliteTable('symptom_tracker', {
    ...BaseModel,
    symptom_type: text({ mode: 'json' }).notNull().$type<{
        list: Symptom[];
    }>(),
    session_id: text('session_id')
        .references(() => recordingSessionsTable.id, { onDelete: 'cascade' })
        .notNull(),
    origin: text({ enum: ['system', 'patient'] }).notNull(),
    /**
     * For system-generated symptoms / events, patients have to confirm or reject created
     * symptoms.
     *
     * A `null` value indicates that this system-generated symptom has been neither confirmed or rejected;
     * it still needs to be acknowledged by the patient
     *
     * For patient-created symptoms, this is automatically set to true (since it is implicit that
     * if a user manually records a symptom, they are asserting it is valid)
     */
    patient_confirmed_validity: integer({ mode: 'boolean' }).default(false),
    patient_indicated_physical_activity: integer({ mode: 'boolean' }).default(false).notNull(),
    estimated_time_milliseconds: integer({ mode: 'timestamp_ms' }).notNull(),
    patient_notes: text(),
});

export const LOG_LEVELS = ['CRITICAL', 'ERROR', 'WARNING', 'INFO', 'DEBUG', 'NOTSET'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const internalLogMessagesTable = sqliteTable('internal_log_messages', {
    ...BaseModel,
    message: text('message').notNull(),
    level: text({ enum: LOG_LEVELS }).default('INFO').notNull(),
    source: text(),
});

export const simpleKeyValueStoreTable = sqliteTable('simple_key_value_store', {
    key: text().primaryKey().notNull(),
    value: text(),
    // Note: Not using `...BaseModel`, since we don't need most fields
    createdAt: int({ mode: 'timestamp_ms' })
        .$defaultFn(() => new Date())
        .notNull(),
    modifiedAt: int({ mode: 'timestamp_ms' })
        .$defaultFn(() => new Date())
        .$onUpdateFn(() => new Date()),
});
