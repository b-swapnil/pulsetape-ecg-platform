/* eslint-disable react/no-this-in-sfc */
import { StandardFullPage } from '@/layouts/StandardFullPage';

import { Platform } from '@/common/isomorphic';
import { Button } from '@/components/Button';
import { ControlledInputField } from '@/components/ControlledInputField';
import { KeyboardAvoidingView } from '@/components/KeyboardAvoidingView';
import { errorState, ToastManager, userState } from '@/store';
import { FailedValidationError, UnexpectedServerResponseError } from '@/types';
import { API } from '@/utils/api';
import { useAppRouter } from '@/utils/hooks';
import { WorkflowRoutes } from '@/utils/misc';
import { useSignalEffect } from '@preact/signals-react';
import { useIsFocused } from '@react-navigation/native';
import { clsx } from 'clsx';
import { useDeepSignal } from 'deepsignal/react';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';

// ============================================================================
// Constants
// ============================================================================

const LOGIN_CONSTANTS = {
  OTP_RE_REQUEST_TIMEOUT_SECONDS: 20,
  OTP_CHAR_LENGTH: 6,
  KEYBOARD_VERTICAL_OFFSET: 120,
  ANIMATION_DURATION: 600,
  EMAIL_REGEX: /.+@.+/,
} as const;

const ERROR_MESSAGES = {
  MISSING_EMAIL: 'Please fill in your email',
  INVALID_OTP: (length: number) => `That doesn't look like a valid code (must be ${length} characters long).`,
  INVALID_EMAIL: 'Can not request a code - is that a valid email address?',
  OTP_TIMEOUT: (seconds: number) =>
    `Sorry, but you must wait ${seconds} seconds before re-requesting a new code.`,
  SESSION_EXPIRED: 'Session expired. Please request a new login code and try again.',
  LOGIN_FAILED_STATUS: (status: number) => `Login failed (${status}). Please try again.`,
  LOGIN_FAILED_DEFAULT: 'Failed to login. Please double-check your email and one-time code.',
} as const;

const SUCCESS_MESSAGES = {
  OTP_REQUESTED: 'Login code requested. Please check your email.',
} as const;

// ============================================================================
// Types
// ============================================================================

type LoginStatus = 'requested' | 'failed' | 'unset' | 'in_progress' | 'succeeded';

interface LoginFormState {
  email: string;
  loginStatus: LoginStatus;
  otpRequestedAt?: number;
  isRequestingOtp: boolean;
  otpReRequestTimeoutOn: boolean;
  otp?: string;
  readonly showOTPInputField: boolean;
  readonly canTryLogin: boolean;
  readonly isTryingLogin: boolean;
  readonly isProcessing: boolean;
  readonly otpRequestDisabled: boolean;
}

interface PageParams {
  alreadyRequestedOTP?: string;
  isNewAccount: string;
}

// ============================================================================
// Utility Functions
// ============================================================================

const isValidEmail = (email: string): boolean => LOGIN_CONSTANTS.EMAIL_REGEX.test(email);

const normalizeOTP = (otp: string): string => otp.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();

const extractErrorMessage = async (err: unknown): Promise<string> => {
  if (err instanceof FailedValidationError) {
    return Object.values(err.errorsByField)[0] || err.rawErrorDetails[0]?.msg;
  }

  if (err instanceof UnexpectedServerResponseError) {
    if (err.response.status === 401) {
      try {
        const body = (await err.response.clone().json()) as { detail?: string; message?: string };
        return body.detail || body.message || ERROR_MESSAGES.SESSION_EXPIRED;
      } catch {
        return ERROR_MESSAGES.SESSION_EXPIRED;
      }
    }
    return ERROR_MESSAGES.LOGIN_FAILED_STATUS(err.response.status);
  }

  return ERROR_MESSAGES.LOGIN_FAILED_DEFAULT;
};

// ============================================================================
// Hooks
// ============================================================================

const useLoginForm = (isNewAccount: boolean): [LoginFormState, typeof handlers] => {
  const state = useDeepSignal<LoginFormState>({
    email: userState.localDb?.email || '',
    loginStatus: 'unset',
    isRequestingOtp: false,
    otpRequestedAt: undefined,
    otpReRequestTimeoutOn: false,
    get showOTPInputField() {
      return (!!this.otpRequestedAt || isNewAccount === true) && userState.session_token !== undefined;
    },
    get canTryLogin() {
      return (
        !!this.email &&
        !!this.otp &&
        this.otp.length === LOGIN_CONSTANTS.OTP_CHAR_LENGTH &&
        this.loginStatus !== 'in_progress'
      );
    },
    get isTryingLogin() {
      return this.loginStatus === 'in_progress';
    },
    get isProcessing() {
      return this.isTryingLogin || this.isRequestingOtp;
    },
    get otpRequestDisabled() {
      return (
        !this.email ||
        !isValidEmail(this.email) ||
        this.isRequestingOtp ||
        this.isTryingLogin
      );
    },
  });

  useSignalEffect(() => {
    state.email = userState.localDb?.email || '';
  });

  const handleLogin = useCallback(async () => {
    // Validation checks
    if (state.loginStatus === 'in_progress') {
      return;
    }

    if (!state.email) {
      ToastManager.show({
        variant: 'warning',
        text: ERROR_MESSAGES.MISSING_EMAIL,
      });
      return;
    }

    const normalizedOtp = normalizeOTP(state.otp || '');
    if (!normalizedOtp || normalizedOtp.length !== LOGIN_CONSTANTS.OTP_CHAR_LENGTH) {
      ToastManager.show({
        variant: 'warning',
        text: ERROR_MESSAGES.INVALID_OTP(LOGIN_CONSTANTS.OTP_CHAR_LENGTH),
      });
      return;
    }

    state.loginStatus = 'in_progress';

    try {
      await API.logIn(normalizedOtp);
      state.loginStatus = 'succeeded';
    } catch (err) {
      console.warn('Login failed:', err);
      const detailedError = await extractErrorMessage(err);

      if (detailedError.toLowerCase().includes('session expired')) {
        userState.session_token = undefined;
      }

      ToastManager.show({
        variant: 'error',
        text: detailedError,
      });
      state.loginStatus = 'failed';
    }
  }, [state]);

  const handleRequestOTP = useCallback(async () => {
    if (state.otpRequestDisabled) {
      ToastManager.show({
        variant: 'warning',
        text: ERROR_MESSAGES.INVALID_EMAIL,
      });
      return;
    }

    if (state.otpReRequestTimeoutOn) {
      ToastManager.show({
        variant: 'warning',
        text: ERROR_MESSAGES.OTP_TIMEOUT(LOGIN_CONSTANTS.OTP_RE_REQUEST_TIMEOUT_SECONDS),
      });
      return;
    }

    userState.session_token = undefined;
    state.isRequestingOtp = true;
    state.otp = undefined;
    state.otpRequestedAt = Date.now();

    try {
      await API.requestOTP(state.email.toLowerCase());

      ToastManager.show({
        variant: 'success',
        text: SUCCESS_MESSAGES.OTP_REQUESTED,
      });

      // Block re-request until timeout expires
      state.otpReRequestTimeoutOn = true;
      setTimeout(
        () => (state.otpReRequestTimeoutOn = false),
        LOGIN_CONSTANTS.OTP_RE_REQUEST_TIMEOUT_SECONDS * 1000
      );
    } catch (err) {
      ToastManager.show({ variant: 'error', text: String(err) });
    } finally {
      state.isRequestingOtp = false;
    }
  }, [state]);

  const handlers = useMemo(
    () => ({
      handleLogin,
      handleRequestOTP,
      setEmail: (email: string) => {
        state.email = email;
      },
      setOTP: (otp: string) => {
        state.otp = otp;
      },
    }),
    [handleLogin, handleRequestOTP, state]
  );

  return [state, handlers];
};

// ============================================================================
// Sub-Components
// ============================================================================

interface EmailInputProps {
  email: string;
  isDisabled: boolean;
  onChangeEmail: (email: string) => void;
}

const EmailInput = ({ email, isDisabled, onChangeEmail }: EmailInputProps) => (
  <ControlledInputField
    type="text"
    label="Email"
    placeholder="Email"
    defaultValue={email}
    onChangeText={onChangeEmail}
    disabled={isDisabled}
    value={email}
    className="w-full"
    accessibilityLabel="Email address input"
    autoComplete="email"
  />
);

interface OTPInputProps {
  otp: string | undefined;
  isDisabled: boolean;
  onChangeOTP: (otp: string) => void;
}

const OTPInput = ({ otp, isDisabled, onChangeOTP }: OTPInputProps) => (
  <ControlledInputField
    placeholder="Code"
    type="text"
    autoComplete={Platform.OS === 'ios' ? 'one-time-code' : 'sms-otp'}
    maxLength={LOGIN_CONSTANTS.OTP_CHAR_LENGTH}
    onChangeText={onChangeOTP}
    disabled={isDisabled}
    value={otp}
    className="w-full"
    accessibilityLabel="One-time code input"
  />
);

interface LoginButtonProps {
  isLoading: boolean;
  isDisabled: boolean;
  onPress: () => void;
}

const LoginButton = ({ isLoading, isDisabled, onPress }: LoginButtonProps) => (
  <Button
    className="w-full py-4 flex-center shadow-sm shadow-info-500/50"
    onPress={onPress}
    processing={isLoading}
    softDisabled={isDisabled}
    text="Verify"
    accessibilityLabel="Verify login code"
  />
);

interface RequestOTPButtonProps {
  isDisabled: boolean;
  onPress: () => void;
}

const RequestOTPButton = ({ isDisabled, onPress }: RequestOTPButtonProps) => (
  <Button
    className="w-full py-4 flex-center shadow-sm shadow-info-500/50"
    onPress={onPress}
    softDisabled={isDisabled}
    text="Request Login Code"
    accessibilityLabel="Request one-time code"
  />
);

interface ResendCodeLinkProps {
  onPress: () => void;
}

const ResendCodeLink = ({ onPress }: ResendCodeLinkProps) => (
  <View className="w-full flex flex-row gap-2 items-center justify-center">
    <Text>Didn't get the code?</Text>
    <TouchableOpacity onPress={onPress} accessibilityLabel="Resend code button">
      <Text className="color-info-500 underline">Try again.</Text>
    </TouchableOpacity>
  </View>
);

interface HeaderProps {
  showOTPMessage: boolean;
}

const Header = ({ showOTPMessage }: HeaderProps) => (
  <Animated.View
    entering={FadeInUp.duration(LOGIN_CONSTANTS.ANIMATION_DURATION)}
    className="w-full justify-center flex-row flex-wrap gap-2 shrink"
  >
    <Image
      source={require('@/assets/images/logo.png')}
      className={clsx('aspect-square max-w-32 w-auto', {
        hidden: errorState.showErrorAlertBar,
      })}
      resizeMode="contain"
      accessibilityLabel="PulseTape logo"
    />
    <Text className="w-full text-left font-bold text-xl md:text-2xl">Enter Your Access Code</Text>
    {showOTPMessage && (
      <Animated.View entering={FadeInUp.duration(LOGIN_CONSTANTS.ANIMATION_DURATION)} className="w-full">
        <Text className="w-full text-left color-typography-500">
          Please enter the code sent to your email address.
        </Text>
      </Animated.View>
    )}
  </Animated.View>
);

interface WelcomeMessageProps {
  show: boolean;
}

const WelcomeMessage = ({ show }: WelcomeMessageProps) => {
  if (!show) return null;
  return (
    <Animated.View entering={FadeInDown.duration(LOGIN_CONSTANTS.ANIMATION_DURATION)} className="flex w-full flex-col gap-8">
      <Text className="text-lg italic">Welcome back!</Text>
    </Animated.View>
  );
};

interface SignUpLinkProps {
  onPress: () => void;
}

const SignUpLink = ({ onPress }: SignUpLinkProps) => (
  <Animated.View entering={FadeInDown.duration(LOGIN_CONSTANTS.ANIMATION_DURATION)} className="mt-auto flex w-full flex-col gap-1">
    <Text className="w-full text-center italic text-base">Don't have an account?</Text>
    <TouchableOpacity className="w-full bg-none py-4 flex-center" onPress={onPress} accessibilityLabel="Sign up button">
      <Text className="text-info-600 text-base">Sign Up</Text>
    </TouchableOpacity>
  </Animated.View>
);

// ============================================================================
// Main Component
// ============================================================================

export default function LoginPage() {
  const router = useAppRouter();
  const { alreadyRequestedOTP: alreadyRequestedOTPPageQueryParam, isNewAccount: isNewAccountPageQueryParam } =
    useLocalSearchParams() as unknown as PageParams;
  const isNewAccount = !!(userState.localDb?.email && isNewAccountPageQueryParam === 'true');
  const pageIsActive = useIsFocused();

  const [state, handlers] = useLoginForm(isNewAccount);

  // Initialize on page focus
  useEffect(() => {
    if (!pageIsActive || state.loginStatus !== 'unset') {
      return;
    }

    // Already logged in - navigate away
    if (userState.loggedIn) {
      router.navigate(WorkflowRoutes.postLogin);
      return;
    }

    // OTP was already requested from another page
    if (alreadyRequestedOTPPageQueryParam === 'true' && !state.otpRequestedAt) {
      state.otpRequestedAt = Date.now();
    }
  }, [state, alreadyRequestedOTPPageQueryParam, router, pageIsActive]);

  // Handle successful login
  useEffect(() => {
    if (state.loginStatus === 'succeeded') {
      router.navigate(WorkflowRoutes.postLogin);
    }
  }, [state.loginStatus, router]);

  const handleNavigateToSignUp = useCallback(() => {
    router.navigate('/onboarding/step1_reg_form');
  }, [router]);

  return (
    <StandardFullPage className="flex flex-col flex-nowrap gap-6 p-8 pt-[2px]">
      <Header showOTPMessage={state.showOTPInputField} />

      <WelcomeMessage show={!isNewAccount} />

      <KeyboardAvoidingView
        className="bg-white w-full flex flex-col flex-nowrap gap-4"
        keyboardVerticalOffset={LOGIN_CONSTANTS.KEYBOARD_VERTICAL_OFFSET}
      >
        {!isNewAccount && (
          <EmailInput
            email={state.email}
            isDisabled={state.isProcessing}
            onChangeEmail={handlers.setEmail}
          />
        )}

        {state.showOTPInputField && (
          <OTPInput
            otp={state.otp}
            isDisabled={state.isProcessing}
            onChangeOTP={handlers.setOTP}
          />
        )}
      </KeyboardAvoidingView>

      <View className="flex flex-col flex-wrap gap-8">
        {state.showOTPInputField ? (
          <LoginButton
            isLoading={state.isTryingLogin}
            isDisabled={!state.canTryLogin || state.isTryingLogin}
            onPress={handlers.handleLogin}
          />
        ) : (
          <RequestOTPButton
            isDisabled={state.otpRequestDisabled}
            onPress={handlers.handleRequestOTP}
          />
        )}

        {!!state.otpRequestedAt && <ResendCodeLink onPress={handlers.handleRequestOTP} />}
      </View>

      {!isNewAccount && <SignUpLink onPress={handleNavigateToSignUp} />}
    </StandardFullPage>
  );
}
