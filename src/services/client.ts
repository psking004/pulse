import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/services/supabase';

/** Return the configured Supabase client or throw if env vars are missing. */
export function requireClient(): SupabaseClient {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** Id of the signed-in user. Throws if nobody is signed in. */
export async function currentUserId(): Promise<string> {
  const { data, error } = await requireClient().auth.getUser();
  if (error || !data.user) throw new Error('You are not signed in.');
  return data.user.id;
}

interface PostgrestLikeError {
  message: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

const FRIENDLY_DB_MESSAGES: Record<string, string> = {
  '23505': 'That value is already in use. Choose a different one.',
  '23503': 'This record is referenced by other records and cannot be changed or deleted.',
  '23514': 'Some of the values are not valid. Check the form and try again.',
  '42501': 'You do not have permission to change this record.',
  PGRST116: 'The requested record was not found.',
  PGRST301: 'Your session has expired. Sign in again.',
};

/**
 * Wrap a PostgREST error in an Error with a safe message. Database internals
 * (constraint names, SQL, table names) are not shown to the user.
 */
export function toServiceError(error: PostgrestLikeError): Error {
  const mapped = error.code ? FRIENDLY_DB_MESSAGES[error.code] : undefined;
  if (mapped) return new Error(mapped);

  // Receipt-friendly domain messages raised by our own database functions.
  const message = error.message.trim();
  const domainPrefixes = [
    'Invoice',
    'Payment',
    'Credit note',
    'Choose a customer',
    'An invoice needs',
    'A saved invoice',
    'The invoice',
    'The customer',
    'You are not signed in',
  ];
  if (domainPrefixes.some((prefix) => message.startsWith(prefix))) {
    return new Error(message);
  }
  return new Error('The database operation could not be completed. Please try again.');
}

/** Read the JSON error returned by an Edge Function, if present. */
export async function edgeFunctionError(error: unknown, fallback: string): Promise<string> {
  const candidate = error as { context?: { json?: () => Promise<unknown> }; message?: string };
  if (candidate?.context?.json) {
    try {
      const body = (await candidate.context.json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error.trim() !== '') {
        return body.error;
      }
    } catch {
      // Fall through to the generic message.
    }
  }
  return fallback;
}
