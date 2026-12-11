import { describe, expect, it } from 'vitest';
import { amountInWords, numberToIndianWords } from '@/lib/amountInWords';

describe('amount in words', () => {
  it('uses the Indian crore/lakh/thousand grouping', () => {
    expect(numberToIndianWords(0)).toBe('Zero');
    expect(numberToIndianWords(15)).toBe('Fifteen');
    expect(numberToIndianWords(105)).toBe('One Hundred Five');
    expect(numberToIndianWords(100000)).toBe('One Lakh');
    expect(numberToIndianWords(12345678)).toBe('One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight');
  });

  it('adds paise when present', () => {
    expect(amountInWords(1234.5)).toBe('Rupees One Thousand Two Hundred Thirty Four and Fifty Paise Only');
    expect(amountInWords(100000)).toBe('Rupees One Lakh Only');
    expect(amountInWords(0)).toBe('Rupees Zero Only');
  });

  it('rounds paise and ignores negative signs on invoices', () => {
    expect(amountInWords(10.999)).toBe('Rupees Eleven Only');
    expect(amountInWords(-5)).toBe('Rupees Five Only');
  });

  it('supports a non-INR currency label', () => {
    expect(amountInWords(10, 'USD')).toBe('USD Ten Only');
  });
});
