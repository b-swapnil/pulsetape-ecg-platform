import { quickBase64 } from '@/common/isomorphic';
import { Buffer as RNBuffer } from '@craftzdog/react-native-buffer';
export { RNBuffer };

export const getFirstSetValue = <T extends Array<unknown>, DefaultValue extends Exclude<T[number], undefined | null>>(
    values: T,
    defaultValue?: DefaultValue,
): DefaultValue | Exclude<T[number], undefined | null> => {
    for (const value of values) {
        if (value !== null && value !== undefined && !(typeof value === 'number' && !Number.isNaN(value))) {
            return value as DefaultValue;
        }
    }
    return defaultValue as DefaultValue;
};

export type MaxLengthCyclicBufferOptions<T, F = null> = {
    initial?: T[];
    name?: string;
    onRollover?: (values: T[]) => void;
    onPush?: MaxLengthCyclicBufferCallback<T, MaxLengthCyclicBufferOptions<T, F>>;
} & (
    | {
          type: 'max';
          maxLength: number;
      }
    | {
          type: 'max_looped';
          maxLength: number;
      }
    | {
          type: 'fixed';
          length: number;
          fillValue: F;
      }
);

type _FillType<T, Config extends MaxLengthCyclicBufferOptions<T, any>> = Config extends {
    type: 'fixed';
    fillValue: infer F;
}
    ? F | T
    : T;

type MaxLengthCyclicBufferCallback<T, Config extends MaxLengthCyclicBufferOptions<T, any>> = (props: {
    values: _FillType<T, Config>[];
    didReset: boolean;
}) => void;

export class MaxLengthCyclicBuffer<T, Config extends MaxLengthCyclicBufferOptions<T, any>> {
    private _rolloverCount = 0;
    private _writeIdx = 0;
    private _lifetimePushCounter = 0;
    private _pushCounterSinceLastReset = 0;
    private _buff: _FillType<T, Config>[];
    private _pushListeners: Set<MaxLengthCyclicBufferCallback<T, Config>>;
    private _resetListeners: Set<() => void>;
    constructor(
        protected _config: Config & {
            onPush?: MaxLengthCyclicBufferCallback<T, Config>;
        },
    ) {
        this._buff = [];
        this._pushListeners = new Set();
        this._resetListeners = new Set();
        this.reset();
    }

    public reset() {
        const { config } = this;
        this._writeIdx = 0;
        this._pushCounterSinceLastReset = 0;
        if ('length' in config && 'fillValue' in config) {
            this._buff = new Array(config.length).fill(config.fillValue) as _FillType<T, Config>[];
        } else {
            this._buff = [] as _FillType<T, Config>[];
        }
        if (config.onPush) {
            this.onPush(config.onPush);
        }
        this.push(...((config.initial as _FillType<T, Config>[]) || []));
        this._resetListeners.forEach((cb) => cb());
    }

    public get buff() {
        return this._buff;
    }

    public get lifetimePushCounter() {
        return this._lifetimePushCounter;
    }

    public get pushCounterSinceLastReset() {
        return this._pushCounterSinceLastReset;
    }

    public push(...items: _FillType<T, Config>[]): _FillType<T, Config>[] {
        let didReset = false;
        for (const item of items) {
            if (this.isAtCapacity) {
                if (this.config.type === 'max_looped') {
                    // With a looped buffer, `push` should still add items to the end,
                    // but we should force write index to stay at end, and shift item
                    // off front of stack
                    this._buff.shift();
                    this._writeIdx--;
                } else {
                    // If we have filled the buffer entirely, flush and start over
                    this.flush();
                    didReset = true;
                }
            }
            this._pushListeners.forEach((cb) => cb({ values: [item], didReset }));
            this._buff[this._writeIdx] = item;
            this._writeIdx++;
            this._lifetimePushCounter++;
            this._pushCounterSinceLastReset++;
        }

        return this.buff;
    }

    /**
     * Calls the rollover handler and resets state
     */
    public flush() {
        this._rolloverCount++;
        this.config.onRollover?.(this._buff.slice(0));
        this.reset();
    }

    public get writeIdx() {
        return this._writeIdx;
    }

    public get rolloverCount() {
        return this._rolloverCount;
    }

    public get config() {
        return this._config;
    }

    public get maxLength() {
        if (this.config.type === 'max' || this.config.type === 'max_looped') {
            return this.config.maxLength;
        }
        return this.config.length;
    }

    public get isAtCapacity() {
        return this._writeIdx >= this.maxLength - 1;
    }

    public setConfig(config: Partial<Config>) {
        this._config = {
            ...this._config,
            ...config,
        };
        this.reset();
    }

    public onPush(cb: MaxLengthCyclicBufferCallback<T, Config>) {
        this._pushListeners.add(cb);
        return {
            unSub: () => {
                this._pushListeners.delete(cb);
            },
        };
    }

    public onReset(cb: () => void) {
        this._resetListeners.add(cb);
        return {
            unSub: () => {
                this._resetListeners.delete(cb);
            },
        };
    }

    public clear() {
        this.reset();
    }
}

export const getMaxLengthCyclicBuffer = <T, F>(config: MaxLengthCyclicBufferOptions<T, F>) => {
    return new MaxLengthCyclicBuffer<T, MaxLengthCyclicBufferOptions<T, _FillType<T, typeof config>>>(config);
};

/**
 * Very simple FIFO wrapper around a max-length array
 */
export class FifoBuff<T> {
    private _buff: T[];
    constructor(
        public readonly maxLength: number,
        initial?: T[],
    ) {
        this._buff = initial || [];
    }

    public push(...item: T[]): T[] {
        this._buff.push(...item);
        if (this._buff.length > this.maxLength) {
            this._buff.shift();
        }
        return this._buff;
    }

    public clear() {
        this._buff = [];
    }

    public get buff(): T[] {
        return this._buff;
    }
}

export const base64ToDataView = (base64Str: string): DataView<ArrayBuffer> => {
    const buff = quickBase64.toByteArray(base64Str);
    return new DataView(buff.buffer, buff.byteOffset, buff.byteLength) as DataView<ArrayBuffer>;
};

export const dataViewToBase64 = (dataView: DataView): string => {
    const uint8Array = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
    return quickBase64.fromByteArray(uint8Array);
};

export const dataViewToRNBuffer = (dataView: DataView) => {
    return RNBuffer.from((dataView as DataView<ArrayBuffer>).buffer);
};

export const charToDataView = <T extends { value?: string | null }>(char: T | null): DataView<ArrayBuffer> => {
    if (!char || !char.value) {
        throw new Error(`Encountered empty characteristic value`);
    }
    const buffer = RNBuffer.from(char.value, 'base64');
    return new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
};

export type RLEPackedArray<ElementType> = Array<ElementType | [number, ElementType]>;

/**
 * Very simplistic RLE packing and unpacking utilities
 *
 * ***WARNING***: This uses `===` for equality checks, not deep object comparison
 */
export class RunLengthEncoders {
    static toPackedArr<T extends Array<unknown>>(arr: T): RLEPackedArray<T[number]> {
        const packed: Array<T[number] | [number, T]> = [];
        let dupeCounter = 0;
        let lastVal = arr[0];

        for (let i = 1; i < arr.length; i++) {
            if (arr[i] === lastVal) {
                dupeCounter++;
            } else {
                if (dupeCounter > 0) {
                    packed.push([dupeCounter + 1, lastVal]);
                } else {
                    packed.push(lastVal);
                }
                lastVal = arr[i];
                dupeCounter = 0;
            }
        }
        // Handle last value(s)
        if (dupeCounter > 0) {
            packed.push([dupeCounter + 1, lastVal]);
        } else {
            packed.push(lastVal);
        }

        return packed;
    }

    static fromPackedArr<T>(packed: Array<T | [number, T]> | Array<T>): T[] {
        const result: T[] = [];
        for (const item of packed) {
            if (Array.isArray(item)) {
                const [count, value] = item;
                for (let i = 0; i <= count - 1; i++) {
                    result.push(value as T);
                }
            } else {
                result.push(item as T);
            }
        }
        return result;
    }
}

export class BitPackers {
    /**
     * Unpacks 2 4-bit _signed_ numbers, packed into a little-endian encoded single byte
     */
    static toSigned4Pair = (byteVal: number): number[] => {
        return [
            [0xf0, 4],
            [0xf, 0],
        ].map(([mask, offset]) => {
            const raw = (byteVal & mask) >> offset;
            return raw & 0x8 ? -((~raw & 0xf) + 1) : raw;
        });
    };

    /**
     * Packs 2 4-bit _signed_ numbers, into a little-endian encoded single byte
     */
    static fromSigned4Pair = (vals: [number, number]): number => {
        if (vals.length !== 2) {
            throw new Error('Expected 2 values');
        }

        const [val1, val2] = vals;

        // Validate range for 4-bit signed numbers (-8 to 7)
        if (val1 < -8 || val1 > 7 || val2 < -8 || val2 > 7) {
            throw new Error('Value out of range for signed 4-bit number');
        }

        // Convert signed values to 4-bit representation
        // For negative numbers, reverse the two's complement: if val = -((~raw & 0xf) + 1), then raw = (~(-val - 1)) & 0xf
        const nibble1 = val1 < 0 ? ~(-val1 - 1) & 0xf : val1 & 0xf;
        const nibble2 = val2 < 0 ? ~(-val2 - 1) & 0xf : val2 & 0xf;

        // Pack into byte: first value in upper 4 bits, second value in lower 4 bits
        return (nibble1 << 4) | nibble2;
    };

    /**
     * Unpacks a single 8-bit signed integer from a byte
     */
    static toSigned8 = (byteVal: number): number => {
        return (byteVal & 0x80) !== 0 ? -((~byteVal & 0xff) + 1) : byteVal;
    };

    static fromSigned8 = (val: number): number => {
        if (val < -128 || val > 127) {
            throw new Error('Value out of range for signed 8-bit number');
        }
        return val < 0 ? (~-val + 1) & 0xff : val & 0xff;
    };
}
