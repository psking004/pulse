import type {
  CreditNote,
  InvoiceAuditEntry,
  InvoiceDetail,
  InvoiceStatus,
  InvoiceWithCustomer,
  SupplyType,
} from '@/types/domain';
import { currentUserId, requireClient, toServiceError } from '@/services/client';

/** Header fields accepted by pulse_save_invoice. Totals are always derived by the database. */
export interface InvoiceHeaderInput {
  customer_id: string;
  invoice_number: string;
  invoice_series: string;
  status: Exclude<InvoiceStatus, 'void'>;
  supply_type: SupplyType;
  place_of_supply: string | null;
  issue_date: string;
  due_date: string;
  notes: string | null;
}

/** Editable line fields. Discount, taxable value, tax split and total are derived by the database. */
export interface InvoiceItemInput {
  position: number;
  description: string;
  hsn_sac: string | null;
  unit: string;
  quantity: number;
  unit_price: number;
  discount_percent: number;
  gst_applicable: boolean;
  gst_rate: number;
}

/** All invoices with their customer summary, newest first. */
export async function listInvoices(): Promise<InvoiceWithCustomer[]> {
  const { data, error } = await requireClient()
    .from('invoices')
    .select('*, customer:customers(id,name,gstin,state_code)')
    .order('issue_date', { ascending: false })
    .order('invoice_number', { ascending: false });
  if (error) throw toServiceError(error);
  return (data ?? []) as InvoiceWithCustomer[];
}

/** One invoice with customer, line items, payments and credit notes. */
export async function getInvoice(id: string): Promise<InvoiceDetail> {
  const { data, error } = await requireClient()
    .from('invoices')
    .select('*, customer:customers(*), items:invoice_items(*), payments(*), credit_notes(*)')
    .eq('id', id)
    .single();
  if (error) throw toServiceError(error);
  const detail = data as InvoiceDetail & { credit_notes?: CreditNote[] };
  return {
    ...detail,
    items: [...detail.items].sort((a, b) => a.position - b.position),
    payments: [...detail.payments].sort((a, b) => b.paid_on.localeCompare(a.paid_on)),
    credit_notes: [...(detail.credit_notes ?? [])].sort((a, b) => b.issue_date.localeCompare(a.issue_date)),
  };
}

/** Every invoice number in use, for next-number generation and duplicate checks. */
export async function listInvoiceNumbers(): Promise<string[]> {
  const { data, error } = await requireClient().from('invoices').select('invoice_number');
  if (error) throw toServiceError(error);
  return ((data ?? []) as { invoice_number: string }[]).map((row) => row.invoice_number);
}

/** Insert header and lines in one database transaction. Returns the invoice id. */
export async function createInvoice(header: InvoiceHeaderInput, items: InvoiceItemInput[]): Promise<string> {
  const { data, error } = await requireClient().rpc('pulse_save_invoice', {
    p_invoice_id: null,
    p_header: header,
    p_items: items,
  });
  if (error) throw toServiceError(error);
  return data as string;
}

/** Replace header and lines in one database transaction. */
export async function updateInvoice(id: string, header: InvoiceHeaderInput, items: InvoiceItemInput[]): Promise<void> {
  const { error } = await requireClient().rpc('pulse_save_invoice', {
    p_invoice_id: id,
    p_header: header,
    p_items: items,
  });
  if (error) throw toServiceError(error);
}

/** Delete an invoice. Payments or other dependencies block deletion. */
export async function deleteInvoice(id: string): Promise<void> {
  const { error } = await requireClient().from('invoices').delete().eq('id', id);
  if (error) throw toServiceError(error);
}

/** Set an invoice's stored status (draft, sent or void). */
export async function setInvoiceStatus(id: string, status: InvoiceStatus): Promise<void> {
  const patch: { status: InvoiceStatus; sent_at?: string } = { status };
  if (status === 'sent') patch.sent_at = new Date().toISOString();
  const { error } = await requireClient().from('invoices').update(patch).eq('id', id);
  if (error) throw toServiceError(error);
}

/** Append-only invoice history, newest first. */
export async function listInvoiceAudit(invoiceId: string): Promise<InvoiceAuditEntry[]> {
  const { data, error } = await requireClient()
    .from('invoice_audit_log')
    .select('*')
    .eq('invoice_id', invoiceId)
    .order('changed_at', { ascending: false })
    .limit(30);
  if (error) throw toServiceError(error);
  return (data ?? []) as InvoiceAuditEntry[];
}

export interface GstReportInvoice extends InvoiceWithCustomer {
  items: {
    hsn_sac: string | null;
    description: string;
    taxable_value: number;
    cgst_amount: number;
    sgst_amount: number;
    igst_amount: number;
  }[];
}

/** Sent invoices in an inclusive issue-date range, with lines for HSN reporting. */
export async function listGstReportInvoices(from: string, to: string): Promise<GstReportInvoice[]> {
  const { data, error } = await requireClient()
    .from('invoices')
    .select('*, customer:customers(id,name,gstin,state_code), items:invoice_items(hsn_sac,description,taxable_value,cgst_amount,sgst_amount,igst_amount)')
    .eq('status', 'sent')
    .gte('issue_date', from)
    .lte('issue_date', to)
    .order('issue_date', { ascending: true });
  if (error) throw toServiceError(error);
  return (data ?? []) as GstReportInvoice[];
}

/** The signed-in user's id, exported for callers that need it when building rows. */
export { currentUserId };
