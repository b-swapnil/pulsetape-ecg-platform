import { RootLogger } from '@/common/logging';
import { FieldValues, Path, UseFormReturn } from 'react-hook-form';

export class NotImplementedError extends Error {
    name = 'NotImplementedError';
    constructor(message?: string, options?: ErrorOptions) {
        RootLogger.error(`NOT IMPLEMENTED!${message ? ' | ' + message : ''}`);
        super(message, options);
    }
}

export class EncodingInputsError extends Error {
    name = 'EncodingInputsError';
    constructor(message?: string, options?: ErrorOptions) {
        RootLogger.error(`Invalid encoding inputs.${message ? ' | ' + message : ''}`);
        super(message, options);
    }
}

export class UnexpectedByteLengthMismatch extends Error {
    name = 'UnexpectedByteLengthMismatch';
}

export class AuthCheckError extends Error {
    name = 'AuthCheckError';
}

export class UnexpectedServerResponseError extends Error {
    name = 'UnexpectedServerResponse';
    constructor(public readonly response: Response) {
        super();
        this.message = `Unexpected server response: ${response.status} ${response.statusText}`;
    }
}

export interface DjangoNinjaValidationErrorDetail {
    /**
     * Points to the location within the request
     * @example ['body', 'data', 'date_of_birth']
     */
    loc: string[];
    /**
     * @example 'Date should be in the past'
     */
    msg: string;
    /**
     * The type of validation error that occurred, which can be used for more specific error handling
     * @example 'date_past'
     */
    type: string;
}

/**
 * This error should be used for instances in which (for Django-Ninja / Pydantic validated API endpoints), a request
 * fails due to not passing the enforced validation schema, which might happen before the function body
 * is even reached.
 */
export class FailedValidationError extends Error {
    public readonly rawErrorDetails: Array<DjangoNinjaValidationErrorDetail>;
    public readonly errorsByField: Record<string, string>;
    name = 'FailedValidationError';
    constructor(
        _rawErrorDetails:
            | { detail: Array<DjangoNinjaValidationErrorDetail> | string }
            | Array<DjangoNinjaValidationErrorDetail>
            | string,
    ) {
        super();
        if (typeof _rawErrorDetails === 'string') {
            this.rawErrorDetails = [{ loc: ['body'], msg: _rawErrorDetails, type: 'Unknown Error' }];
        } else if (!Array.isArray(_rawErrorDetails)) {
            this.rawErrorDetails =
                typeof _rawErrorDetails.detail === 'string'
                    ? [
                          {
                              loc: ['body'],
                              msg: _rawErrorDetails.detail,
                              type: 'Unknown Error',
                          },
                      ]
                    : _rawErrorDetails.detail;
        } else {
            this.rawErrorDetails = _rawErrorDetails;
        }
        this.errorsByField = {};
        for (const errorDetail of this.rawErrorDetails) {
            const fieldName = errorDetail.loc[errorDetail.loc.length - 1];
            if (!fieldName) {
                continue;
            }
            this.errorsByField[fieldName] = errorDetail.msg;
        }

        this.message = `Your request could not be processed due to validation errors. Please review the errors and try again.`;
    }
}

export const wrapAPIErrorResponse = (
    errorOrResponse: { detail: Array<DjangoNinjaValidationErrorDetail> } | Response,
) => {
    if (typeof errorOrResponse === 'object' && 'status' in errorOrResponse) {
        return new UnexpectedServerResponseError(errorOrResponse);
    }

    return new FailedValidationError(errorOrResponse);
};

/**
 * If the error is a `FailedValidationError`, maps its `errorsByField` entries onto
 * the given react-hook-form instance via `setError`, skipping any fields the server
 * reported that aren't registered in the form.
 */
export const applyValidationErrorsToForm = <TFieldValues extends FieldValues>({
    form,
    error,
}: {
    form: UseFormReturn<TFieldValues>;
    error: ReturnType<typeof wrapAPIErrorResponse> | unknown;
}): void => {
    if (!(error instanceof FailedValidationError)) {
        return;
    }

    const registeredFields = new Set(Object.keys(form.getValues()));

    for (const [fieldName, message] of Object.entries(error.errorsByField)) {
        if (registeredFields.has(fieldName)) {
            form.setError(fieldName as Path<TFieldValues>, {
                type: 'server',
                message,
            });
        }
    }
};
