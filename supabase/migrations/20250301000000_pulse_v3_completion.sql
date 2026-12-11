-- PULSE v3: account lifecycle, GST billing completion, integrity and audit.
-- Additive and repair migration. Apply after the v1 and v2 migrations.
--
-- What this fixes:
--   * User deletion failing with 42501 "permission denied for table invoices".
--     Supabase Auth deletes auth.users as supabase_auth_admin, so the cascade into
--     public tables could not pass RLS/grants. A security-definer BEFORE DELETE
--     trigger now removes the user's business rows as the migration owner.
--   * Stock/invoice arithmetic is now enforced by the database, not only the UI.
--   * Invoice save is transactional through pulse_save_invoice().
--   * Payments are guarded against overpayment, draft/void invoices and duplicates.
--   * Credit notes, audit history, configurable invoice series, units,
--     shipping address, place of supply and rounding are added.

-- =============================================================================
-- A. Settings for invoicing and GST
-- =============================================================================

-- New accounts default to the standard Indian GST slab. Existing profiles keep
-- whatever rate they already chose.
alter table public.profiles alter column gst_rate set default 18.00;

alter table public.profiles
  add column if not exists invoice_prefix text not null default 'INV-';
alter table public.profiles
  drop constraint if exists profiles_invoice_prefix_check;
alter table public.profiles
  add constraint profiles_invoice_prefix_check
  check (invoice_prefix ~ '^[A-Za-z0-9/_-]{1,12}$');

alter table public.profiles
  add column if not exists invoice_start_number int not null default 1;
alter table public.profiles
  drop constraint if exists profiles_invoice_start_number_check;
alter table public.profiles
  add constraint profiles_invoice_start_number_check
  check (invoice_start_number >= 1 and invoice_start_number <= 999999999);

alter table public.profiles
  add column if not exists round_invoice_totals boolean not null default true;
alter table public.profiles add column if not exists bank_details text;
alter table public.profiles add column if not exists upi_id text;
alter table public.profiles add column if not exists invoice_terms text;

-- =============================================================================
-- B. Customer billing details
-- =============================================================================

alter table public.customers add column if not exists shipping_address text;
alter table public.customers
  add column if not exists registration_type text not null default 'unregistered';
alter table public.customers
  drop constraint if exists customers_registration_type_check;
alter table public.customers
  add constraint customers_registration_type_check
  check (registration_type in ('unregistered', 'regular', 'composition', 'sez', 'overseas'));

-- =============================================================================
-- C. Invoices: place of supply, rounding, credit notes
-- =============================================================================

alter table public.invoices add column if not exists place_of_supply char(2);
alter table public.invoices
  drop constraint if exists invoices_place_of_supply_check;
alter table public.invoices
  add constraint invoices_place_of_supply_check
  check (place_of_supply is null or place_of_supply ~ '^[0-9]{2}$');

alter table public.invoices add column if not exists round_off numeric(14,2) not null default 0;
alter table public.invoices
  drop constraint if exists invoices_round_off_check;
alter table public.invoices
  add constraint invoices_round_off_check check (round_off >= -1 and round_off <= 1);

alter table public.invoices add column if not exists credited_amount numeric(14,2) not null default 0;
alter table public.invoices
  drop constraint if exists invoices_credited_amount_check;
alter table public.invoices
  add constraint invoices_credited_amount_check check (credited_amount >= 0);

-- total_amount and balance_due are derived. Recreate them to include round_off and
-- credit notes. The customer/payment data is not touched.
alter table public.invoices drop constraint if exists invoices_paid_within_total;
alter table public.invoices drop constraint if exists invoices_gst_split_check;
alter table public.invoices drop constraint if exists invoices_supply_split_check;
alter table public.invoices drop column if exists total_amount;
alter table public.invoices drop column if exists balance_due;

alter table public.invoices
  add column total_amount numeric(14,2)
  generated always as (subtotal + gst_amount + round_off) stored;
alter table public.invoices
  add column balance_due numeric(14,2)
  generated always as (subtotal + gst_amount + round_off - amount_paid - credited_amount) stored;

alter table public.invoices
  add constraint invoices_gst_split_check
  check (gst_amount = cgst_amount + sgst_amount + igst_amount) not valid;
alter table public.invoices
  add constraint invoices_supply_split_check
  check (supply_type = 'intra' or (cgst_amount = 0 and sgst_amount = 0)) not valid;
alter table public.invoices
  drop constraint if exists invoices_paid_and_credit_within_total_check;
alter table public.invoices
  add constraint invoices_paid_and_credit_within_total_check
  check (amount_paid + credited_amount <= subtotal + gst_amount + round_off) not valid;

create index if not exists invoices_user_issue_date_idx
  on public.invoices (user_id, issue_date desc);

-- Case-insensitive duplicate protection in addition to the existing constraint.
create unique index if not exists invoices_user_number_ci_unique
  on public.invoices (user_id, upper(invoice_number));

alter table public.invoices
  add column if not exists invoice_series text not null default 'INV-';

-- =============================================================================
-- D. Invoice lines: unit of measure
-- =============================================================================

alter table public.invoice_items add column if not exists unit text not null default 'NOS';
alter table public.invoice_items
  drop constraint if exists invoice_items_unit_check;
alter table public.invoice_items
  add constraint invoice_items_unit_check
  check (unit ~ '^[A-Za-z][A-Za-z0-9/.-]{0,11}$');

-- =============================================================================
-- E. Payments: idempotency
-- =============================================================================

alter table public.payments add column if not exists idempotency_key text;
alter table public.payments
  drop constraint if exists payments_idempotency_key_check;
alter table public.payments
  add constraint payments_idempotency_key_check
  check (idempotency_key is null or length(idempotency_key) between 8 and 80);

create unique index if not exists payments_user_idempotency_idx
  on public.payments (user_id, idempotency_key)
  where idempotency_key is not null;

-- =============================================================================
-- F. Credit notes
-- =============================================================================

create table if not exists public.credit_notes (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  invoice_id     uuid not null,
  credit_number  text not null check (length(trim(credit_number)) > 0),
  status         text not null default 'issued' check (status in ('issued', 'void')),
  issue_date     date not null default current_date,
  reason         text not null check (length(trim(reason)) > 0),
  taxable_value  numeric(14,2) not null check (taxable_value > 0),
  gst_rate       numeric(5,2) not null check (gst_rate >= 0 and gst_rate <= 100),
  cgst_amount    numeric(14,2) not null default 0 check (cgst_amount >= 0),
  sgst_amount    numeric(14,2) not null default 0 check (sgst_amount >= 0),
  igst_amount    numeric(14,2) not null default 0 check (igst_amount >= 0),
  gst_amount     numeric(14,2) not null default 0 check (gst_amount >= 0),
  total_amount   numeric(14,2) generated always as (taxable_value + gst_amount) stored,
  notes          text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint credit_notes_invoice_fk
    foreign key (invoice_id, user_id) references public.invoices (id, user_id) on delete cascade,
  constraint credit_notes_user_number_unique unique (user_id, credit_number)
);

create index if not exists credit_notes_invoice_id_idx on public.credit_notes (invoice_id);
create index if not exists credit_notes_user_issue_date_idx on public.credit_notes (user_id, issue_date desc);

drop trigger if exists credit_notes_set_updated_at on public.credit_notes;
create trigger credit_notes_set_updated_at
  before update on public.credit_notes
  for each row execute function public.pulse_set_updated_at();

-- Compute GST split from the linked invoice's supply type and refuse to exceed
-- the invoice balance available to credit.
create or replace function public.pulse_calc_credit_note()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_invoice public.invoices%rowtype;
  v_tax_paise bigint;
  v_gst numeric(14,2);
  v_other_credits numeric(14,2);
  v_available numeric(14,2);
begin
  select * into v_invoice
    from public.invoices
   where id = new.invoice_id and user_id = new.user_id
   for update;

  if not found then
    raise exception 'The invoice for this credit note was not found.';
  end if;
  if new.status = 'issued' and v_invoice.status <> 'sent' then
    raise exception 'Credit notes can only be issued against a sent invoice.';
  end if;

  v_gst := round(new.taxable_value * new.gst_rate / 100, 2);
  if v_invoice.supply_type = 'intra' then
    v_tax_paise := round(v_gst * 100);
    new.cgst_amount := floor(v_tax_paise / 2.0) / 100;
    new.sgst_amount := v_gst - new.cgst_amount;
    new.igst_amount := 0;
  else
    new.cgst_amount := 0;
    new.sgst_amount := 0;
    new.igst_amount := v_gst;
  end if;
  new.gst_amount := v_gst;

  if new.status = 'issued' then
    select coalesce(sum(total_amount), 0) into v_other_credits
      from public.credit_notes
     where invoice_id = new.invoice_id
       and status = 'issued'
       and id <> new.id;

    v_available := v_invoice.total_amount - v_invoice.amount_paid - v_other_credits;
    if new.taxable_value + v_gst > v_available + 0.005 then
      raise exception 'Credit note exceeds the available balance of % on this invoice.', round(v_available, 2);
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists credit_notes_calc on public.credit_notes;
create trigger credit_notes_calc
  before insert or update on public.credit_notes
  for each row execute function public.pulse_calc_credit_note();

create or replace function public.pulse_sync_invoice_credited()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  affected uuid[] := '{}';
begin
  if tg_op in ('UPDATE', 'DELETE') then
    affected := array_append(affected, old.invoice_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    affected := array_append(affected, new.invoice_id);
  end if;

  update public.invoices i
     set credited_amount = coalesce(
       (select sum(c.total_amount) from public.credit_notes c
         where c.invoice_id = i.id and c.status = 'issued'), 0)
   where i.id = any (affected);

  return null;
end;
$$;

drop trigger if exists credit_notes_sync_invoice on public.credit_notes;
create trigger credit_notes_sync_invoice
  after insert or update or delete on public.credit_notes
  for each row execute function public.pulse_sync_invoice_credited();

-- =============================================================================
-- G. Invoice line arithmetic enforced in the database
-- =============================================================================

create or replace function public.pulse_calc_invoice_item()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_supply_type text;
  v_gross numeric(14,2);
  v_discount numeric(14,2);
  v_taxable numeric(14,2);
  v_tax numeric(14,2);
  v_tax_paise bigint;
begin
  select supply_type into v_supply_type
    from public.invoices
   where id = new.invoice_id;

  if not found then
    raise exception 'The invoice for this line was not found.';
  end if;

  v_gross := round(new.quantity * new.unit_price, 2);
  v_discount := round(v_gross * coalesce(new.discount_percent, 0) / 100, 2);
  v_taxable := v_gross - v_discount;
  v_tax := case
    when new.gst_applicable then round(v_taxable * new.gst_rate / 100, 2)
    else 0
  end;

  new.discount_amount := v_discount;
  new.taxable_value := v_taxable;

  if v_supply_type = 'intra' then
    v_tax_paise := round(v_tax * 100);
    new.cgst_amount := floor(v_tax_paise / 2.0) / 100;
    new.sgst_amount := v_tax - new.cgst_amount;
    new.igst_amount := 0;
  else
    new.cgst_amount := 0;
    new.sgst_amount := 0;
    new.igst_amount := v_tax;
  end if;

  new.line_total := v_taxable + v_tax;
  return new;
end;
$$;

drop trigger if exists invoice_items_calc on public.invoice_items;
create trigger invoice_items_calc
  before insert or update on public.invoice_items
  for each row execute function public.pulse_calc_invoice_item();

create or replace function public.pulse_recalc_invoice_totals(p_invoice_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_round_totals boolean;
  v_subtotal numeric(14,2);
  v_discount numeric(14,2);
  v_cgst numeric(14,2);
  v_sgst numeric(14,2);
  v_igst numeric(14,2);
  v_gst numeric(14,2);
  v_round_off numeric(14,2) := 0;
  v_exact numeric(14,2);
begin
  select user_id into v_user_id from public.invoices where id = p_invoice_id;
  if not found then
    return;
  end if;

  select coalesce(sum(taxable_value), 0), coalesce(sum(discount_amount), 0),
         coalesce(sum(cgst_amount), 0), coalesce(sum(sgst_amount), 0),
         coalesce(sum(igst_amount), 0)
    into v_subtotal, v_discount, v_cgst, v_sgst, v_igst
    from public.invoice_items
   where invoice_id = p_invoice_id;

  v_gst := v_cgst + v_sgst + v_igst;
  select coalesce(round_invoice_totals, true) into v_round_totals
    from public.profiles where id = v_user_id;

  if coalesce(v_round_totals, true) then
    v_exact := v_subtotal + v_gst;
    v_round_off := round(v_exact, 0) - v_exact;
  end if;

  update public.invoices
     set subtotal = v_subtotal,
         discount_total = v_discount,
         cgst_amount = v_cgst,
         sgst_amount = v_sgst,
         igst_amount = v_igst,
         gst_amount = v_gst,
         round_off = v_round_off
   where id = p_invoice_id;
end;
$$;

create or replace function public.pulse_after_invoice_item_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform public.pulse_recalc_invoice_totals(new.invoice_id);
  return null;
end;
$$;

-- Recalculation is intentionally not attached to DELETE. pulse_save_invoice deletes
-- and re-inserts lines inside one transaction, and a zero-total invoice would trip
-- the paid/credit guard for a paid invoice before the replacement lines arrive.
drop trigger if exists invoice_items_recalc_totals on public.invoice_items;
create trigger invoice_items_recalc_totals
  after insert or update on public.invoice_items
  for each row execute function public.pulse_after_invoice_item_change();

-- If an invoice's supply type changes, realign the existing line taxes.
create or replace function public.pulse_after_invoice_supply_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.invoice_items
     set discount_percent = discount_percent
   where invoice_id = new.id;
  perform public.pulse_recalc_invoice_totals(new.id);
  return null;
end;
$$;

drop trigger if exists invoices_supply_type_changed on public.invoices;
create trigger invoices_supply_type_changed
  after update of supply_type on public.invoices
  for each row
  when (old.supply_type is distinct from new.supply_type)
  execute function public.pulse_after_invoice_supply_change();

-- =============================================================================
-- H. Payments: validate state, balance and serialise concurrent inserts
-- =============================================================================

create or replace function public.pulse_validate_payment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_invoice public.invoices%rowtype;
  v_other numeric(14,2);
begin
  if new.invoice_id is null then
    return new;
  end if;

  select * into v_invoice
    from public.invoices
   where id = new.invoice_id and user_id = new.user_id
   for update;

  if not found then
    raise exception 'The invoice for this payment was not found.';
  end if;
  if v_invoice.status <> 'sent' then
    raise exception 'Payments can only be recorded against a sent invoice.';
  end if;

  select coalesce(sum(amount), 0) into v_other
    from public.payments
   where invoice_id = new.invoice_id
     and id <> new.id;

  if v_other + new.amount + v_invoice.credited_amount > v_invoice.total_amount + 0.005 then
    raise exception 'Payment exceeds the invoice balance.';
  end if;

  return new;
end;
$$;

drop trigger if exists payments_validate on public.payments;
create trigger payments_validate
  before insert or update on public.payments
  for each row execute function public.pulse_validate_payment();

-- =============================================================================
-- I. Transactional invoice save
-- =============================================================================

create or replace function public.pulse_save_invoice(
  p_invoice_id uuid,
  p_header jsonb,
  p_items jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_customer_id uuid;
  v_status text;
  v_existing_status text;
begin
  if v_uid is null then
    raise exception 'You are not signed in.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'An invoice needs at least one line item.';
  end if;

  v_customer_id := (p_header->>'customer_id')::uuid;
  if not exists (select 1 from public.customers where id = v_customer_id and user_id = v_uid) then
    raise exception 'Choose a customer that belongs to your account.';
  end if;

  v_status := coalesce(p_header->>'status', 'draft');
  if v_status not in ('draft', 'sent') then
    raise exception 'A saved invoice must be draft or sent.';
  end if;

  if p_invoice_id is null then
    insert into public.invoices (
      user_id, customer_id, invoice_number, status, supply_type, place_of_supply,
      invoice_series, issue_date, due_date, notes
    ) values (
      v_uid,
      v_customer_id,
      p_header->>'invoice_number',
      v_status,
      coalesce(p_header->>'supply_type', 'inter'),
      nullif(p_header->>'place_of_supply', ''),
      coalesce(p_header->>'invoice_series', 'INV-'),
      (p_header->>'issue_date')::date,
      (p_header->>'due_date')::date,
      nullif(p_header->>'notes', '')
    ) returning id into v_id;

    if v_status = 'sent' then
      update public.invoices set sent_at = now() where id = v_id and user_id = v_uid;
    end if;
  else
    select status into v_existing_status
      from public.invoices
     where id = p_invoice_id and user_id = v_uid;

    if not found then
      raise exception 'Invoice not found.';
    end if;
    if v_existing_status = 'void' then
      raise exception 'Void invoices cannot be edited.';
    end if;
    if v_existing_status = 'sent' and v_status = 'draft' then
      raise exception 'A sent invoice cannot be moved back to draft.';
    end if;

    v_id := p_invoice_id;
    update public.invoices
       set customer_id = v_customer_id,
           invoice_number = p_header->>'invoice_number',
           status = v_status,
           supply_type = coalesce(p_header->>'supply_type', 'inter'),
           place_of_supply = nullif(p_header->>'place_of_supply', ''),
           invoice_series = coalesce(p_header->>'invoice_series', 'INV-'),
           issue_date = (p_header->>'issue_date')::date,
           due_date = (p_header->>'due_date')::date,
           notes = nullif(p_header->>'notes', '')
     where id = p_invoice_id and user_id = v_uid;

    if not found then
      raise exception 'Invoice not found.';
    end if;
    if v_status = 'sent' then
      update public.invoices set sent_at = coalesce(sent_at, now()) where id = v_id and user_id = v_uid;
    end if;
    delete from public.invoice_items where invoice_id = v_id;
  end if;

  insert into public.invoice_items (
    user_id, invoice_id, position, description, hsn_sac, unit,
    quantity, unit_price, discount_percent, gst_applicable, gst_rate
  )
  select v_uid, v_id,
         coalesce((item->>'position')::int, 0),
         item->>'description',
         nullif(item->>'hsn_sac', ''),
         coalesce(nullif(item->>'unit', ''), 'NOS'),
         (item->>'quantity')::numeric,
         (item->>'unit_price')::numeric,
         coalesce((item->>'discount_percent')::numeric, 0),
         coalesce((item->>'gst_applicable')::boolean, true),
         (item->>'gst_rate')::numeric
    from jsonb_array_elements(p_items) as item;

  perform public.pulse_recalc_invoice_totals(v_id);
  return v_id;
end;
$$;

revoke all on function public.pulse_save_invoice(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.pulse_save_invoice(uuid, jsonb, jsonb) to authenticated;

-- =============================================================================
-- J. Audit history
-- =============================================================================

create table if not exists public.invoice_audit_log (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  invoice_id  uuid not null,
  action      text not null check (action in ('created', 'updated', 'status_changed', 'voided', 'deleted')),
  changed_at  timestamptz not null default now(),
  changed_by  uuid,
  snapshot    jsonb not null default '{}'::jsonb
);

create index if not exists invoice_audit_log_invoice_idx
  on public.invoice_audit_log (invoice_id, changed_at desc);

create or replace function public.pulse_audit_invoice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action text;
begin
  if tg_op = 'INSERT' then
    v_action := 'created';
  elsif tg_op = 'DELETE' then
    v_action := 'deleted';
  elsif old.status is distinct from new.status and new.status = 'void' then
    v_action := 'voided';
  elsif old.status is distinct from new.status then
    v_action := 'status_changed';
  elsif old.customer_id is distinct from new.customer_id
     or old.invoice_number is distinct from new.invoice_number
     or old.invoice_series is distinct from new.invoice_series
     or old.issue_date is distinct from new.issue_date
     or old.due_date is distinct from new.due_date
     or old.supply_type is distinct from new.supply_type
     or old.place_of_supply is distinct from new.place_of_supply
     or old.notes is distinct from new.notes then
    v_action := 'updated';
  else
    -- Totals, amount_paid, credited_amount and timestamps are derived. Recalculating
    -- them must not fill the history with meaningless rows.
    return null;
  end if;

  insert into public.invoice_audit_log (user_id, invoice_id, action, changed_by, snapshot)
  values (
    case when tg_op = 'DELETE' then old.user_id else new.user_id end,
    case when tg_op = 'DELETE' then old.id else new.id end,
    v_action,
    auth.uid(),
    case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end
  );
  return null;
end;
$$;

-- Line edits are part of the invoice history. One compact row is written per line
-- change; the snapshot stores the affected line only.
create or replace function public.pulse_audit_invoice_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.invoice_audit_log (user_id, invoice_id, action, changed_by, snapshot)
  values (
    case when tg_op = 'DELETE' then old.user_id else new.user_id end,
    case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end,
    'updated',
    auth.uid(),
    jsonb_build_object(
      'item',
      case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end
    )
  );
  return null;
end;
$$;

drop trigger if exists invoice_items_audit on public.invoice_items;
create trigger invoice_items_audit
  after insert or update or delete on public.invoice_items
  for each row execute function public.pulse_audit_invoice_item();

drop trigger if exists invoices_audit on public.invoices;
create trigger invoices_audit
  after insert or update or delete on public.invoices
  for each row execute function public.pulse_audit_invoice();

-- =============================================================================
-- K. Account deletion and profile self-healing
-- =============================================================================

create or replace function public.pulse_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, contact_name)
  values (
    new.id,
    new.email,
    nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), '')
  )
  on conflict (id) do update
    set email = coalesce(public.profiles.email, excluded.email);
  return new;
end;
$$;

revoke execute on function public.pulse_handle_new_user() from public, anon, authenticated;

-- Lets the client repair an account whose profile row is missing (for example a
-- user created while the original trigger was absent). It can only create the
-- caller's own row.
create or replace function public.pulse_ensure_profile()
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
begin
  if v_uid is null then
    raise exception 'You are not signed in.';
  end if;

  insert into public.profiles (id, email)
  select u.id, u.email from auth.users u where u.id = v_uid
  on conflict (id) do nothing;

  select * into v_profile from public.profiles where id = v_uid;
  return v_profile;
end;
$$;

revoke all on function public.pulse_ensure_profile() from public, anon;
grant execute on function public.pulse_ensure_profile() to authenticated;

-- Deletes business rows before the auth.users cascade runs. This is the fix for
-- "42501 permission denied for table invoices" during user deletion. The trigger
-- function runs as its owner and keeps all RLS policies and grants unchanged.
create or replace function public.pulse_delete_user_data()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.payments where user_id = old.id;
  delete from public.credit_notes where user_id = old.id;
  delete from public.invoice_items where user_id = old.id;
  delete from public.invoices where user_id = old.id;
  -- Removing invoices writes audit rows, so clear the log after them.
  delete from public.invoice_audit_log where user_id = old.id;
  delete from public.expenses where user_id = old.id;
  delete from public.customers where user_id = old.id;
  delete from public.profiles where id = old.id;
  return old;
end;
$$;

revoke all on function public.pulse_delete_user_data() from public, anon, authenticated;

drop trigger if exists pulse_on_auth_user_deleted on auth.users;
create trigger pulse_on_auth_user_deleted
  before delete on auth.users
  for each row execute function public.pulse_delete_user_data();

-- =============================================================================
-- L. RLS and grants for new tables
-- =============================================================================

-- RLS stays enabled with the same tenant policies. FORCE RLS is removed only so
-- that owner/service maintenance (account deletion, backups) is not blocked.
-- Browser clients connect as `authenticated`, which is never the table owner and
-- is still fully constrained by the policies below.
alter table public.profiles no force row level security;
alter table public.customers no force row level security;
alter table public.invoices no force row level security;
alter table public.invoice_items no force row level security;
alter table public.payments no force row level security;
alter table public.expenses no force row level security;

alter table public.credit_notes enable row level security;
alter table public.invoice_audit_log enable row level security;

revoke all on public.credit_notes from anon;
revoke all on public.invoice_audit_log from anon;

grant select, insert, update, delete on public.credit_notes to authenticated;
grant select on public.invoice_audit_log to authenticated;

drop policy if exists credit_notes_select on public.credit_notes;
create policy credit_notes_select on public.credit_notes
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists credit_notes_insert on public.credit_notes;
create policy credit_notes_insert on public.credit_notes
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists credit_notes_update on public.credit_notes;
create policy credit_notes_update on public.credit_notes
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists credit_notes_delete on public.credit_notes;
create policy credit_notes_delete on public.credit_notes
  for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists invoice_audit_select on public.invoice_audit_log;
create policy invoice_audit_select on public.invoice_audit_log
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Audit rows are written only by the security-definer trigger.
revoke insert, update, delete on public.invoice_audit_log from authenticated;

-- =============================================================================
-- M. Comments
-- =============================================================================

comment on function public.pulse_save_invoice(uuid, jsonb, jsonb)
  is 'Creates or replaces an invoice and its lines in one transaction. Totals are database-derived.';
comment on function public.pulse_delete_user_data()
  is 'Security-definer cleanup invoked before auth.users deletion; fixes 42501 cascade failures.';
comment on table public.credit_notes
  is 'GST credit notes issued against sent invoices. Issued notes reduce the invoice balance.';
comment on table public.invoice_audit_log
  is 'Append-only invoice history. Users can read only their own rows.';
