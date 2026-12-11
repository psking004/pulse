import { describe, expect, it } from 'vitest';
import { gstinChecksumIsValid, isValidGstin, stateCodeFromGstin, validateGstin } from '@/lib/gstin';

// Check digit computed with the standard mod-36 algorithm; the rest is a
// structurally valid example, not a real taxpayer.
const VALID = '27AAPFU0939F1ZW';

describe('GSTIN validation', () => {
  it('accepts a structurally valid GSTIN with a correct checksum', () => {
    expect(validateGstin(VALID)).toBeNull();
    expect(isValidGstin(VALID)).toBe(true);
    expect(gstinChecksumIsValid(VALID)).toBe(true);
  });

  it('accepts lowercase input by normalising it', () => {
    expect(validateGstin(VALID.toLowerCase())).toBeNull();
  });

  it('allows an empty GSTIN for unregistered buyers', () => {
    expect(validateGstin('')).toBeNull();
    expect(validateGstin(null)).toBeNull();
    expect(validateGstin(undefined)).toBeNull();
  });

  it('rejects the wrong length or format', () => {
    expect(validateGstin('27AAPFU0939F1Z')).toContain('15 characters');
    expect(validateGstin('27aapfu0939f1zw')).toBeNull();
    expect(validateGstin('2XAAPFU0939F1ZW')).toContain('standard format');
  });

  it('rejects an unknown state code', () => {
    expect(validateGstin('99AAPFU0939F1ZW')).toContain('state code 99');
  });

  it('rejects a wrong checksum', () => {
    expect(validateGstin('27AAPFU0939F1ZV')).toContain('checksum');
  });

  it('extracts the state code', () => {
    expect(stateCodeFromGstin(VALID)).toBe('27');
    expect(stateCodeFromGstin('short')).toBeNull();
    expect(stateCodeFromGstin('99AAPFU0939F1ZW')).toBeNull();
  });
});
