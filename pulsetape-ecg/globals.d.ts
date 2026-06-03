/**
 * @file Ambient type declarations to work around incorrect RN typings
 */

declare global {
    // Override of NodeJS typings for timers (RN uses numbers, not timeout refs)
    function setInterval(handler: (...args: any[]) => void, timeout: number): number;
    function setInterval(handler: any, timeout?: any, ...args: any[]): number;
    function setTimeout(handler: (...args: any[]) => void, timeout: number): number;
    function setTimeout(handler: any, timeout?: any, ...args: any[]): number;
    function clearInterval(handle: number): void;
    function clearTimeout(handle: number): void;
}

// Mark files as module
export {};
