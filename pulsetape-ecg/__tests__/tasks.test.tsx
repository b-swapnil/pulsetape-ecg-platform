import {
    ContiguousSampleChunk,
    recordedSamplesTable,
    recordingSessionsTable,
    recordingStudiesTable,
} from '@/db/schema';
import { LocalDBModels } from '@/db/types';
import { drizzleDb, userState } from '@/store';
import { runServerSync } from '@/tasks';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { eq } from 'drizzle-orm';
import { assert } from 'es-toolkit';
import { uniqueId } from 'es-toolkit/compat';
import { createSimulatedTestEnvironment, SimulatedTestEnv } from '../testUtils';

let mockEnv: SimulatedTestEnv;
let studyRecord: LocalDBModels.RecordingStudy;
let sessionRecord: LocalDBModels.RecordingSession;

const createMinimalChunk = (): ContiguousSampleChunk => ({
    samples: [[10, 100]],
    sample_id_start: 0,
    sample_id_end: 9,
    droppedSampleCount: { emptyBlock: 0, other: 0 },
    observedSampleCount: 10,
    droppedTotalMicroSeconds: { emptyBlock: 0, other: 0 },
    observedTotalMicroSeconds: 25000,
    totalMicroSeconds: 25000,
    observedSampleRateHz: 400,
});

const insertTestSample = async (sessionId: string) => {
    const chunk = createMinimalChunk();
    const [sample] = await drizzleDb
        .insert(recordedSamplesTable)
        .values({
            session_id: sessionId,
            sensor_type_id: 0,
            chunks: [chunk],
            sample_rate_in_hertz: 400,
            sample_id_start: chunk.sample_id_start,
            start_timestamp_relative_micro_second: 0,
            sample_id_end: chunk.sample_id_end,
            end_timestamp_relative_microsecond: 25000,
        })
        .returning();
    return sample;
};

beforeEach(async () => {
    mockEnv = await createSimulatedTestEnvironment({ preConnectDevice: true });
    assert(mockEnv.deviceRecord, 'Device record must exist');
    assert(userState.localDb, 'User must be seeded');

    const userId = userState.localDb.id;
    const deviceId = mockEnv.deviceRecord.id;

    [studyRecord] = await drizzleDb
        .insert(recordingStudiesTable)
        .values({
            user: userId,
            device: deviceId,
            started_at: new Date(),
            remote_copy_id: uniqueId(),
            sync_up_to_date: true,
        })
        .returning();

    [sessionRecord] = await drizzleDb
        .insert(recordingSessionsTable)
        .values({
            user: userId,
            device: deviceId,
            study_id: studyRecord.id,
        })
        .returning();
});

describe('runServerSync', () => {
    test('syncs unsynced samples to the backend', async () => {
        let sample = await insertTestSample(sessionRecord.id);
        expect(sample.sync_up_to_date).toBe(false);

        let lastProgress = -1;
        await runServerSync({
            study: studyRecord,
            onProgressUpdate: (pct) => {
                lastProgress = pct;
            },
        });

        expect(lastProgress).toBe(1);

        const updatedSample = await drizzleDb.query.recordedSamplesTable.findFirst({
            where: eq(recordedSamplesTable.id, sample.id),
        });
        assert(updatedSample, 'Sample should still exist after sync');
        expect(updatedSample.sync_up_to_date).toBe(true);
        expect(updatedSample.chunks).toBe(null);
    });
});
