import { describe, expect, it } from 'vitest';
import { authErrorMessage, isEmailNotConfirmed } from '@/features/auth/authErrors';

describe('auth error messages', () => {
  it('maps known Supabase codes to clear messages', () => {
    expect(authErrorMessage({ code: 'invalid_credentials' })).toBe('Email or password is incorrect.');
    expect(authErrorMessage({ code: 'email_not_confirmed' })).toContain('not confirmed');
    expect(authErrorMessage({ code: 'over_request_rate_limit' })).toContain('Too many attempts');
    expect(authErrorMessage({ code: 'user_already_exists' })).toContain('already exists');
  });

  it('recognises legacy message text', () => {
    expect(authErrorMessage({ message: 'Invalid login credentials' })).toBe('Email or password is incorrect.');
    expect(authErrorMessage({ message: 'Email not confirmed' })).toContain('not confirmed');
    expect(isEmailNotConfirmed({ message: 'Email not confirmed' })).toBe(true);
  });

  it('does not leak raw provider errors', () => {
    const message = authErrorMessage({ message: 'duplicate key value violates unique constraint profiles_pkey' });
    expect(message).not.toContain('constraint');
    expect(message).toBe('Could not complete that request. Please try again.');
  });

  it('handles unknown values safely', () => {
    expect(authErrorMessage(null)).toBe('Could not complete that request. Please try again.');
    expect(authErrorMessage(undefined)).toBe('Could not complete that request. Please try again.');
    expect(isEmailNotConfirmed({ code: 'other' })).toBe(false);
  });
});
