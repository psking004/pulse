import { useEffect, useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageHeader } from '@/components/shared/PageHeader';
import { formatDate, isISODate, todayISO } from '@/lib/dates';
import { formatMoney, round2 } from '@/lib/money';
import { listGstReportCreditNotes, type GstReportCreditNote } from '@/services/creditNotes';
import { listGstReportInvoices, type GstReportInvoice } from '@/services/invoices';
import { getProfile } from '@/services/profile';

interface HsnRow {
  hsn: string;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

interface Summary {
  invoices: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const LABEL_CLASS = 'mb-1 block text-sm font-medium';

function monthStart(): string {
  const today = todayISO();
  return `${today.slice(0, 7)}-01`;
}

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, rows: Array<Array<string | number>>): void {
  const content = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function ReportsPage() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayISO());
  const [invoices, setInvoices] = useState<GstReportInvoice[]>([]);
  const [creditNotes, setCreditNotes] = useState<GstReportCreditNote[]>([]);
  const [currency, setCurrency] = useState('INR');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([getProfile(), listGstReportInvoices(from, to), listGstReportCreditNotes(from, to)])
      .then(([profile, rows, notes]) => {
        if (cancelled) return;
        setCurrency(profile.currency);
        setInvoices(rows);
        setCreditNotes(notes);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err, 'Could not load the GST report.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [from, to, attempt]);

  const summary = useMemo<Summary>(() => {
    let taxable = 0;
    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    for (const invoice of invoices) {
      taxable += invoice.subtotal;
      cgst += invoice.cgst_amount;
      sgst += invoice.sgst_amount;
      igst += invoice.igst_amount;
    }
    return {
      invoices: invoices.length,
      taxable: round2(taxable),
      cgst: round2(cgst),
      sgst: round2(sgst),
      igst: round2(igst),
      total: round2(taxable + cgst + sgst + igst),
    };
  }, [invoices]);

  const creditSummary = useMemo<Summary>(() => {
    let taxable = 0;
    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    for (const note of creditNotes) {
      taxable += note.taxable_value;
      cgst += note.cgst_amount;
      sgst += note.sgst_amount;
      igst += note.igst_amount;
    }
    return {
      invoices: creditNotes.length,
      taxable: round2(taxable),
      cgst: round2(cgst),
      sgst: round2(sgst),
      igst: round2(igst),
      total: round2(taxable + cgst + sgst + igst),
    };
  }, [creditNotes]);

  const netSummary = useMemo(() => {
    const taxable = round2(summary.taxable - creditSummary.taxable);
    const cgst = round2(summary.cgst - creditSummary.cgst);
    const sgst = round2(summary.sgst - creditSummary.sgst);
    const igst = round2(summary.igst - creditSummary.igst);
    return {
      taxable,
      cgst,
      sgst,
      igst,
      gst: round2(cgst + sgst + igst),
      total: round2(taxable + cgst + sgst + igst),
    };
  }, [summary, creditSummary]);

  const hsnRows = useMemo<HsnRow[]>(() => {
    const map = new Map<string, HsnRow>();
    for (const invoice of invoices) {
      for (const item of invoice.items) {
        const key = item.hsn_sac?.trim() || 'Unspecified';
        const row = map.get(key) ?? { hsn: key, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
        row.taxable = round2(row.taxable + item.taxable_value);
        row.cgst = round2(row.cgst + item.cgst_amount);
        row.sgst = round2(row.sgst + item.sgst_amount);
        row.igst = round2(row.igst + item.igst_amount);
        row.total = round2(row.taxable + row.cgst + row.sgst + row.igst);
        map.set(key, row);
      }
    }
    return [...map.values()].sort((a, b) => a.hsn.localeCompare(b.hsn));
  }, [invoices]);

  const money = (value: number): string => formatMoney(value, currency);
  const rangeValid = isISODate(from) && isISODate(to) && from <= to;

  function exportInvoices(): void {
    const rows: Array<Array<string | number>> = [
      ['Invoice number', 'Issue date', 'Customer', 'Customer GSTIN', 'Place of supply', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total'],
    ];
    for (const invoice of invoices) {
      rows.push([
        invoice.invoice_number,
        invoice.issue_date,
        invoice.customer?.name ?? '',
        invoice.customer?.gstin ?? '',
        invoice.place_of_supply ?? invoice.customer?.state_code ?? '',
        invoice.subtotal,
        invoice.cgst_amount,
        invoice.sgst_amount,
        invoice.igst_amount,
        invoice.total_amount,
      ]);
    }
    downloadCsv(`gst-invoices-${from}-to-${to}.csv`, rows);
  }

  function exportHsn(): void {
    const rows: Array<Array<string | number>> = [
      ['HSN/SAC', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Total'],
      ...hsnRows.map((row) => [row.hsn, row.taxable, row.cgst, row.sgst, row.igst, row.total]),
    ];
    downloadCsv(`gst-hsn-${from}-to-${to}.csv`, rows);
  }

  function exportCreditNotes(): void {
    const rows: Array<Array<string | number>> = [
      ['Credit note', 'Issue date', 'Invoice', 'Customer', 'Customer GSTIN', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Reason'],
    ];
    for (const note of creditNotes) {
      rows.push([
        note.credit_number,
        note.issue_date,
        note.invoice?.invoice_number ?? '',
        note.invoice?.customer?.name ?? '',
        note.invoice?.customer?.gstin ?? '',
        note.taxable_value,
        note.cgst_amount,
        note.sgst_amount,
        note.igst_amount,
        note.total_amount,
        note.reason,
      ]);
    }
    downloadCsv(`gst-credit-notes-${from}-to-${to}.csv`, rows);
  }

  return (
    <>
      <PageHeader
        title="GST reports"
        description="Tax summaries for sent invoices and issued credit notes in the selected date range."
      />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Date range</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
            <div>
              <label htmlFor="report-from" className={LABEL_CLASS}>
                From
              </label>
              <input
                id="report-from"
                type="date"
                className={INPUT_CLASS}
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="report-to" className={LABEL_CLASS}>
                To
              </label>
              <input
                id="report-to"
                type="date"
                className={INPUT_CLASS}
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
          </div>
          {!rangeValid ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Choose a valid date range; the start date must not be after the end date.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading GST report…
        </p>
      ) : null}

      {error ? (
        <div className="mb-6 flex items-center gap-3">
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        </div>
      ) : null}

      {!loading && rangeValid && invoices.length === 0 && creditNotes.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="No GST activity in this range"
          description="Only sent invoices and issued credit notes are included. Change the dates or mark drafts as sent."
        />
      ) : null}

      {invoices.length > 0 ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Invoice summary</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-6">
                <div>
                  <dt className="text-muted-foreground">Invoices</dt>
                  <dd className="text-lg font-semibold tabular-nums">{summary.invoices}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Taxable value</dt>
                  <dd className="text-lg font-semibold tabular-nums">{money(summary.taxable)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">CGST</dt>
                  <dd className="text-lg font-semibold tabular-nums">{money(summary.cgst)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">SGST</dt>
                  <dd className="text-lg font-semibold tabular-nums">{money(summary.sgst)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">IGST</dt>
                  <dd className="text-lg font-semibold tabular-nums">{money(summary.igst)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Total</dt>
                  <dd className="text-lg font-semibold tabular-nums">{money(summary.total)}</dd>
                </div>
              </dl>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="outline" onClick={exportInvoices}>
                  Export invoices CSV
                </Button>
                <Button variant="outline" onClick={exportHsn}>
                  Export HSN CSV
                </Button>
              </div>
            </CardContent>
          </Card>

          {creditNotes.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>Net position (invoices minus credit notes)</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-6">
                  <div>
                    <dt className="text-muted-foreground">Taxable value</dt>
                    <dd className="text-lg font-semibold tabular-nums">{money(netSummary.taxable)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">CGST</dt>
                    <dd className="text-lg font-semibold tabular-nums">{money(netSummary.cgst)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">SGST</dt>
                    <dd className="text-lg font-semibold tabular-nums">{money(netSummary.sgst)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">IGST</dt>
                    <dd className="text-lg font-semibold tabular-nums">{money(netSummary.igst)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Net GST</dt>
                    <dd className="text-lg font-semibold tabular-nums">{money(netSummary.gst)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Net total</dt>
                    <dd className="text-lg font-semibold tabular-nums">{money(netSummary.total)}</dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>HSN / SAC summary</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">HSN/SAC</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Taxable</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">CGST</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">SGST</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">IGST</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {hsnRows.map((row) => (
                    <tr key={row.hsn} className="border-b last:border-0">
                      <td className="px-3 py-2">{row.hsn}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.taxable)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.cgst)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.sgst)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.igst)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(row.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Invoices</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[48rem] text-sm">
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Invoice</th>
                    <th scope="col" className="px-3 py-2 font-medium">Date</th>
                    <th scope="col" className="px-3 py-2 font-medium">Customer</th>
                    <th scope="col" className="px-3 py-2 font-medium">GSTIN</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Taxable</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">CGST</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">SGST</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">IGST</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => (
                    <tr key={invoice.id} className="border-b last:border-0">
                      <td className="px-3 py-2 font-medium">{invoice.invoice_number}</td>
                      <td className="px-3 py-2">{formatDate(invoice.issue_date)}</td>
                      <td className="px-3 py-2">{invoice.customer?.name ?? '—'}</td>
                      <td className="px-3 py-2 font-mono text-xs">{invoice.customer?.gstin ?? '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(invoice.subtotal)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(invoice.cgst_amount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(invoice.sgst_amount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(invoice.igst_amount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(invoice.total_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {creditNotes.length > 0 ? (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Credit notes</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <dl className="mb-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-6">
              <div>
                <dt className="text-muted-foreground">Credit notes</dt>
                <dd className="text-lg font-semibold tabular-nums">{creditSummary.invoices}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Taxable value</dt>
                <dd className="text-lg font-semibold tabular-nums">{money(creditSummary.taxable)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">CGST</dt>
                <dd className="text-lg font-semibold tabular-nums">{money(creditSummary.cgst)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">SGST</dt>
                <dd className="text-lg font-semibold tabular-nums">{money(creditSummary.sgst)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">IGST</dt>
                <dd className="text-lg font-semibold tabular-nums">{money(creditSummary.igst)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Total</dt>
                <dd className="text-lg font-semibold tabular-nums">{money(creditSummary.total)}</dd>
              </div>
            </dl>

            <table className="w-full min-w-[52rem] text-sm">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Credit note</th>
                  <th scope="col" className="px-3 py-2 font-medium">Date</th>
                  <th scope="col" className="px-3 py-2 font-medium">Invoice</th>
                  <th scope="col" className="px-3 py-2 font-medium">Customer</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Taxable</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">CGST</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">SGST</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">IGST</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {creditNotes.map((note) => (
                  <tr key={note.id} className="border-b last:border-0">
                    <td className="px-3 py-2 font-medium">{note.credit_number}</td>
                    <td className="px-3 py-2">{formatDate(note.issue_date)}</td>
                    <td className="px-3 py-2">{note.invoice?.invoice_number ?? '—'}</td>
                    <td className="px-3 py-2">{note.invoice?.customer?.name ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(note.taxable_value)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(note.cgst_amount)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(note.sgst_amount)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(note.igst_amount)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(note.total_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4">
              <Button variant="outline" onClick={exportCreditNotes}>
                Export credit notes CSV
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
