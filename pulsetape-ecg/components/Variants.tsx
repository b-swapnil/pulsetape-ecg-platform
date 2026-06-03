import { InfoIcon, LucideIcon, TriangleAlertIcon } from 'lucide-react-native';

/**
 * Standard UX "variants", e.g. for callout boxes / messages
 */
export type UXVariant = 'info' | 'warning' | 'success' | 'error' | 'default';

export const VariantToIconMap = {
    info: InfoIcon,
    warning: TriangleAlertIcon,
    error: TriangleAlertIcon,
    success: undefined,
    default: undefined,
} satisfies Record<UXVariant, LucideIcon | undefined>;

export const VariantToHexColor = {
    // info-500
    info: '#0DA6F2',
    // warning-600
    warning: '#D76C1F',
    // error-500
    error: '#E63535',
    // info-500
    success: '#0DA6F2',
    // info-500
    default: '#0DA6F2',
} satisfies Record<UXVariant, `#${string}`>;
