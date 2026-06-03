import { globalFlags, globalTasksState, liveDataStreamState } from '@/store';
import { WithUnSub } from '@/types';
import { useSignals } from '@/utils/signalsRuntime';
import { Canvas, CanvasRef, Fill, Path, Rect, Skia, SkPath } from '@shopify/react-native-skia';
import { DeepSignal, shallow, Shallow, useDeepSignal } from 'deepsignal/react';
import { mean } from 'es-toolkit';
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { throttledQueue } from 'throttled-queue';

const TARGET_FPS = 40;
const WAVEFORM_TIMEFRAME_SECONDS = 3;

// For resampling, we want at most 1 point per xth of a second (xth = fps), and the
// goal is to have a full span of the canvas equal to WAVEFORM_TIMEFRAME_SECONDS
const sampleRateInHz = 40160 * 0.01;

const realSamplesPerFrameFloat = sampleRateInHz / TARGET_FPS;

/**
 * How many *rendered* frames we will need / want for entire canvas buffer
 *
 * This is also how many data points we will need to plot, assuming we redraw once we are at the end, and follow same fps rule
 */
const graphMaxFramesToRender = Math.ceil(TARGET_FPS * WAVEFORM_TIMEFRAME_SECONDS);

/**
 * How many total samples we will need to store in the graph buffer to support rendering with resampling
 */
const graphMaxSourceDataPointsCount = graphMaxFramesToRender * realSamplesPerFrameFloat;

type _WaveFormRendererStateRaw = {
    canvasRef?: Shallow<React.RefObject<CanvasRef | null>>;
    canvasDims: {
        widthPx: number;
        heightPx: number;
    };
    xAxis?: {
        ticksIntervalX?: number;
        maxX: number;
    };
    yAxis: {
        ticksIntervalY?: number;
        minY: number;
        maxY: number;
    };
    autoScale: boolean;
};

type WaveFormRendererState = DeepSignal<_WaveFormRendererStateRaw>;

/**
 * The BackgroundCanvas is used to render any chart elements that should ALWAYS appear
 * stacked behind the waveform render (plot line). E.g., tick lines, background colors, etc.
 */
const BackgroundCanvas = ({
    state: {
        xAxis,
        yAxis: { ticksIntervalY },
        canvasDims: { widthPx, heightPx },
    },
}: {
    state: WaveFormRendererState;
}) => {
    const tickPaths = [] as React.ReactNode[];
    [xAxis?.ticksIntervalX, ticksIntervalY].forEach((tickInterval, idx) => {
        if (!tickInterval) {
            return;
        }

        for (let offset = tickInterval; offset < (idx === 0 ? widthPx : heightPx); offset += tickInterval) {
            // To simplify things, we will just use a rect, since then we can define all coords at once
            tickPaths.push(
                <Rect
                    key={`tick-${idx}-${offset}`}
                    x={idx === 0 ? offset : 0}
                    y={idx === 0 ? 0 : offset}
                    width={idx === 0 ? 1 : widthPx}
                    height={idx === 0 ? heightPx : 1}
                    color="#f5bdbc"
                    opacity={0.1}
                />,
            );
        }
    });
    if (!tickPaths.length) {
        return <></>;
    }
    return <Canvas style={{ width: widthPx, height: heightPx }}>{tickPaths}</Canvas>;
};

const ForegroundCanvasContent = ({ state }: { state: WaveFormRendererState }) => {
    useSignals();
    const renderPaused = useRef(false);
    const throttledRender = useRef(
        throttledQueue({
            maxPerInterval: TARGET_FPS * 2,
            interval: 1000,
            evenlySpaced: true,
        }),
    );
    const perfInfo = useRef({
        startMs: 0,
        renderCount: 0,
        estimatedFps: 0,
    });
    const penDown = useRef(true);
    const xPos = useRef(0);
    const beatXPositions = useRef<Array<number>>([]);
    const tracePathRef = useRef<SkPath>(Skia.Path.Make());
    const dataListenerSubs = useRef<Array<WithUnSub>>([]);
    const queuedRenderValues = useRef<Array<{ value: number | null; hasBeatToRender: boolean }>>([]);

    const updateCounterShared = useSharedValue(0);
    const [updateCounter, setUpdateCounter] = useState(0);

    useEffect(() => {
        return () => {
            dataListenerSubs.current.forEach(({ unSub }) => unSub());
        };
    }, []);

    const resetRenderState = useRef(() => {
        tracePathRef.current.reset();
        penDown.current = false;
        xPos.current = 0;
        beatXPositions.current = [];
        // Reset to defaults
        state.yAxis = getDefaultYAxisSettings(state.autoScale);
        // Trigger redraw so that empty graph gets re-rendered, clearing existing path
        updateCounterShared.set((v) => ++v);
        setUpdateCounter((v) => ++v);
    });

    const renderDataPoints = useRef(async () => {
        if (renderPaused.current) {
            return;
        }
        const { yAxis } = state;
        const xMax = state.canvasDims.widthPx;
        queuedRenderValues.current.forEach(({ value: v, hasBeatToRender }, i) => {
            if (xPos.current >= xMax) {
                resetRenderState.current();
            }
            xPos.current++;
            const x = xPos.current;

            if (hasBeatToRender) {
                beatXPositions.current.push(x);
            }

            if (v === null) {
                // Gap!
                penDown.current = false;
                tracePathRef.current.moveTo(x, 0);
            } else {
                if (state.autoScale) {
                    if (v < yAxis.minY) {
                        yAxis.minY = v - 10;
                    } else if (v > yAxis.maxY) {
                        yAxis.maxY = v + 10;
                    }
                    state.yAxis = yAxis;
                }
                // Have to scale and translate negative kvp to canvas y
                const y = ((v - yAxis.minY) / (yAxis.maxY - yAxis.minY)) * state.canvasDims.heightPx;
                if (penDown.current) {
                    tracePathRef.current.lineTo(x, y);
                } else {
                    tracePathRef.current.moveTo(x, y);
                }
                penDown.current = true;
            }
        });
        queuedRenderValues.current = [];
        // Force render
        perfInfo.current.renderCount++;
        updateCounterShared.set((v) => ++v);
        setUpdateCounter((v) => ++v);
    });

    // Use the toggling of
    useEffect(() => {
        dataListenerSubs.current.forEach(({ unSub }) => unSub());
        if (!globalTasksState.liveDataStream.running) {
            renderPaused.current = true;
            const { renderCount, startMs } = perfInfo.current;
            console.log(
                `Final run stats: FPS = ${renderCount / (Date.now() - startMs)}, Total Renders = ${renderCount}`,
            );
            resetRenderState.current();
            return;
        }
        renderPaused.current = false;
        perfInfo.current.startMs = Date.now();
        perfInfo.current.renderCount = 0;

        liveDataStreamState.ecgNumBuff.graphValues.setConfig({
            maxLength: graphMaxSourceDataPointsCount,
        });

        let resampledBatch: Array<number> = [];
        let hasBeatToRender = false;
        const pushListener = liveDataStreamState.ecgNumBuff.graphValues.onPush((update) => {
            for (const val of update.values) {
                if (val !== null) {
                    // Note: We should only flip this from false to true, not true to false,
                    // since the only thing that should clear is actually rendering
                    hasBeatToRender = hasBeatToRender || val.beatDetected;
                    resampledBatch.push(val.value);
                }
                if (resampledBatch.length > realSamplesPerFrameFloat) {
                    const resampled = mean(resampledBatch);
                    throttledRender.current(() => {
                        // This is a little hacky, but right now we are only rendering one (re)sampled value per batch
                        queuedRenderValues.current = [
                            {
                                value: resampled,
                                hasBeatToRender,
                            },
                        ];
                        // Make sure to reset for next sample
                        hasBeatToRender = false;
                        renderDataPoints.current();
                    });
                    resampledBatch = [];
                }
            }
        });
        const resetListener = liveDataStreamState.ecgNumBuff.graphValues.onReset(() => {
            resetRenderState.current();
        });
        dataListenerSubs.current = [pushListener, resetListener];

        // Another example of eslint not tracking the use of signals
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [globalTasksState.liveDataStream.running]);

    return (
        <>
            <Path
                key={`wf-p-${updateCounter}`}
                path={tracePathRef.current}
                style="stroke"
                strokeWidth={1.5}
                strokeJoin="round"
                color="#488EC8"
                stroke={{
                    precision: 1,
                }}
            />
            {globalFlags.showDebugUx &&
                beatXPositions.current.map((xpos) => (
                    <Rect
                        key={`beat-mark-${updateCounter}-${xpos}`}
                        x={xpos}
                        y={0}
                        width={5}
                        height={state.yAxis.maxY}
                        color="red"
                        opacity={0.5}
                    />
                ))}
        </>
    );
};

const getDefaultYAxisSettings = (autoScale = false) => ({
    minY: autoScale ? Number.MAX_SAFE_INTEGER : 500,
    maxY: autoScale ? Number.MIN_SAFE_INTEGER : 600,
});

export const WaveFormRenderer = (props: Partial<_WaveFormRendererStateRaw>) => {
    useSignals();
    const skiaDomViewRef = useRef<null | CanvasRef>(null);
    const autoScale = typeof props.autoScale === 'boolean' ? props.autoScale : true;
    const state: WaveFormRendererState = useDeepSignal({
        canvasRef: shallow(skiaDomViewRef),
        canvasDims: { widthPx: 0, heightPx: 0 },
        yAxis: getDefaultYAxisSettings(autoScale),
        autoScale,
        ...props,
    });
    const [trueCanvasDims, setTrueCanvasDims] = useState({ widthPx: 0, heightPx: 0 });
    const [CANVAS_X_MULTIPLIER, setCANVAS_X_MULTIPLIER] = useState(1);

    useEffect(() => {
        const xMultiplier = graphMaxFramesToRender / trueCanvasDims.widthPx;
        state.canvasDims = { widthPx: graphMaxFramesToRender, heightPx: trueCanvasDims.heightPx };
        setCANVAS_X_MULTIPLIER(xMultiplier);
    }, [state, trueCanvasDims]);

    return (
        <View className="relative m-2 size-full bg-white p-2 flex-center">
            <View
                className="size-full opacity-0"
                onLayout={(evt) => {
                    const { width, height } = evt.nativeEvent.layout;
                    setTrueCanvasDims({
                        widthPx: width,
                        heightPx: height,
                    });
                }}
            />
            <View className="size-full flex-center absolute left-0 top-0">
                <View
                    style={{
                        width: state.canvasDims.widthPx,
                        height: '100%',
                        transform: [{ scaleX: 1 / CANVAS_X_MULTIPLIER }],
                        ...(globalFlags.showDebugUx
                            ? {
                                  borderWidth: 1,
                                  borderColor: 'red',
                                  borderStyle: 'solid',
                              }
                            : {}),
                    }}
                >
                    <Canvas
                        ref={skiaDomViewRef}
                        style={{
                            width: graphMaxFramesToRender,
                            height: '100%',
                        }}
                    >
                        <Fill color="white" />
                        <ForegroundCanvasContent state={state} />
                    </Canvas>
                </View>
            </View>
            <View className="absolute left-0 top-0 size-full">
                <BackgroundCanvas state={state} />
            </View>

            {globalFlags.showDebugUx && (
                <View className="absolute -top-10 left-2 flex flex-row gap-4 flex-wrap">
                    <View className="absolute -top-10">
                        <Text>
                            Scaled = {state.canvasDims.widthPx.toFixed(0)} x {state.canvasDims.heightPx.toFixed(0)}
                        </Text>
                        <Text>
                            True = {trueCanvasDims.widthPx.toFixed(0)} x {trueCanvasDims.heightPx.toFixed(0)}
                        </Text>
                    </View>

                    <Text>scaleX = {CANVAS_X_MULTIPLIER.toFixed(2)}</Text>
                    <Text>xAxis Max = {graphMaxFramesToRender}</Text>

                    <Text className="w-full">
                        yAxis: {state.yAxis.minY} - {state.yAxis.maxY}
                    </Text>
                </View>
            )}
        </View>
    );
};
