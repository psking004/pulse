import { INDIAN_STATES } from '@/lib/indianStates';

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const STATE_CODES = new Set(INDIAN_STATES.map((state) => state.code));

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function charValue(ch: string): number {
  return ALPHABET.indexOf(ch);
}

/** The 15th character is a mod-36 checksum over the first 14 characters. */
export function gstinChecksumIsValid(gstin: string): boolean {
  const value = gstin.trim().toUpperCase();
  if (value.length !== 15) return false;
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const code = charValue(value[i] ?? '');
    if (code < 0) return false;
    const weight = i % 2 === 0 ? 1 : 2;
    sum += code * weight;
  }
  const check = (36 - (sum % 36)) % 36;
  return charValue(value[14] ?? '') === check;
}

/** Returns a human-readable error, or null when the GSTIN is valid. */
export function validateGstin(input: string | null | undefined): string | null {
  const gstin = (input ?? '').trim().toUpperCase();
  if (gstin === '') return null;
  if (!GSTIN_RE.test(gstin)) {
    return 'GSTIN must be 15 characters in the standard format, e.g. 27AAPFU0939F1ZV.';
  }
  const stateCode = gstin.slice(0, 2);
  if (!STATE_CODES.has(stateCode)) {
    return `The GSTIN starts with state code ${stateCode}, which is not a valid Indian GST state code.`;
  }
  if (!gstinChecksumIsValid(gstin)) {
    return 'The GSTIN checksum is invalid. Check the number against the customer records.';
  }
  return null;
}

/** State code encoded in a GSTIN, or null when it is not a known state. */
export function stateCodeFromGstin(input: string | null | undefined): string | null {
  const gstin = (input ?? '').trim().toUpperCase();
  if (gstin.length !== 15) return null;
  const code = gstin.slice(0, 2);
  return STATE_CODES.has(code) ? code : null;
}

/** True when the GSTIN is structurally valid (no message needed). */
export function isValidGstin(input: string | null | undefined): boolean {
  return validateGstin(input) === null;
}
