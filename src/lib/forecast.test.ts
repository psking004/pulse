import { describe, expect, it } from 'vitest';
import { buildForecast, type ForecastInput } from '@/lib/forecast';

function baseInput(overrides: Partial<ForecastInput> = {}): ForecastInput {
  return {
    today: '2026-01-10',
    starting_cash_balance: 1000,
    starting_cash_date: '2026-01-01',
    payments: [
      { amount: 500, paid_on: '2026-01-05' },
      { amount: 900, paid_on: '2025-12-20' },
    ],
    paid_expenses: [
      { amount: 200, paid_on: '2026-01-06' },
      { amount: 50, paid_on: '2025-12-15' },
    ],
    invoices: [
      {
        id: 'inv-1',
        customer_name: 'Overdue Co',
        invoice_number: 'INV-0001',
        balance_due: 1000,
        due_date: '2026-01-05',
        status: 'sent',
      },
      {
        id: 'inv-2',
        customer_name: 'Future Co',
        invoice_number: 'INV-0002',
        balance_due: 500,
        due_date: '2026-01-20',
        status: 'sent',
      },
      {
        id: 'inv-3',
        customer_name: 'Draft Co',
        invoice_number: 'INV-0003',
        balance_due: 3000,
        due_date: '2026-01-15',
        status: 'draft',
      },
      {
        id: 'inv-4',
        customer_name: 'Paid Co',
        invoice_number: 'INV-0004',
        balance_due: 0,
        due_date: '2026-01-15',
        status: 'sent',
      },
    ],
    bills: [
      { id: 'bill-1', supplier: 'Supplier A', amount: 300, due_date: '2026-01-12' },
      { id: 'bill-2', supplier: 'Supplier B', amount: 400, due_date: '2026-02-20' },
    ],
    ...overrides,
  };
}

describe('cashflow forecast', () => {
  it('counts only cash movements inside the starting-cash window', () => {
    const result = buildForecast(baseInput());
    // 1000 + 500 - 200; payments/expenses before starting_cash_date are ignored.
    expect(result.current_cash).toBe(1300);
  });

  it('treats overdue sent invoices as collectible today and ignores drafts and zero balances', () => {
    const result = buildForecast(baseInput());
    const ids = result.events.map((event) => event.source_id);
    expect(ids).toContain('inv-1');
    expect(ids).toContain('inv-2');
    expect(ids).not.toContain('inv-3');
    expect(ids).not.toContain('inv-4');

    const overdue = result.events.find((event) => event.source_id === 'inv-1');
    expect(overdue?.date).toBe('2026-01-10');
    expect(overdue?.is_overdue_assumed).toBe(true);
  });

  it('summarises 30 and 90 day horizons with inflows and outflows', () => {
    const result = buildForecast(baseInput());
    expect(result.base_series).toHaveLength(91);
    expect(result.horizon30).toEqual({
      end_balance: 2500,
      inflows: 1500,
      outflows: 300,
      // Today's opening point already includes the overdue invoice collected today.
      min_balance: 2000,
    });
    expect(result.horizon90).toEqual({
      end_balance: 2100,
      inflows: 1500,
      outflows: 700,
      min_balance: 2000,
    });
  });

  it('simulates a delayed payment and reports the horizon impact', () => {
    const result = buildForecast(
      baseInput({ delay_invoice_id: 'inv-2', delay_days: 30 }),
    );
    expect(result.simulated_series).toHaveLength(91);
    // 2026-01-20 + 30 days falls outside the 30-day window.
    expect(result.simulated_horizon30?.end_balance).toBe(2000);
    expect(result.simulation_impact_30).toBe(-500);
    // The 90-day window still includes the payment.
    expect(result.simulated_horizon90?.end_balance).toBe(2100);
    expect(result.simulation_impact_90).toBe(0);
  });

  it('returns no simulation when the delay is not selected or not positive', () => {
    expect(buildForecast(baseInput()).simulated_series).toBeNull();
    expect(buildForecast(baseInput({ delay_invoice_id: 'inv-2', delay_days: 0 })).simulated_series).toBeNull();
  });
});
