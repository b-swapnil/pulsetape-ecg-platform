import 'expect';
import { Href } from 'expo-router';

declare module 'expect' {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    export interface Matchers<R extends void | Promise<void>, T = unknown> {
        toHavePathname(pathname: Href): R;
        toHavePathnameWithParams(pathname: Href): R;
        toHaveSegments(segments: string[]): R;
        toHaveSearchParams(params: Record<string, string | string[]>): R;
        toHaveRouterState(state: Record<string, unknown> | undefined): R;
    }
}

export {};
