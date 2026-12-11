import { describe, expect, it } from 'vitest';
import {
  calculateInvoice,
  calculateLine,
  GST_RATE_OPTIONS,
  isSupplyTypeAmbiguous,
  nextInvoiceNumber,
  roundOffFor,
  supplyTypeFor,
} from '@/lib/gst';

const line = (overrides: Partial<Parameters<typeof calculateLine>[0]> = {}) => ({
  quantity: 1,
  unit_price: 100,
  discount_percent: 0,
  gst_applicable: true,
  gst_rate: 18,
  ...overrides,
});

describe('GST line calculation', () => {
  it('splits intra-state tax into CGST and SGST, with SGST taking an odd paise', () => {
    const result = calculateLine(line({ quantity: 1, unit_price: 99.99, gst_rate: 18 }), 'intra');
    expect(result.taxable_value).toBe(99.99);
    expect(result.cgst_amount).toBe(9);
    expect(result.sgst_amount).toBe(9);
    expect(result.igst_amount).toBe(0);
    expect(result.line_total).toBe(117.99);
  });

  it('keeps the odd paisa in SGST', () => {
    const result = calculateLine(line({ unit_price: 0.07, gst_rate: 18 }), 'intra');
    expect(result.cgst_amount).toBe(0);
    expect(result.sgst_amount).toBe(0.01);
    expect(result.line_total).toBe(0.08);
  });

  it('uses IGST for inter-state supply', () => {
    const result = calculateLine(line({ unit_price: 1000, gst_rate: 12 }), 'inter');
    expect(result.cgst_amount).toBe(0);
    expect(result.sgst_amount).toBe(0);
    expect(result.igst_amount).toBe(120);
    expect(result.line_total).toBe(1120);
  });

  it('applies discount before tax', () => {
    const result = calculateLine(line({ quantity: 2, unit_price: 100, discount_percent: 10, gst_rate: 18 }), 'inter');
    expect(result.line_subtotal).toBe(200);
    expect(result.discount_amount).toBe(20);
    expect(result.taxable_value).toBe(180);
    expect(result.igst_amount).toBe(32.4);
    expect(result.line_total).toBe(212.4);
  });

  it('charges no tax when GST is not applicable', () => {
    const result = calculateLine(line({ gst_applicable: false, gst_rate: 18 }), 'intra');
    expect(result.cgst_amount).toBe(0);
    expect(result.sgst_amount).toBe(0);
    expect(result.igst_amount).toBe(0);
    expect(result.line_total).toBe(100);
  });

  it('handles fractional quantities without float drift', () => {
    const result = calculateLine(line({ quantity: 2.5, unit_price: 12.4, gst_rate: 0 }), 'inter');
    expect(result.line_total).toBe(31);
  });
});

describe('invoice totals and rounding', () => {
  it('sums line results in integer paise', () => {
    const { totals } = calculateInvoice(
      [
        line({ unit_price: 100, gst_rate: 18 }),
        line({ unit_price: 200, discount_percent: 10, gst_rate: 12 }),
      ],
      'inter',
    );
    expect(totals.subtotal).toBe(280);
    expect(totals.discount_total).toBe(20);
    expect(totals.igst_amount).toBe(39.6);
    expect(totals.gst_amount).toBe(39.6);
    expect(totals.total_amount).toBe(319.6);
    expect(totals.round_off).toBe(0);
  });

  it('rounds the grand total to the nearest rupee when enabled', () => {
    const { totals } = calculateInvoice([line({ unit_price: 99.99, gst_rate: 18 })], 'intra', true);
    expect(totals.total_amount).toBe(118);
    expect(totals.round_off).toBe(0.01);
  });

  it('rounds to the nearest rupee in both directions', () => {
    const up = calculateInvoice([line({ unit_price: 99.6, gst_rate: 0 })], 'intra', true);
    expect(up.totals.total_amount).toBe(100);
    expect(up.totals.round_off).toBe(0.4);

    const down = calculateInvoice([line({ unit_price: 99.4, gst_rate: 0 })], 'intra', true);
    expect(down.totals.total_amount).toBe(99);
    expect(down.totals.round_off).toBe(-0.4);
    expect(roundOffFor(99.4, true)).toBe(-0.4);
  });

  it('leaves the total in paise when rounding is disabled', () => {
    expect(roundOffFor(99.4, false)).toBe(0);
  });
});

describe('supply type and numbering', () => {
  it('treats equal state codes as intra-state supply', () => {
    expect(supplyTypeFor('27', '27')).toBe('intra');
    expect(supplyTypeFor('27', '07')).toBe('inter');
  });

  it('falls back to inter-state when a state code is missing', () => {
    expect(supplyTypeFor(null, '27')).toBe('inter');
    expect(supplyTypeFor('27', null)).toBe('inter');
    expect(isSupplyTypeAmbiguous('27', '')).toBe(true);
    expect(isSupplyTypeAmbiguous('27', '07')).toBe(false);
  });

  it('generates the next invoice number from the configured series and start', () => {
    expect(nextInvoiceNumber([], 'INV-', 1)).toBe('INV-0001');
    expect(nextInvoiceNumber(['INV-0001', 'INV-0007'], 'INV-', 1)).toBe('INV-0008');
    expect(nextInvoiceNumber([], 'ACM/25-', 50)).toBe('ACM/25-0050');
    expect(nextInvoiceNumber(['OTHER-0099'], 'INV-', 10)).toBe('INV-0010');
    expect(nextInvoiceNumber(['inv-0007'], 'INV-', 1)).toBe('INV-0008');
  });

  it('does not treat a longer number as the next sequence', () => {
    expect(nextInvoiceNumber(['INV-0009', 'INV-0100A'], 'INV-', 1)).toBe('INV-0010');
  });

  it('offers the standard GST slabs', () => {
    expect(GST_RATE_OPTIONS).toEqual([0, 0.25, 3, 5, 12, 18, 28]);
  });
});
