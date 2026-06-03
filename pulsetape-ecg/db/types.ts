import type { InferSelectModel } from 'drizzle-orm';
import {
    deviceCheckInTable,
    deviceDataTransferRecordsTable,
    deviceTable,
    liveDataStreamUsageTable,
    recordedSamplesTable,
    recordingSessionsTable,
    recordingStudiesTable,
    symptomTrackerTable,
    userTable,
} from './schema';

/**
 * Local DB / in-app DB types are exported under a namespace to avoid confusion
 * with Django models / OpenAPI schema models
 */
export namespace LocalDBModels {
    export type User = InferSelectModel<typeof userTable>;
    export type Device = InferSelectModel<typeof deviceTable>;
    export type LiveDataStreamRecord = InferSelectModel<typeof liveDataStreamUsageTable>;
    export type DeviceCheckIn = InferSelectModel<typeof deviceCheckInTable>;
    export type DeviceDataTransferRecord = InferSelectModel<typeof deviceDataTransferRecordsTable>;
    export type RecordingStudy = InferSelectModel<typeof recordingStudiesTable>;
    export type RecordingSession = InferSelectModel<typeof recordingSessionsTable>;
    export type RecordedSample = InferSelectModel<typeof recordedSamplesTable>;
    export type Symptom = InferSelectModel<typeof symptomTrackerTable>;
}

export const DURATION_MODES = {
    /**
     * The default state; when the recording session should last as long as
     * possible / 2 weeks.
     */
    notConfigured: 'NOT_CONFIGURED',
    ecg24hr: 'ECG-24_HOUR',
    ecg48hr: 'ECG-48_HOUR',
} as const;
