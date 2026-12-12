import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
let failures = 0;

function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  } else {
    console.log(`ok   ${label}`);
  }
}

async function expectFailure(label, sql, params = []) {
  try {
    await db.query(sql, params);
    failures += 1;
    console.error(`FAIL ${label}: statement unexpectedly succeeded`);
  } catch {
    console.log(`ok   ${label}`);
  }
}

async function run(label, sql) {
  process.stdout.write(`${label} ... `);
  await db.exec(sql);
  console.log('ok');
}

await run('bootstrap auth stubs', `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;
  create role supabase_auth_admin nologin;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    raw_user_meta_data jsonb not null default '{}'::jsonb
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
`);

for (const file of [
  'supabase/migrations/20250101000000_pulse_schema.sql',
  'supabase/migrations/20250201000000_pulse_v2_gst_and_bills.sql',
  'supabase/migrations/20250301000000_pulse_v3_completion.sql',
]) {
  await run(file, await readFile(file, 'utf8'));
}
await run('v3 re-run', await readFile('supabase/migrations/20250301000000_pulse_v3_completion.sql', 'utf8'));

// Supabase Auth deletes auth.users as supabase_auth_admin, not as the table
// owner. Let the test assume that role so the cleanup trigger is exercised the
// same way it is in production.
await db.exec(`
  grant usage on schema auth to supabase_auth_admin;
  grant all on auth.users to supabase_auth_admin;
`);

const USER = '11111111-1111-1111-1111-111111111111';
const CUSTOMER = '22222222-2222-2222-2222-222222222222';

await db.query('insert into auth.users (id, email) values ($1, $2)', [USER, 'owner@example.com']);
await db.query(
  `update public.profiles
      set business_name = 'Pulse Traders',
          currency = 'INR',
          state_code = '27',
          gstin = '27AAPFU0939F1ZW',
          invoice_prefix = 'INV-',
          invoice_start_number = 1,
          round_invoice_totals = true
    where id = $1`,
  [USER],
);
await db.query(
  `insert into public.customers (id, user_id, name, state_code, gstin, registration_type)
   values ($1, $2, 'Acme Buyer', '27', '27AAPFU0939F1ZW', 'regular')`,
  [CUSTOMER, USER],
);
await db.query('select set_config($1, $2, false)', ['request.jwt.claim.sub', USER]);

const header = {
  customer_id: CUSTOMER,
  invoice_number: 'INV-0001',
  invoice_series: 'INV-',
  status: 'sent',
  supply_type: 'intra',
  place_of_supply: '27',
  issue_date: '2026-04-01',
  due_date: '2026-04-15',
  notes: 'Test invoice',
};
const items = [
  {
    position: 0,
    description: 'Consulting',
    hsn_sac: '9983',
    unit: 'HRS',
    quantity: 2,
    unit_price: 100,
    discount_percent: 10,
    gst_applicable: true,
    gst_rate: 18,
  },
  {
    position: 1,
    description: 'Support',
    hsn_sac: '9983',
    unit: 'NOS',
    quantity: 1,
    unit_price: 99.99,
    discount_percent: 0,
    gst_applicable: true,
    gst_rate: 18,
  },
];

const invoiceResult = await db.query(
  'select public.pulse_save_invoice(null, $1::jsonb, $2::jsonb) as id',
  [JSON.stringify(header), JSON.stringify(items)],
);
const invoiceId = invoiceResult.rows[0].id;

const totals = await db.query(
  `select subtotal, discount_total, cgst_amount, sgst_amount, igst_amount, gst_amount,
          round_off, total_amount, amount_paid, credited_amount, balance_due, sent_at is not null as has_sent_at
     from public.invoices where id = $1`,
  [invoiceId],
);
check('line and invoice totals', totals.rows[0], {
  subtotal: '279.99',
  discount_total: '20.00',
  cgst_amount: '25.20',
  sgst_amount: '25.20',
  igst_amount: '0.00',
  gst_amount: '50.40',
  round_off: '-0.39',
  total_amount: '330.00',
  amount_paid: '0.00',
  credited_amount: '0.00',
  balance_due: '330.00',
  has_sent_at: true,
});

const lines = await db.query(
  `select position, taxable_value, cgst_amount, sgst_amount, line_total
     from public.invoice_items where invoice_id = $1 order by position`,
  [invoiceId],
);
check('line arithmetic', lines.rows, [
  { position: 0, taxable_value: '180.00', cgst_amount: '16.20', sgst_amount: '16.20', line_total: '212.40' },
  { position: 1, taxable_value: '99.99', cgst_amount: '9.00', sgst_amount: '9.00', line_total: '117.99' },
]);

await db.query(
  `insert into public.payments (user_id, invoice_id, amount, paid_on, method, idempotency_key)
   values ($1, $2, 100, '2026-04-05', 'bank_transfer', 'test-key-0001')`,
  [USER, invoiceId],
);
const afterPayment = await db.query(
  'select amount_paid, balance_due from public.invoices where id = $1',
  [invoiceId],
);
check('payment updates paid and balance', afterPayment.rows[0], { amount_paid: '100.00', balance_due: '230.00' });

await expectFailure(
  'duplicate idempotency key is rejected by the unique index',
  `insert into public.payments (user_id, invoice_id, amount, paid_on, idempotency_key)
   values ($1, $2, 1, '2026-04-05', 'test-key-0001')`,
  [USER, invoiceId],
);
await expectFailure(
  'overpayment is rejected',
  `insert into public.payments (user_id, invoice_id, amount, paid_on)
   values ($1, $2, 231, '2026-04-05')`,
  [USER, invoiceId],
);

await db.query(
  `insert into public.credit_notes (user_id, invoice_id, credit_number, issue_date, reason, taxable_value, gst_rate)
   values ($1, $2, 'CN-0001', '2026-04-10', 'Service adjustment', 50, 18)`,
  [USER, invoiceId],
);
const afterCredit = await db.query(
  'select credited_amount, balance_due from public.invoices where id = $1',
  [invoiceId],
);
check('credit note updates credited amount', afterCredit.rows[0], {
  credited_amount: '59.00',
  balance_due: '171.00',
});

const creditSplit = await db.query(
  `select taxable_value, cgst_amount, sgst_amount, gst_amount, total_amount
     from public.credit_notes where invoice_id = $1`,
  [invoiceId],
);
check('credit note GST split', creditSplit.rows[0], {
  taxable_value: '50.00',
  cgst_amount: '4.50',
  sgst_amount: '4.50',
  gst_amount: '9.00',
  total_amount: '59.00',
});

await expectFailure(
  'credit note above the available balance is rejected',
  `insert into public.credit_notes (user_id, invoice_id, credit_number, issue_date, reason, taxable_value, gst_rate)
   values ($1, $2, 'CN-0002', '2026-04-10', 'Too much', 200, 18)`,
  [USER, invoiceId],
);

await db.query(
  `update public.credit_notes set status = 'void' where invoice_id = $1 and credit_number = 'CN-0001'`,
  [invoiceId],
);
const afterVoid = await db.query(
  'select credited_amount, balance_due from public.invoices where id = $1',
  [invoiceId],
);
check('voiding a credit note restores the balance', afterVoid.rows[0], {
  credited_amount: '0.00',
  balance_due: '230.00',
});

await expectFailure(
  'sent invoice cannot be moved back to draft',
  `select public.pulse_save_invoice($1, $2::jsonb, $3::jsonb)`,
  [invoiceId, JSON.stringify({ ...header, status: 'draft' }), JSON.stringify(items)],
);

const editedHeader = { ...header, invoice_number: 'INV-0001', notes: 'Edited' };
await db.query('select public.pulse_save_invoice($1, $2::jsonb, $3::jsonb)', [
  invoiceId,
  JSON.stringify(editedHeader),
  JSON.stringify(items),
]);
const afterEdit = await db.query(
  'select total_amount, amount_paid, balance_due, notes from public.invoices where id = $1',
  [invoiceId],
);
check('editing keeps payments and recalculates totals', afterEdit.rows[0], {
  total_amount: '330.00',
  amount_paid: '100.00',
  balance_due: '230.00',
  notes: 'Edited',
});

const auditCount = await db.query(
  `select count(*)::int as count from public.invoice_audit_log where invoice_id = $1`,
  [invoiceId],
);
check('audit history is recorded', auditCount.rows[0].count > 0, true);

await db.query(
  `update public.customers set name = 'Acme Buyer Pvt Ltd', phone = '+91 90000 00000' where id = $1`,
  [CUSTOMER],
);
const updatedCustomer = await db.query(
  'select name, phone from public.customers where id = $1',
  [CUSTOMER],
);
check('customer update', updatedCustomer.rows[0], {
  name: 'Acme Buyer Pvt Ltd',
  phone: '+91 90000 00000',
});
await expectFailure(
  'customer with invoices cannot be deleted',
  'delete from public.customers where id = $1',
  [CUSTOMER],
);

const expense = await db.query(
  `insert into public.expenses
     (user_id, supplier, description, category, expense_date, amount, gst_amount, due_date, is_bill)
   values ($1, 'Office Supplies', 'Paper and toner', 'Office', '2026-04-02', 118, 18, '2026-04-20', true)
   returning id, paid_on`,
  [USER],
);
check('expense create as unpaid bill', { paid_on: expense.rows[0].paid_on }, { paid_on: null });
const expenseId = expense.rows[0].id;
await db.query(
  `update public.expenses set paid_on = '2026-04-18' where id = $1`,
  [expenseId],
);
const paidExpense = await db.query(
  'select paid_on::text as paid_on from public.expenses where id = $1',
  [expenseId],
);
check('expense mark as paid', paidExpense.rows[0], { paid_on: '2026-04-18' });
await db.query('delete from public.expenses where id = $1', [expenseId]);
const deletedExpense = await db.query(
  'select count(*)::int as count from public.expenses where id = $1',
  [expenseId],
);
check('expense delete', deletedExpense.rows[0].count, 0);

const DELETE_USER = '33333333-3333-3333-3333-333333333333';
const DELETE_CUSTOMER = '44444444-4444-4444-4444-444444444444';
const DELETE_INVOICE = '55555555-5555-5555-5555-555555555555';
const DELETE_PAYMENT = '66666666-6666-6666-6666-666666666666';
await db.query('insert into auth.users (id, email) values ($1, $2)', [DELETE_USER, 'delete@example.com']);
await db.query(
  `insert into public.customers (id, user_id, name) values ($1, $2, 'Delete Me')`,
  [DELETE_CUSTOMER, DELETE_USER],
);
await db.query(
  `insert into public.invoices
     (id, user_id, customer_id, invoice_number, status, supply_type, place_of_supply, issue_date, due_date)
   values ($1, $2, $3, 'DEL-0001', 'sent', 'intra', '27', '2026-04-01', '2026-04-15')`,
  [DELETE_INVOICE, DELETE_USER, DELETE_CUSTOMER],
);
await db.query(
  `insert into public.invoice_items (user_id, invoice_id, position, description, quantity, unit_price)
   values ($1, $2, 0, 'Deletion test', 1, 100)`,
  [DELETE_USER, DELETE_INVOICE],
);
await db.query(
  `insert into public.payments (id, user_id, invoice_id, amount, paid_on, method)
   values ($1, $2, $3, 50, '2026-04-10', 'cash')`,
  [DELETE_PAYMENT, DELETE_USER, DELETE_INVOICE],
);
const beforeDelete = await db.query(
  `select
     (select count(*)::int from public.profiles where id = $1) as profiles,
     (select count(*)::int from public.customers where user_id = $1) as customers,
     (select count(*)::int from public.invoices where user_id = $1) as invoices,
     (select count(*)::int from public.invoice_items where user_id = $1) as items,
     (select count(*)::int from public.payments where user_id = $1) as payments`,
  [DELETE_USER],
);
check('auth-admin deletion fixture created', beforeDelete.rows[0], {
  profiles: 1,
  customers: 1,
  invoices: 1,
  items: 1,
  payments: 1,
});

await db.exec('set role supabase_auth_admin;');
let deleteError = null;
try {
  await db.query('delete from auth.users where id = $1', [DELETE_USER]);
} catch (error) {
  deleteError = error;
} finally {
  await db.exec('reset role;');
}
check('auth-admin deletion succeeds', deleteError ? deleteError.message : null, null);

const leftovers = await db.query(
  `select
     (select count(*)::int from public.profiles where id = $1) as profiles,
     (select count(*)::int from public.customers where user_id = $1) as customers,
     (select count(*)::int from public.invoices where user_id = $1) as invoices,
     (select count(*)::int from public.invoice_items where user_id = $1) as items,
     (select count(*)::int from public.payments where user_id = $1) as payments,
     (select count(*)::int from public.invoice_audit_log where user_id = $1) as audit`,
  [DELETE_USER],
);
check('user deletion removes all business rows', leftovers.rows[0], {
  profiles: 0,
  customers: 0,
  invoices: 0,
  items: 0,
  payments: 0,
  audit: 0,
});

await db.close();
if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log('all migration checks passed');
