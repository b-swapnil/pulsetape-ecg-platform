import { clsx } from 'clsx';
import React from 'react';
import { TouchableOpacity } from 'react-native';

/**
 * Fab = "floating action button"
 *
 * Note: There is a Fab that is offered with gluestack, but it adds a lot more dependencies
 * and code for a very minimal payoff (and seemed to cause some dependency resolution issues
 * the last time I tried to use it)
 */
export const Fab = ({
    placement,
    onPress,
    children,
    className = 'bg-info-500 active:bg-info-200',
}: {
    placement: 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
    className?: string;
    onPress: () => void;
    children: React.ReactNode;
}) => {
    return (
        <TouchableOpacity
            onPress={onPress}
            // WARNING: You want to make sure you are clearing system UX - e.g. notification shade
            // pulldown on both iOS and Android
            className={clsx('flex-center absolute rounded-full p-2', className, {
                'top-14': placement === 'top_left' || placement === 'top_right',
                'bottom-4': placement === 'bottom_left' || placement === 'bottom_right',
                'left-1': placement === 'top_left' || placement === 'bottom_left',
                'right-6': placement === 'top_right' || placement === 'bottom_right',
            })}
        >
            {children}
        </TouchableOpacity>
    );
};
