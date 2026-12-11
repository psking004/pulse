import { describe, expect, it } from 'vitest';
import { fromPaise, formatAmountPlain, parseAmount, round2, toPaise } from '@/lib/money';

describe('money helpers', () => {
  it('rounds to two decimals with half-up behaviour', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(2.675)).toBe(2.68);
    expect(round2(-1.005)).toBe(-1);
    expect(round2(10)).toBe(10);
  });

  it('converts between rupees and integer paise', () => {
    expect(toPaise(19.99)).toBe(1999);
    expect(toPaise(0.1 + 0.2)).toBe(30);
    expect(fromPaise(1999)).toBe(19.99);
  });

  it('parses user amount text and rejects invalid input', () => {
    expect(parseAmount('1,234.50')).toBe(1234.5);
    expect(parseAmount(' 42 ')).toBe(42);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
  });

  it('formats amounts in Indian grouping without a currency symbol', () => {
    expect(formatAmountPlain(1234567.5)).toBe('12,34,567.50');
    expect(formatAmountPlain(0)).toBe('0.00');
  });
});
