import { recordingStudiesTable, userTable } from '@/db/schema';
import { LocalDBModels } from '@/db/types';
import { drizzleDb, getRecordingStudy, userState } from '@/store';
import { APIJSONRequestBody, APIJSONResponse } from '@/types';
import { API } from '@/utils/api';
import { getMobileDeviceAlias } from '@/utils/misc';
import { isNull } from 'drizzle-orm';
import { uniqueId } from 'es-toolkit/compat';
type RealAPI = typeof API;

const generateMockedAutoColumns = () => {
    const now = new Date();
    return {
        created_date: now.toISOString(),
        modified_date: now.toISOString(),
    };
};

type DeviceRegistrationResponse = Awaited<ReturnType<typeof API.registerDevice>>;

// const _MockServerDB = {
//     devices: {} as Record<string, DeviceRegistrationResponse['device']>,
//     mobile_app_profiles: {} as Record<string, DeviceRegistrationResponse['mobile_app_profile']>,
//     recording_studies: {} as Record<string, DeviceRegistrationResponse['recording_study']>,
// };

const generateUserMocks = ({
    userId,
    userData,
}: {
    userId?: string;
    userData:
        | (LocalDBModels.User & { phone_name_or_id: string })
        | APIJSONRequestBody<'POST', '/api/mobile/registration'>;
}) => {
    const now = new Date();
    let mockUserId = userId || uniqueId();
    if (userData && 'remote_copy_id' in userData && userData.remote_copy_id) {
        mockUserId = userData.remote_copy_id;
    }
    const mockSession = {
        session_key: uniqueId(),
        expires_at_ms: now.getTime() + 1000 * 60 * 60 * 24 * 7,
    };
    const mockServerResponse: APIJSONResponse<'POST', '/api/mobile/registration', 201> = {
        user_id: mockUserId,
        user: {
            ...userData,
            ...generateMockedAutoColumns(),
            id: mockUserId,
            clinics: [],
            is_active: true,
            is_staff: false,
            is_superuser: false,
            groups: [],
            user_permissions: [],
        },
        session: {
            session_key: mockSession.session_key,
            expires_at: new Date(mockSession.expires_at_ms).toISOString(),
        },
        mobile_app_profile: {
            id: uniqueId(),
            phone_name_or_id: userData.phone_name_or_id,
            user_id: mockUserId,
        },
    };

    return mockServerResponse;
};

export const MockAPI = {
    register: async (formData) => {
        const { phone_number } = formData;
        const now = new Date();

        const mockUserId = uniqueId();
        const mockSession = {
            session_key: uniqueId(),
            expires_at_ms: now.getTime() + 1000 * 60 * 60 * 24 * 7,
        };
        const mockServerResponse: APIJSONResponse<'POST', '/api/mobile/registration', 201> = {
            user_id: mockUserId,
            user: {
                ...formData,
                ...generateMockedAutoColumns(),
                id: mockUserId,
                clinics: [],
                is_active: true,
                is_staff: false,
                is_superuser: false,
                groups: [],
                user_permissions: [],
            },
            session: {
                session_key: mockSession.session_key,
                expires_at: new Date(mockSession.expires_at_ms).toISOString(),
            },
            mobile_app_profile: {
                id: uniqueId(),
                phone_name_or_id: formData.phone_name_or_id,
                user_id: mockUserId,
            },
        };

        const user = (
            await drizzleDb
                .insert(userTable)
                .values({
                    ...formData,
                    phone_number: phone_number || '',
                    auth_token: {
                        token: mockSession.session_key,
                        expires_at_ms: mockSession.expires_at_ms,
                    },
                })
                .returning()
        )[0];

        userState.localDb = user;
        userState.server = mockServerResponse.user;
        userState.mobileProfile = {
            phone_name_or_id: mockServerResponse.mobile_app_profile.phone_name_or_id,
            remote_copy_id: mockServerResponse.mobile_app_profile.id!,
        };

        return user;
    },
    registerDevice: async (data) => {
        const now = new Date();
        const phone_name_or_id = await getMobileDeviceAlias();
        const configured_session_duration_in_hours = 14 * 24;

        const mockData = {
            device: {
                ...data.device,
                configured_session_duration_in_hours,
                ...generateMockedAutoColumns(),
                mobile_app_profile_id: data.mobile_app_profile_id,
                mobile_app_profile: data.mobile_app_profile_id,
            },
            recording_study: {
                id: uniqueId(),
                started_at: now.toISOString(),
            },
            mobile_app_profile: {
                id: uniqueId(),
                phone_name_or_id,
                user_id: '',
            },
        } satisfies DeviceRegistrationResponse;

        return mockData;
    },
    endStudy: async (device_remote_copy_id) => {
        const localStudyRecord = await drizzleDb.query.recordingStudiesTable.findFirst({
            where: isNull(recordingStudiesTable.ended_at),
        });
        if (!localStudyRecord) {
            throw new Error('No active study');
        }
        const ended_at = new Date();
        await drizzleDb
            .update(recordingStudiesTable)
            .set({
                ended_at,
            })
            .where(isNull(recordingStudiesTable.ended_at));
        return {
            id: localStudyRecord.remote_copy_id!,
            started_at: localStudyRecord.started_at.toISOString(),
            ended_at: ended_at.toISOString(),
        };
    },
    getMobileUserInfo: async () => {
        const user = await drizzleDb.query.userTable.findFirst();
        if (!user) {
            throw new Error('No mock users exist');
        }
        const phone_name_or_id = await getMobileDeviceAlias();
        const localRecordingStudy = await getRecordingStudy();
        const mocks = generateUserMocks({ userData: { ...user, phone_name_or_id } });
        return {
            ...mocks,
            recording_study: {
                id: localRecordingStudy.remote_copy_id!,
                started_at: localRecordingStudy.started_at.toISOString(),
                ended_at: localRecordingStudy.ended_at?.toISOString() || null,
            },
        };
    },
    getLatestStudy: async (device_remote_copy_id) => {
        const localStudyRecord = await drizzleDb.query.recordingStudiesTable.findFirst({
            where: isNull(recordingStudiesTable.ended_at),
        });
        if (!localStudyRecord) {
            return undefined;
        }
        return {
            id: localStudyRecord.remote_copy_id!,
            started_at: localStudyRecord.started_at.toISOString(),
            ended_at: localStudyRecord.ended_at?.toISOString(),
        };
    },
    client: {
        use: () => {},
        POST: async (path: string, options?: { body?: unknown }) => {
            if (path === '/api/mobile/bulk-sync') {
                return mockBulkSyncEndpoint(options?.body as BulkSyncRequestBody);
            }
            throw new Error(`MockAPI.client.POST: unhandled path "${path}"`);
        },
    } as RealAPI['client'],
} satisfies Partial<RealAPI>;

type BulkSyncRequestBody = {
    sample_data?: Array<{ sync_id: string }>;
    symptoms?: Array<{ sync_id: string }>;
};

const mockBulkSyncEndpoint = (body: BulkSyncRequestBody) => {
    const sampleSyncMap: Record<string, string> = {};
    for (const sample of body.sample_data ?? []) {
        sampleSyncMap[uniqueId()] = sample.sync_id;
    }
    const symptomSyncMap: Record<string, string> = {};
    for (const symptom of body.symptoms ?? []) {
        symptomSyncMap[uniqueId()] = symptom.sync_id;
    }
    return {
        data: {
            sync_maps: {
                samples: sampleSyncMap,
                symptoms: symptomSyncMap,
            },
        },
        error: undefined,
        response: {} as Response,
    };
};
