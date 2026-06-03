import MockTaskManager, { MOCK_DEFINED_TASKS } from './expo-task-manager';

const MOCK_REGISTERED_TASKS = {} as Record<string, any>;

const MockBackgroundTask = {
    registerTaskAsync: async (key, options) => {
        console.log(`[Mock] registered background task ${key} with options:`, options);
        if (!MockTaskManager.isTaskDefined(key)) {
            throw new Error('Task not defined');
        }
        MOCK_REGISTERED_TASKS[key] = options;
    },
    unregisterTaskAsync: async (key) => {
        console.log(`[Mock] unregistered background task ${key}`);
        delete MOCK_REGISTERED_TASKS[key];
    },
    triggerTaskWorkerForTestingAsync: async () => {
        const registeredKeys = Object.keys(MOCK_REGISTERED_TASKS);
        await Promise.all(
            registeredKeys.map((key) => {
                const taskDef = MOCK_DEFINED_TASKS[key];
                if (!taskDef) {
                    return;
                }
                return taskDef({} as any);
            }),
        );
        return true;
    },
    BackgroundTaskResult: {
        Success: 1,
        Failed: 2,
    },
} satisfies Partial<typeof import('expo-background-task')>;

export const registerTaskAsync = MockBackgroundTask.registerTaskAsync;
export const unregisterTaskAsync = MockBackgroundTask.unregisterTaskAsync;
export const triggerTaskWorkerForTestingAsync = MockBackgroundTask.triggerTaskWorkerForTestingAsync;
export const BackgroundTaskResult = MockBackgroundTask.BackgroundTaskResult;
