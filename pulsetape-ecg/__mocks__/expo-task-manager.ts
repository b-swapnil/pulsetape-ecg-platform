import type { TaskManagerTaskExecutor } from 'expo-task-manager';

export const MOCK_DEFINED_TASKS = {} as Record<string, TaskManagerTaskExecutor | undefined>;

const MockTaskManager = {
    defineTask: (taskName, exec) => {
        console.log(`[Mock] defined task ${taskName}`);
        MOCK_DEFINED_TASKS[taskName] = exec;
    },
    isTaskDefined: (taskName) => {
        return !!MOCK_DEFINED_TASKS[taskName];
    },
} satisfies Partial<typeof import('expo-task-manager')>;

export default MockTaskManager;
