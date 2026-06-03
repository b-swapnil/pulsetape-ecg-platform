import { clsx } from 'clsx';
import { Stack } from 'expo-router';
import { ComponentProps, useRef } from 'react';
import { ScrollView, View, ViewProps } from 'react-native';
import { PersistentAlertBar } from './PersistentAlertBar';

type ScreenOptions = Extract<Required<ComponentProps<typeof Stack.Screen>>['options'], { title?: string }>;

const DEFAULT_SCREEN_OPTIONS: ScreenOptions = {};

type StandardFullPageProps = ViewProps & {
    /**
     * Options to pass through to the `<Stack.Screen>`
     *
     * ***WARNING***: Updated values to this prop are ignored, to avoid excessive
     * re-renders.
     */
    screenOptions?: ScreenOptions;
    /**
     * If enabled, the outermost wrapper becomes a ScrollView, regardless of content size
     *
     * This should be left as the default - true - unless there is good reason, as
     * it is very hard to control for the variety of screen-sizes *and* be sure
     * that no content is getting clipped / ending up off-screen, without having
     * this as a safeguard.
     *
     * @default true
     */
    useScrollView?: boolean;
};

export const StandardFullPage = ({
    children,
    screenOptions = DEFAULT_SCREEN_OPTIONS,
    useScrollView = true,
    className = undefined,
    ...viewProps
}: StandardFullPageProps) => {
    // Capture once — callers pass static screenOptions, so a stable ref prevents
    // Stack.Screen from calling setOptions() on every render (which would cause
    // an infinite "Maximum update depth exceeded" loop).
    const optionsRef = useRef({ ...screenOptions, title: screenOptions.title || '' });
    const innerViewOptions = useRef({ ...viewProps }).current;

    const innerPageContent = (
        <View
            {...innerViewOptions}
            className={clsx('flex flex-col bg-white w-full -mt-1', className, {
                'p-4 pb-8': !useScrollView,
                'min-h-full': useScrollView,
            })}
        >
            {children}
        </View>
    );

    return (
        <View className="h-full flex-col">
            <Stack.Screen options={optionsRef.current} />
            <View className="flex flex-col size-full max-w-full max-h-full flex-nowrap pt-4">
                <View className="w-full">
                    <PersistentAlertBar />
                </View>

                {useScrollView ? (
                    <ScrollView className="p-4 pb-8 grow shrink -mt-1 flex flex-col">{innerPageContent}</ScrollView>
                ) : (
                    innerPageContent
                )}
            </View>
        </View>
    );
};
