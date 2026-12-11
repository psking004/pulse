import type { CreditNote } from '@/types/domain';
import { currentUserId, requireClient, toServiceError } from '@/services/client';

export interface CreditNoteInput {
  invoice_id: string;
  credit_number: string;
  issue_date: string;
  reason: string;
  taxable_value: number;
  gst_rate: number;
  notes: string | null;
}

export type CreditNoteWithInvoice = CreditNote & {
  invoice: {
    id: string;
    invoice_number: string;
    customer: { name: string } | null;
  } | null;
};

export async function listCreditNoteNumbers(): Promise<string[]> {
  const { data, error } = await requireClient().from('credit_notes').select('credit_number');
  if (error) throw toServiceError(error);
  return ((data ?? []) as { credit_number: string }[]).map((row) => row.credit_number);
}

export async function createCreditNote(input: CreditNoteInput): Promise<CreditNote> {
  const uid = await currentUserId();
  const { data, error } = await requireClient()
    .from('credit_notes')
    .insert({ ...input, user_id: uid })
    .select()
    .single();
  if (error) throw toServiceError(error);
  return data as CreditNote;
}

export async function voidCreditNote(id: string): Promise<void> {
  const { error } = await requireClient().from('credit_notes').update({ status: 'void' }).eq('id', id);
  if (error) throw toServiceError(error);
}

/** All credit notes with the linked invoice and customer, newest first. */
export async function listCreditNotes(): Promise<CreditNoteWithInvoice[]> {
  const { data, error } = await requireClient()
    .from('credit_notes')
    .select('*, invoice:invoices(id, invoice_number, customer:customers(name))')
    .order('issue_date', { ascending: false });
  if (error) throw toServiceError(error);
  return (data ?? []) as CreditNoteWithInvoice[];
}

export interface GstReportCreditNote extends CreditNote {
  invoice: {
    invoice_number: string;
    customer: { name: string; gstin: string | null } | null;
  } | null;
}

/** Issued credit notes in an inclusive issue-date range, for the GST report. */
export async function listGstReportCreditNotes(from: string, to: string): Promise<GstReportCreditNote[]> {
  const { data, error } = await requireClient()
    .from('credit_notes')
    .select('*, invoice:invoices(invoice_number, customer:customers(name,gstin))')
    .eq('status', 'issued')
    .gte('issue_date', from)
    .lte('issue_date', to)
    .order('issue_date', { ascending: true });
  if (error) throw toServiceError(error);
  return (data ?? []) as GstReportCreditNote[];
}
