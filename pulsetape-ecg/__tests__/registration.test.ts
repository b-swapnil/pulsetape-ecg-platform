import { userTable } from '@/db/schema';
import { userInit } from '@/init';
import { drizzleDb, userState } from '@/store';
import { API } from '@/utils/api';
import { describe, expect, jest, test } from '@jest/globals';

const baseUserData = {
    first_name: 'Test',
    last_name: 'User',
    phone_number: '5551234567',
    date_of_birth: '1990-01-01',
    sex_at_birth: 'M' as const,
    phone_name_or_id: 'test-device',
};

describe('User registration', () => {
    test('should load the most recently registered account on app restart', async () => {
        // Clear any seeded users so the test is self-contained
        await drizzleDb.delete(userTable);
        userState.reset();

        await API.register({ ...baseUserData, email: 'user@example.com' });
        // Advance fake timer so the second registration gets a later modifiedAt timestamp
        await jest.advanceTimersByTimeAsync(1000);
        await API.register({ ...baseUserData, email: 'user+test@example.com' });

        // Simulate app restart
        userState.reset();
        const loaded = await userInit();

        expect(loaded?.email).toBe('user+test@example.com');
    });
});
