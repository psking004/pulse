interface AuthLikeError {
  message?: string;
  code?: string;
  status?: number;
}

const MESSAGES: Record<string, string> = {
  invalid_credentials: 'Email or password is incorrect.',
  email_not_confirmed: 'Your email is not confirmed yet. Open the confirmation link we emailed you, or resend it below.',
  over_request_rate_limit: 'Too many attempts in a short time. Wait a few minutes and try again.',
  over_email_send_rate_limit: 'Too many emails have been requested. Wait a few minutes before trying again.',
  weak_password: 'Choose a stronger password with at least 8 characters.',
  user_already_exists: 'An account with this email already exists. Sign in instead.',
  email_exists: 'An account with this email already exists. Sign in instead.',
  signup_disabled: 'New account signup is currently disabled.',
  email_address_invalid: 'Enter a valid email address.',
  same_password: 'Choose a password different from your current one.',
  session_not_found: 'Your session has expired. Sign in again.',
  flow_state_expired: 'This link has expired. Request a new one.',
  flow_state_not_found: 'This link is invalid. Request a new one.',
  otp_expired: 'This link has expired. Request a new one.',
};

/** Map Supabase auth errors to clear, non-enumerating user messages. */
export function authErrorMessage(error: unknown): string {
  const err = (error ?? {}) as AuthLikeError;
  if (err.code && MESSAGES[err.code]) return MESSAGES[err.code] as string;

  const raw = (err.message ?? '').toLowerCase();
  if (raw.includes('invalid login credentials')) return MESSAGES.invalid_credentials as string;
  if (raw.includes('email not confirmed')) return MESSAGES.email_not_confirmed as string;
  if (raw.includes('rate limit') || raw.includes('too many')) return MESSAGES.over_request_rate_limit as string;
  if (raw.includes('already registered') || raw.includes('already exists')) {
    return MESSAGES.user_already_exists as string;
  }
  if (raw.includes('password')) return 'Check the password and try again.';
  if (raw.includes('fetch') || raw.includes('network')) {
    return 'Could not reach the authentication service. Check your connection and try again.';
  }
  return 'Could not complete that request. Please try again.';
}

export function isEmailNotConfirmed(error: unknown): boolean {
  const err = (error ?? {}) as AuthLikeError;
  return err.code === 'email_not_confirmed' || (err.message ?? '').toLowerCase().includes('email not confirmed');
}
