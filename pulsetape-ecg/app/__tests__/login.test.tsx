import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { useIsFocused } from '@react-navigation/native';
import { useLocalSearchParams } from 'expo-router';
import { useAppRouter } from '@/utils/hooks';
import { userState, ToastManager } from '@/store';
import { API } from '@/utils/api';
import { WorkflowRoutes } from '@/utils/misc';
import { FailedValidationError, UnexpectedServerResponseError } from '@/types';
import LoginPage from '../login';

// ============================================================================
// Mocks
// ============================================================================

jest.mock('@react-navigation/native', () => ({
  useIsFocused: jest.fn(),
}));

jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(),
}));

jest.mock('@/utils/hooks', () => ({
  useAppRouter: jest.fn(),
}));

jest.mock('@/store', () => ({
  userState: {
    localDb: null,
    session_token: 'test-token',
    loggedIn: false,
  },
  ToastManager: {
    show: jest.fn(),
  },
  errorState: {
    showErrorAlertBar: false,
  },
}));

jest.mock('@/utils/api', () => ({
  API: {
    requestOTP: jest.fn(),
    logIn: jest.fn(),
  },
}));

jest.mock('@/layouts/StandardFullPage', () => ({
  StandardFullPage: ({ children }: any) => <>{children}</>,
}));

jest.mock('@/components/Button', () => ({
  Button: ({ onPress, text, disabled }: any) => (
    <button onPress={onPress} disabled={disabled}>
      {text}
    </button>
  ),
}));

jest.mock('@/components/ControlledInputField', () => ({
  ControlledInputField: ({ onChangeText, value, placeholder }: any) => (
    <input
      onChange={(e) => onChangeText(e.target.value)}
      value={value}
      placeholder={placeholder}
    />
  ),
}));

jest.mock('@/components/KeyboardAvoidingView', () => ({
  KeyboardAvoidingView: ({ children }: any) => <>{children}</>,
}));

// ============================================================================
// Utility Function Tests
// ============================================================================

describe('Login Utility Functions', () => {
  describe('isValidEmail', () => {
    it('should validate correct email addresses', () => {
      const { isValidEmail } = require('../login');
      expect(isValidEmail('test@example.com')).toBe(true);
      expect(isValidEmail('user@domain.co.uk')).toBe(true);
    });

    it('should reject invalid email addresses', () => {
      const { isValidEmail } = require('../login');
      expect(isValidEmail('invalid.email')).toBe(false);
      expect(isValidEmail('test@')).toBe(false);
      expect(isValidEmail('@example.com')).toBe(false);
      expect(isValidEmail('')).toBe(false);
    });
  });

  describe('normalizeOTP', () => {
    it('should normalize OTP by removing special characters and converting to uppercase', () => {
      const { normalizeOTP } = require('../login');
      expect(normalizeOTP('123-456')).toBe('123456');
      expect(normalizeOTP('abc def')).toBe('ABCDEF');
      expect(normalizeOTP('a1b2c3')).toBe('A1B2C3');
    });

    it('should handle empty strings', () => {
      const { normalizeOTP } = require('../login');
      expect(normalizeOTP('')).toBe('');
    });
  });

  describe('extractErrorMessage', () => {
    it('should extract error from FailedValidationError', async () => {
      const error = new FailedValidationError({
        errorsByField: { email: 'Invalid email' },
        rawErrorDetails: [],
      });
      const { extractErrorMessage } = require('../login');
      const message = await extractErrorMessage(error);
      expect(message).toBe('Invalid email');
    });

    it('should handle UnexpectedServerResponseError with 401 status', async () => {
      const mockResponse = {
        status: 401,
        clone: jest.fn().mockReturnValue({
          json: jest.fn().mockResolvedValue({ detail: 'Session expired' }),
        }),
      };
      const error = new UnexpectedServerResponseError(mockResponse);
      const { extractErrorMessage } = require('../login');
      const message = await extractErrorMessage(error);
      expect(message).toContain('Session expired');
    });

    it('should return default message for unknown errors', async () => {
      const { extractErrorMessage } = require('../login');
      const message = await extractErrorMessage(new Error('Unknown error'));
      expect(message).toBe('Failed to login. Please double-check your email and one-time code.');
    });
  });
});

// ============================================================================
// Component Tests
// ============================================================================

describe('Login Page Component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useIsFocused as jest.Mock).mockReturnValue(true);
    (useLocalSearchParams as jest.Mock).mockReturnValue({
      alreadyRequestedOTP: undefined,
      isNewAccount: 'false',
    });
    (useAppRouter as jest.Mock).mockReturnValue({
      navigate: jest.fn(),
    });
  });

  describe('Rendering', () => {
    it('should render the login page', () => {
      render(<LoginPage />);
      expect(screen.getByText('Enter Your Access Code')).toBeTruthy();
    });

    it('should render email input for existing accounts', () => {
      render(<LoginPage />);
      expect(screen.getByPlaceholderText('Email')).toBeTruthy();
    });

    it('should show request login code button initially', () => {
      render(<LoginPage />);
      expect(screen.getByText('Request Login Code')).toBeTruthy();
    });

    it('should show welcome message for existing accounts', () => {
      render(<LoginPage />);
      expect(screen.getByText('Welcome back!')).toBeTruthy();
    });

    it('should show sign up link for existing accounts', () => {
      render(<LoginPage />);
      expect(screen.getByText('Sign Up')).toBeTruthy();
    });

    it('should not show OTP input initially', () => {
      render(<LoginPage />);
      expect(screen.queryByPlaceholderText('Code')).toBeFalsy();
    });
  });

  describe('OTP Request Flow', () => {
    it('should show error toast when email is empty', async () => {
      render(<LoginPage />);
      const button = screen.getByText('Request Login Code');
      fireEvent.press(button);

      await waitFor(() => {
        expect(ToastManager.show).toHaveBeenCalledWith({
          variant: 'warning',
          text: 'Can not request a code - is that a valid email address?',
        });
      });
    });

    it('should show error toast when email is invalid', async () => {
      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'invalid-email');

      const button = screen.getByText('Request Login Code');
      fireEvent.press(button);

      await waitFor(() => {
        expect(ToastManager.show).toHaveBeenCalledWith({
          variant: 'warning',
          text: 'Can not request a code - is that a valid email address?',
        });
      });
    });

    it('should call API.requestOTP with valid email', async () => {
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const button = screen.getByText('Request Login Code');
      fireEvent.press(button);

      await waitFor(() => {
        expect(API.requestOTP).toHaveBeenCalledWith('test@example.com');
      });
    });

    it('should show success toast after OTP request', async () => {
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const button = screen.getByText('Request Login Code');
      fireEvent.press(button);

      await waitFor(() => {
        expect(ToastManager.show).toHaveBeenCalledWith({
          variant: 'success',
          text: 'Login code requested. Please check your email.',
        });
      });
    });

    it('should prevent re-requesting OTP within timeout', async () => {
      jest.useFakeTimers();
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const button = screen.getByText('Request Login Code');
      fireEvent.press(button);

      await waitFor(() => {
        expect(API.requestOTP).toHaveBeenCalledTimes(1);
      });

      // Try to request again immediately
      fireEvent.press(button);

      await waitFor(() => {
        expect(ToastManager.show).toHaveBeenCalledWith({
          variant: 'warning',
          text: expect.stringContaining('Sorry, but you must wait'),
        });
      });

      jest.useRealTimers();
    });
  });

  describe('Login Flow', () => {
    it('should show OTP input after OTP is requested', async () => {
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });
      (userState.session_token as any) = 'test-token';

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const requestButton = screen.getByText('Request Login Code');
      fireEvent.press(requestButton);

      await waitFor(() => {
        expect(screen.getByPlaceholderText('Code')).toBeTruthy();
      });
    });

    it('should show error when OTP is too short', async () => {
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });
      (userState.session_token as any) = 'test-token';

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const requestButton = screen.getByText('Request Login Code');
      fireEvent.press(requestButton);

      await waitFor(() => {
        const otpInput = screen.getByPlaceholderText('Code');
        fireEvent.changeText(otpInput, '123');

        const verifyButton = screen.getByText('Verify');
        fireEvent.press(verifyButton);
      });

      await waitFor(() => {
        expect(ToastManager.show).toHaveBeenCalledWith({
          variant: 'warning',
          text: expect.stringContaining('must be 6 characters long'),
        });
      });
    });

    it('should call API.logIn with normalized OTP', async () => {
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });
      (API.logIn as jest.Mock).mockResolvedValue({ success: true });
      (userState.session_token as any) = 'test-token';

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const requestButton = screen.getByText('Request Login Code');
      fireEvent.press(requestButton);

      await waitFor(() => {
        const otpInput = screen.getByPlaceholderText('Code');
        fireEvent.changeText(otpInput, '123-456');

        const verifyButton = screen.getByText('Verify');
        fireEvent.press(verifyButton);
      });

      await waitFor(() => {
        expect(API.logIn).toHaveBeenCalledWith('123456');
      });
    });

    it('should navigate to post-login page on successful login', async () => {
      const mockNavigate = jest.fn();
      (useAppRouter as jest.Mock).mockReturnValue({
        navigate: mockNavigate,
      });
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });
      (API.logIn as jest.Mock).mockResolvedValue({ success: true });
      (userState.session_token as any) = 'test-token';

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const requestButton = screen.getByText('Request Login Code');
      fireEvent.press(requestButton);

      await waitFor(() => {
        const otpInput = screen.getByPlaceholderText('Code');
        fireEvent.changeText(otpInput, '123456');

        const verifyButton = screen.getByText('Verify');
        fireEvent.press(verifyButton);
      });

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith(WorkflowRoutes.postLogin);
      });
    });

    it('should show error toast on failed login', async () => {
      (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });
      (API.logIn as jest.Mock).mockRejectedValue(new Error('Login failed'));
      (userState.session_token as any) = 'test-token';

      render(<LoginPage />);
      const emailInput = screen.getByPlaceholderText('Email');
      fireEvent.changeText(emailInput, 'test@example.com');

      const requestButton = screen.getByText('Request Login Code');
      fireEvent.press(requestButton);

      await waitFor(() => {
        const otpInput = screen.getByPlaceholderText('Code');
        fireEvent.changeText(otpInput, '123456');

        const verifyButton = screen.getByText('Verify');
        fireEvent.press(verifyButton);
      });

      await waitFor(() => {
        expect(ToastManager.show).toHaveBeenCalledWith({
          variant: 'error',
          text: expect.any(String),
        });
      });
    });
  });

  describe('Navigation', () => {
    it('should navigate to sign up page when clicking sign up link', async () => {
      const mockNavigate = jest.fn();
      (useAppRouter as jest.Mock).mockReturnValue({
        navigate: mockNavigate,
      });

      render(<LoginPage />);
      const signUpLink = screen.getByText('Sign Up');
      fireEvent.press(signUpLink);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/onboarding/step1_reg_form');
      });
    });

    it('should navigate away if already logged in', () => {
      const mockNavigate = jest.fn();
      (useAppRouter as jest.Mock).mockReturnValue({
        navigate: mockNavigate,
      });
      (userState.loggedIn as any) = true;

      render(<LoginPage />);

      expect(mockNavigate).toHaveBeenCalledWith(WorkflowRoutes.postLogin);
    });
  });

  describe('Page Focus', () => {
    it('should not initialize when page is not focused', () => {
      (useIsFocused as jest.Mock).mockReturnValue(false);
      const mockNavigate = jest.fn();
      (useAppRouter as jest.Mock).mockReturnValue({
        navigate: mockNavigate,
      });
      (userState.loggedIn as any) = true;

      render(<LoginPage />);

      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('should pre-populate OTP request time from query params', () => {
      (useLocalSearchParams as jest.Mock).mockReturnValue({
        alreadyRequestedOTP: 'true',
        isNewAccount: 'false',
      });
      (userState.session_token as any) = 'test-token';

      render(<LoginPage />);

      // OTP input should be visible since alreadyRequestedOTP is true
      expect(screen.getByPlaceholderText('Code')).toBeTruthy();
    });
  });
});

// ============================================================================
// Integration Tests
// ============================================================================

describe('Login Page Integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useIsFocused as jest.Mock).mockReturnValue(true);
    (useLocalSearchParams as jest.Mock).mockReturnValue({
      alreadyRequestedOTP: undefined,
      isNewAccount: 'false',
    });
    (useAppRouter as jest.Mock).mockReturnValue({
      navigate: jest.fn(),
    });
  });

  it('should complete full login flow: request OTP -> enter code -> login', async () => {
    const mockNavigate = jest.fn();
    (useAppRouter as jest.Mock).mockReturnValue({
      navigate: mockNavigate,
    });
    (API.requestOTP as jest.Mock).mockResolvedValue({ success: true });
    (API.logIn as jest.Mock).mockResolvedValue({ success: true });
    (userState.session_token as any) = 'test-token';

    render(<LoginPage />);

    // Step 1: Enter email and request OTP
    const emailInput = screen.getByPlaceholderText('Email');
    fireEvent.changeText(emailInput, 'user@example.com');

    const requestButton = screen.getByText('Request Login Code');
    fireEvent.press(requestButton);

    await waitFor(() => {
      expect(API.requestOTP).toHaveBeenCalledWith('user@example.com');
      expect(ToastManager.show).toHaveBeenCalledWith({
        variant: 'success',
        text: 'Login code requested. Please check your email.',
      });
    });

    // Step 2: OTP input should now be visible
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Code')).toBeTruthy();
    });

    // Step 3: Enter OTP and verify
    const otpInput = screen.getByPlaceholderText('Code');
    fireEvent.changeText(otpInput, 'ABCDEF');

    const verifyButton = screen.getByText('Verify');
    fireEvent.press(verifyButton);

    await waitFor(() => {
      expect(API.logIn).toHaveBeenCalledWith('ABCDEF');
      expect(mockNavigate).toHaveBeenCalledWith(WorkflowRoutes.postLogin);
    });
  });
});
