import { getFirstSetValue } from '@/utils/buffers';
import { Input, InputField } from '@gluestack/input';
import {
    Select,
    SelectBackdrop,
    SelectContent,
    SelectIcon,
    SelectInput,
    SelectItem,
    SelectPortal,
    SelectTrigger,
} from '@gluestack/select';
import { omit } from 'es-toolkit';
import { CalendarDaysIcon, CheckIcon, ChevronDownIcon } from 'lucide-react-native';
import { ComponentProps, ElementType, useEffect, useRef, useState } from 'react';
import {
    FieldValues as RHFFieldValues,
    Path as RHFPath,
    UseControllerProps,
    UseFormReturn,
    useController as useRHFController,
} from 'react-hook-form';
import { NativeSyntheticEvent, Text, TextInputChangeEventData, TouchableOpacity, View } from 'react-native';

import type {
    AndroidNativeProps as RNDateTimePickerAndroidNativeProps,
    IOSNativeProps as RNDateTimePickerIOSNativeProps,
    WindowsNativeProps as RNDateTimePickerWindowsNativeProps,
} from '@react-native-community/datetimepicker';
import DateTimePicker from '@react-native-community/datetimepicker';
import { DistributedOmit, SetOptional, SetRequired } from 'type-fest';
import { Button } from './Button';
import { Modal } from './Modal';
import { Checkbox as _Checkbox, CheckboxIcon, CheckboxIndicator, CheckboxLabel } from './vendor/gluestack/checkbox';
import {
    FormControl,
    FormControlError,
    FormControlErrorIcon,
    FormControlErrorText,
    FormControlHelper,
    FormControlHelperText,
    FormControlLabel,
    FormControlLabelText,
} from './vendor/gluestack/form-control';

type DateType = Date | undefined;
export type { DateType };

type SelectProps = ComponentProps<typeof Select> & {
    type: 'select';
    value: string;
    options: Array<{ label: string; value: string }>;
};
type TextInputProps = SetRequired<ComponentProps<typeof InputField>, 'type'>;

export type RNDatePickerProps =
    | RNDateTimePickerIOSNativeProps
    | RNDateTimePickerAndroidNativeProps
    | RNDateTimePickerWindowsNativeProps;

type DateInputProps = {
    type: 'date';
    value: DateType;
    defaultDate?: DateType;
    onChange?: (changeEvent: SetOptional<DatePickerChangeEvent, 'evt'>) => void;
    renderStyle?: 'modal' | 'tooltip-bottom' | 'tooltip-top' | 'inline';
    valueToDisplay?: string;
    placeholder?: string;
    modalUseExplicitSave?: boolean;
    className?: string;
    pickerProps: DistributedOmit<RNDatePickerProps, 'onChange' | 'value'>;
};

type CheckboxInputProps = Omit<ComponentProps<typeof _Checkbox>, 'type'> & {
    type: 'checkbox';
    label?: string;
    labelProps?: ComponentProps<typeof CheckboxLabel>;
};

const Checkbox = (props: CheckboxInputProps) => {
    const { type: _type, label, labelProps = {}, ...checkboxProps } = props;
    return (
        <_Checkbox {...checkboxProps}>
            <CheckboxIndicator>
                <CheckboxIcon as={CheckIcon} />
            </CheckboxIndicator>
            {label && <CheckboxLabel {...labelProps}>{label}</CheckboxLabel>}
        </_Checkbox>
    );
};

/**
 * These can be easily discriminated by the `type` prop
 */
type InputPropsByType = SelectProps | TextInputProps | DateInputProps | CheckboxInputProps;

/**
 * A version of ControlledInputField, meant to be used with `react-hook-form`
 *
 * This is probably a bit over-complicated and could be simplified in the future
 */
export const RHFControlledInputField = <IFieldValues extends RHFFieldValues>(
    props: {
        form: UseFormReturn<IFieldValues>;
        name: RHFPath<IFieldValues>;
    } & InputPropsByType &
        Pick<
            ControlledInputFieldProps,
            'label' | 'required' | 'disabled' | 'getModalSetter' | 'helpText' | 'errorIcon' | 'formControlProps'
        > &
        Pick<Required<UseControllerProps<IFieldValues>>['rules'], 'pattern' | 'validate' | 'minLength'>,
) => {
    const { form: rhfForm, name, pattern, validate, minLength, ...restProps } = props;
    const { field: _field, fieldState } = useRHFController({
        control: rhfForm.control,
        name,
        disabled: !!props.disabled,
        rules: {
            required: props.required,
            minLength,
            pattern,
            validate,
        },
    });

    // Clear server-side validation errors as soon as the user edits the field.
    // We snapshot the value when the error first appears so the effect doesn't
    // immediately clear the error on the same render it was set.
    const fieldValue = rhfForm.watch(name);
    const valueWhenServerErrorSetRef = useRef<unknown>(undefined);
    useEffect(() => {
        if (fieldState.error?.type === 'server') {
            if (valueWhenServerErrorSetRef.current === undefined) {
                valueWhenServerErrorSetRef.current = fieldValue;
            } else if (fieldValue !== valueWhenServerErrorSetRef.current) {
                rhfForm.clearErrors(name);
                valueWhenServerErrorSetRef.current = undefined;
            }
        } else {
            valueWhenServerErrorSetRef.current = undefined;
        }
    }, [fieldValue, fieldState.error?.type, rhfForm, name]);

    // Date fields manage their own value/onChange — only extract error state from the controller
    if (restProps.type === 'date') {
        return (
            <ControlledInputField {...restProps} errorText={fieldState.error?.message} isInvalid={fieldState.invalid} />
        );
    }

    /**
     * This is a wrapper around `react-hook-form`'s onChange, since it doesn't
     * seem to acknowledge native events properly (it tries to lookup via `target`,
     * and ignores `nativeEvent`)
     */
    const onChange = (evt: NativeSyntheticEvent<TextInputChangeEventData> | boolean | string) => {
        if (typeof evt === 'object') {
            _field.onChange({
                ...evt,
                target: {
                    ...evt.target,
                    value: evt.nativeEvent.text,
                },
            });
        } else if (typeof evt === 'string') {
            _field.onChange({
                target: {
                    value: evt,
                },
            });
        } else {
            _field.onChange(evt);
        }
    };
    const field = {
        ..._field,
        onChange,
        // Maps `<Select>` onValueChange as a plain text input change
        onValueChange: onChange,
    };
    return (
        <ControlledInputField
            {...restProps}
            {...field}
            errorText={fieldState.error?.message}
            isInvalid={fieldState.invalid}
        />
    );
};

type RNDatePickerOnChangeParams = Parameters<Required<RNDatePickerProps>['onChange']>;
type DatePickerChangeEvent = {
    evt: RNDatePickerOnChangeParams[0];
    date: RNDatePickerOnChangeParams[1];
};

const DatePickerInputFieldContent = (_props: ControlledInputFieldProps & DateInputProps) => {
    const [modalIsOpen, setModalIsOpen] = useState(false);
    const {
        onChange: _onChange,
        modalUseExplicitSave,
        renderStyle,
        defaultDate,
        getModalSetter,
        value: propValue,
        valueToDisplay,
        placeholder,
        pickerProps,
    } = _props;
    const propValueToDisplay: string = (valueToDisplay || placeholder || '__/__/__') + '';

    const [shadowedChangedEvt, setShadowedChangedEvt] = useState<DatePickerChangeEvent>();
    const [shadowedChangedVal, setShadowedChangedVal] = useState<DateType>(propValue);

    useEffect(() => {
        setShadowedChangedVal(propValue);
    }, [propValue]);

    if (getModalSetter) {
        getModalSetter(setModalIsOpen);
    }

    const onChange = (change: DatePickerChangeEvent) => {
        setShadowedChangedEvt(change);
        // Dismissing can be triggered outside of the picker, so treat it as a noop, as far
        // as changing the actual date value
        if (change.evt.type === 'dismissed') {
            return;
        }
        setShadowedChangedVal(!change.date ? undefined : new Date(change.date));
        if (modalUseExplicitSave) {
            return;
        }
        _onChange && _onChange(change as any);
    };

    const combinedPickerProps = {
        ...pickerProps,
        value: shadowedChangedVal || defaultDate || new Date(),
        onChange: (evt, date) => onChange({ evt, date }),
        /**
         * There is a bug with theme detection / system theme clashing
         * @see https://github.com/react-native-datetimepicker/datetimepicker/issues/749#issuecomment-2962857574
         */
        themeVariant: 'light',
    } as RNDatePickerProps;

    let picker = <DateTimePicker {...combinedPickerProps} />;
    if (renderStyle === 'modal') {
        const modalFooter = (
            <View className="flex flex-row flex-nowrap w-full justify-around">
                <Button
                    text="Cancel"
                    className="w-5/12"
                    variant="warning"
                    onPress={() => {
                        setModalIsOpen(false);
                        // Reset date back to original (unchanged) value
                        setShadowedChangedVal(propValue);
                    }}
                />
                <Button
                    text="Save"
                    className="w-5/12"
                    variant="info"
                    onPress={() => {
                        setModalIsOpen(false);
                        if (!_onChange) {
                            return;
                        }
                        _onChange(
                            shadowedChangedEvt || {
                                date: propValue,
                            },
                        );
                    }}
                />
            </View>
        );
        picker = (
            <Modal
                isOpen={modalIsOpen}
                onClose={() => {
                    if (modalUseExplicitSave) {
                        return;
                    }
                    setModalIsOpen(false);
                }}
                footer={modalFooter}
            >
                <View className="flex-center w-full">{picker}</View>
            </Modal>
        );
    }

    return (
        <View className="size-full flex-center">
            {renderStyle !== 'inline' && (
                <TouchableOpacity
                    className="flex w-full flex-row flex-nowrap items-center justify-between px-2 py-1 bg-white"
                    onPress={() => setModalIsOpen(true)}
                >
                    <Text className="text-brand-black text-base">{propValueToDisplay}</Text>
                    <CalendarDaysIcon color="#737373" />
                </TouchableOpacity>
            )}
            {picker}
        </View>
    );
};

type ControlledInputFieldProps = {
    disabled?: boolean | null;
    readOnly?: boolean;
    required?: boolean;
    isInvalid?: boolean;
    formControlProps?: ComponentProps<typeof FormControl>;
    label?: string;
    helpText?: string;
    errorIcon?: ElementType;
    errorText?: string;
    getModalSetter?: (setter: (isModalOpen: boolean) => void) => void;
    ref?: any;
};

/**
 * Small wrapper around a controlled input (input + label, help text, etc.)
 */
export function ControlledInputField(props: ControlledInputFieldProps & InputPropsByType) {
    const { label, helpText, errorIcon, errorText } = props;
    const formControlProps = {
        ...props.formControlProps,
        ...omit(props, ['formControlProps', 'ref']),
    };
    const isDisabled = getFirstSetValue([props.disabled, formControlProps?.isDisabled], false);
    const isReadOnly = getFirstSetValue([props.readOnly, formControlProps?.isReadOnly], false);
    const isRequired = getFirstSetValue([props.required, formControlProps?.isRequired], false);
    const inputSize = formControlProps?.size || 'md';

    let innerInputContent = <></>;

    if (props.type === 'select') {
        innerInputContent = (
            <Select onValueChange={props.onValueChange} selectedValue={props.value} className="w-full">
                <SelectTrigger variant="outline" size={inputSize} className="flex w-full flex-row">
                    <SelectInput placeholder="Select option" className="mr-auto" />
                    <SelectIcon className="mr-3" as={ChevronDownIcon} />
                </SelectTrigger>
                <SelectPortal>
                    <SelectBackdrop />
                    <SelectContent>
                        {props.options.map((o) => (
                            <SelectItem key={o.label} value={o.value} label={o.label} />
                        ))}
                    </SelectContent>
                </SelectPortal>
            </Select>
        );
    } else if (props.type === 'date') {
        innerInputContent = (
            <DatePickerInputFieldContent {...{ ...props, renderStyle: props.renderStyle || 'modal' }} />
        );
    } else if (props.type === 'checkbox') {
        // Just return directly
        return <Checkbox {...props} />;
    } else {
        innerInputContent = <InputField {...props} />;
    }

    return (
        <FormControl
            {...{
                size: 'md',
                isDisabled,
                isReadOnly,
                isRequired,
                ...(omit(formControlProps, ['style']) || {}),
            }}
        >
            {label && (
                <FormControlLabel>
                    <FormControlLabelText>{label}</FormControlLabelText>
                </FormControlLabel>
            )}
            <Input className="my-1 rounded-full" size={inputSize}>
                {innerInputContent}
            </Input>
            {!!helpText && (
                <FormControlHelper>
                    <FormControlHelperText>{helpText}</FormControlHelperText>
                </FormControlHelper>
            )}
            {(errorIcon || errorText) && (
                <FormControlError>
                    {errorIcon && <FormControlErrorIcon as={errorIcon} />}
                    {errorText && <FormControlErrorText>{errorText}</FormControlErrorText>}
                </FormControlError>
            )}
        </FormControl>
    );
}
