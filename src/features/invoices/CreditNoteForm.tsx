import { useEffect, useId, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { isISODate, todayISO } from '@/lib/dates';
import { GST_RATE_OPTIONS, nextInvoiceNumber } from '@/lib/gst';
import { formatMoney, parseAmount, round2 } from '@/lib/money';
import { createCreditNote, listCreditNoteNumbers } from '@/services/creditNotes';

interface CreditNoteFormProps {
  invoiceId: string;
  available: number;
  currency: string;
  onSaved: () => void;
  onCancel: () => void;
}

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const TEXTAREA_CLASS =
  'w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const LABEL_CLASS = 'text-sm font-medium';

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function CreditNoteForm({ invoiceId, available, currency, onSaved, onCancel }: CreditNoteFormProps) {
  const uid = useId();
  const [numbers, setNumbers] = useState<string[] | null>(null);
  const [creditNumber, setCreditNumber] = useState('');
  const [issueDate, setIssueDate] = useState(todayISO());
  const [reason, setReason] = useState('');
  const [taxableValue, setTaxableValue] = useState('');
  const [gstRate, setGstRate] = useState('18');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listCreditNoteNumbers()
      .then((rows) => {
        if (cancelled) return;
        setNumbers(rows);
        setCreditNumber(nextInvoiceNumber(rows, 'CN-', 1));
      })
      .catch(() => {
        if (!cancelled) setNumbers([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);

    const parsed = parseAmount(taxableValue);
    if (parsed === null || parsed <= 0) {
      setError('Enter a taxable value greater than zero.');
      return;
    }
    const rate = Number(gstRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      setError('Choose a valid GST rate.');
      return;
    }
    const creditTotal = round2(parsed + round2((parsed * rate) / 100));
    if (creditTotal > available + 0.005) {
      setError(
        `The credit note total of ${formatMoney(creditTotal, currency)} is more than the available balance of ${formatMoney(available, currency)}.`,
      );
      return;
    }
    if (!isISODate(issueDate)) {
      setError('Enter a valid credit note date.');
      return;
    }
    if (reason.trim() === '') {
      setError('Enter the reason for the credit note.');
      return;
    }
    if (creditNumber.trim() === '') {
      setError('Enter a credit note number.');
      return;
    }
    if (numbers?.some((n) => n.toLowerCase() === creditNumber.trim().toLowerCase())) {
      setError(`Credit note number ${creditNumber.trim()} is already in use.`);
      return;
    }

    setSaving(true);
    try {
      await createCreditNote({
        invoice_id: invoiceId,
        credit_number: creditNumber.trim(),
        issue_date: issueDate,
        reason: reason.trim(),
        taxable_value: round2(parsed),
        gst_rate: rate,
        notes: notes.trim() === '' ? null : notes.trim(),
      });
      onSaved();
    } catch (err) {
      setError(messageOf(err, 'Could not issue the credit note.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-number`} className={LABEL_CLASS}>
            Credit note number *
          </label>
          <input
            id={`${uid}-number`}
            type="text"
            required
            maxLength={60}
            className={INPUT_CLASS}
            value={creditNumber}
            onChange={(event) => setCreditNumber(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-date`} className={LABEL_CLASS}>
            Date *
          </label>
          <input
            id={`${uid}-date`}
            type="date"
            required
            className={INPUT_CLASS}
            value={issueDate}
            onChange={(event) => setIssueDate(event.target.value)}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <label htmlFor={`${uid}-reason`} className={LABEL_CLASS}>
            Reason *
          </label>
          <input
            id={`${uid}-reason`}
            type="text"
            required
            maxLength={200}
            className={INPUT_CLASS}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-taxable`} className={LABEL_CLASS}>
            Taxable value ({currency}) *
          </label>
          <input
            id={`${uid}-taxable`}
            type="text"
            inputMode="decimal"
            required
            className={`${INPUT_CLASS} text-right tabular-nums`}
            value={taxableValue}
            onChange={(event) => setTaxableValue(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Available to credit: {formatMoney(available, currency)} including GST.
          </p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${uid}-rate`} className={LABEL_CLASS}>
            GST rate
          </label>
          <select
            id={`${uid}-rate`}
            className={INPUT_CLASS}
            value={gstRate}
            onChange={(event) => setGstRate(event.target.value)}
          >
            {GST_RATE_OPTIONS.map((rate) => (
              <option key={rate} value={String(rate)}>
                {rate}%
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <label htmlFor={`${uid}-notes`} className={LABEL_CLASS}>
            Notes
          </label>
          <textarea
            id={`${uid}-notes`}
            rows={2}
            className={TEXTAREA_CLASS}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Issuing…' : 'Issue credit note'}
        </Button>
      </div>
    </form>
  );
}
