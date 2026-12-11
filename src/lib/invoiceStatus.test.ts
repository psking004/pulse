import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, isISODate, todayISO } from '@/lib/dates';
import { computeBalance, daysOverdue, paymentStateFor } from '@/lib/invoiceStatus';

const invoice = (overrides: Partial<Parameters<typeof paymentStateFor>[0]> = {}) => ({
  status: 'sent' as const,
  total_amount: 100,
  amount_paid: 0,
  balance_due: 100,
  due_date: '2026-01-31',
  ...overrides,
});

describe('date helpers', () => {
  it('adds calendar days across month boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
  });

  it('counts whole days between dates', () => {
    expect(daysBetween('2026-01-01', '2026-01-31')).toBe(30);
    expect(daysBetween('2026-01-31', '2026-01-01')).toBe(-30);
  });

  it('validates real calendar dates', () => {
    expect(isISODate('2026-02-28')).toBe(true);
    expect(isISODate('2026-02-30')).toBe(false);
    expect(isISODate('28-02-2026')).toBe(false);
    expect(isISODate(todayISO())).toBe(true);
  });
});

describe('payment state', () => {
  it('prioritises void and draft over amounts', () => {
    expect(paymentStateFor(invoice({ status: 'void' }), '2026-02-01')).toBe('void');
    expect(paymentStateFor(invoice({ status: 'draft' }), '2026-02-01')).toBe('draft');
  });

  it('is paid when the balance is zero', () => {
    expect(paymentStateFor(invoice({ balance_due: 0, amount_paid: 100 }), '2026-02-01')).toBe('paid');
  });

  it('is overdue before it is partially paid', () => {
    expect(paymentStateFor(invoice({ amount_paid: 40, balance_due: 60 }), '2026-02-01')).toBe('overdue');
  });

  it('is partially paid when not yet due', () => {
    expect(paymentStateFor(invoice({ amount_paid: 40, balance_due: 60 }), '2026-01-15')).toBe('partially_paid');
    expect(paymentStateFor(invoice(), '2026-01-15')).toBe('unpaid');
  });

  it('computes overdue days and rounded balances', () => {
    expect(daysOverdue('2026-01-25', '2026-02-01')).toBe(7);
    expect(daysOverdue('2026-02-05', '2026-02-01')).toBe(0);
    expect(computeBalance(100.1, 0.2)).toBe(99.9);
  });
});
