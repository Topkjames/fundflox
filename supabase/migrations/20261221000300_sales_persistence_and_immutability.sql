-- FF-003.2.4 Phase 2C: Multi-tenant sales persistence, immutability triggers, RLS, and atomic RPCs

create table if not exists public.sales_transactions (
  business_id text not null references public.businesses (id) on delete restrict,
  id text not null,
  sale_number text not null,
  status text not null,
  subtotal_kobo bigint not null,
  discount_total_kobo bigint not null,
  total_kobo bigint not null,
  created_by_user_id text not null,
  created_at timestamptz not null,
  completed_by_user_id text,
  completed_at timestamptz,
  cancelled_by_user_id text,
  cancelled_at timestamptz,
  cancellation_reason text,
  notes text,
  version bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (business_id, id),
  unique (business_id, sale_number),
  constraint sales_tx_created_by_member_fk
    foreign key (business_id, created_by_user_id)
    references public.business_memberships (business_id, user_id)
    on delete restrict,
  constraint sales_tx_completed_by_member_fk
    foreign key (business_id, completed_by_user_id)
    references public.business_memberships (business_id, user_id)
    on delete restrict,
  constraint sales_tx_cancelled_by_member_fk
    foreign key (business_id, cancelled_by_user_id)
    references public.business_memberships (business_id, user_id)
    on delete restrict,
  constraint sales_tx_id_nonempty check (btrim(id) <> ''),
  constraint sales_tx_status_valid check (status in ('draft', 'completed', 'cancelled')),
  constraint sales_tx_money_bounds check (
    subtotal_kobo between 0 and 9007199254740991
    and discount_total_kobo between 0 and 9007199254740991
    and total_kobo between 0 and 9007199254740991
    and total_kobo = subtotal_kobo - discount_total_kobo
  ),
  constraint sales_tx_version_positive check (version >= 1),
  constraint sales_tx_lifecycle_metadata check (
    (status = 'draft' and completed_by_user_id is null and completed_at is null and cancelled_by_user_id is null and cancelled_at is null and cancellation_reason is null)
    or (status = 'completed' and completed_by_user_id is not null and completed_at is not null and completed_at >= created_at and cancelled_by_user_id is null and cancelled_at is null and cancellation_reason is null)
    or (status = 'cancelled' and completed_by_user_id is not null and completed_at is not null and completed_at >= created_at and cancelled_by_user_id is not null and cancelled_at is not null and cancelled_at >= completed_at and cancellation_reason is not null and btrim(cancellation_reason) <> '')
  )
);

create index if not exists idx_sales_transactions_list
  on public.sales_transactions (business_id, created_at desc, id desc);

create table if not exists public.sale_lines (
  business_id text not null,
  sale_transaction_id text not null,
  id text not null,
  line_order integer not null,
  catalog_item_id text not null,
  catalog_item_name text not null,
  item_type text not null,
  variant_id text,
  variant_name text,
  category_id text,
  category_name text,
  unit_price_kobo bigint not null,
  quantity_units bigint not null,
  allow_fractional_quantity boolean not null,
  subtotal_kobo bigint not null,
  discount_kobo bigint not null,
  line_total_kobo bigint not null,
  primary key (business_id, sale_transaction_id, id),
  unique (business_id, sale_transaction_id, line_order),
  constraint sale_lines_tx_fk
    foreign key (business_id, sale_transaction_id)
    references public.sales_transactions (business_id, id)
    on delete cascade,
  constraint sale_lines_bounds check (
    line_order >= 0
    and unit_price_kobo between 0 and 9007199254740991
    and quantity_units > 0
    and subtotal_kobo between 0 and 9007199254740991
    and discount_kobo between 0 and 9007199254740991
    and line_total_kobo between 0 and 9007199254740991
    and discount_kobo <= subtotal_kobo
    and line_total_kobo = subtotal_kobo - discount_kobo
  ),
  constraint sale_lines_item_type_valid check (item_type in ('product', 'service'))
);

create table if not exists public.sale_line_discounts (
  business_id text not null,
  sale_transaction_id text not null,
  sale_line_id text not null,
  discount_source text not null,
  rule_id text,
  rule_name text,
  rule_scope text,
  is_quantity_override boolean,
  discount_type text not null,
  configured_or_entered_value bigint not null,
  discount_kobo bigint not null,
  reason text,
  applied_by_user_id text not null,
  applied_at timestamptz not null,
  primary key (business_id, sale_transaction_id, sale_line_id),
  constraint sale_line_discounts_line_fk
    foreign key (business_id, sale_transaction_id, sale_line_id)
    references public.sale_lines (business_id, sale_transaction_id, id)
    on delete cascade,
  constraint sale_line_discounts_actor_fk
    foreign key (business_id, applied_by_user_id)
    references public.business_memberships (business_id, user_id)
    on delete restrict,
  constraint sale_line_discounts_bounds check (
    discount_kobo between 1 and 9007199254740991
    and configured_or_entered_value >= 0
    and discount_type in ('percentage', 'fixed')
  ),
  constraint sale_line_discounts_branch check (
    (
      discount_source = 'rule'
      and rule_id is not null and btrim(rule_id) <> ''
      and rule_name is not null and btrim(rule_name) <> ''
      and rule_scope in ('variant', 'catalogItem', 'category', 'business')
      and is_quantity_override is not null
      and reason is null
    )
    or (
      discount_source = 'manual'
      and rule_id is null
      and rule_name is null
      and rule_scope is null
      and is_quantity_override is null
      and reason is not null and btrim(reason) <> ''
    )
  )
);

create table if not exists public.sale_number_counters (
  business_id text primary key references public.businesses (id) on delete restrict,
  next_number bigint not null default 1 check (next_number >= 1)
);

create table if not exists public.idempotency_records (
  business_id text not null references public.businesses (id) on delete restrict,
  operation text not null,
  idempotency_key text not null,
  payload_hash text not null,
  sale_transaction_id text not null,
  created_at timestamptz not null default now(),
  primary key (business_id, operation, idempotency_key),
  constraint idempotency_op_valid check (operation in ('createDraft', 'complete', 'cancel')),
  constraint idempotency_tx_fk
    foreign key (business_id, sale_transaction_id)
    references public.sales_transactions (business_id, id)
    deferrable initially deferred
);

-- Immutability triggers (FF-003.2.3 §3.7)
create or replace function public.enforce_sales_header_immutability()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.status in ('completed', 'cancelled') then
      raise exception 'Finalised sales cannot be deleted';
    end if;
    return old;
  end if;

  if new.business_id is distinct from old.business_id
     or new.id is distinct from old.id
     or new.sale_number is distinct from old.sale_number
     or new.created_by_user_id is distinct from old.created_by_user_id
     or new.created_at is distinct from old.created_at then
    raise exception 'Immutable sale header identity fields cannot change';
  end if;

  if new.version is distinct from old.version + 1 then
    raise exception 'Sale version must increment strictly by 1';
  end if;

  if old.status = 'draft' then
    if new.status not in ('draft', 'completed') then
      raise exception 'Draft sale can only remain draft or transition to completed';
    end if;
    return new;
  end if;

  if old.status = 'completed' then
    if new.status <> 'cancelled' then
      raise exception 'Completed sale can only transition to cancelled';
    end if;
    if new.subtotal_kobo is distinct from old.subtotal_kobo
       or new.discount_total_kobo is distinct from old.discount_total_kobo
       or new.total_kobo is distinct from old.total_kobo
       or new.completed_by_user_id is distinct from old.completed_by_user_id
       or new.completed_at is distinct from old.completed_at
       or new.notes is distinct from old.notes then
      raise exception 'Completed sale financial and completion fields are immutable';
    end if;
    return new;
  end if;

  raise exception 'Cancelled sales are terminal and cannot be modified';
end;
$$;

drop trigger if exists trg_sales_header_immutability on public.sales_transactions;
create trigger trg_sales_header_immutability
before update or delete on public.sales_transactions
for each row execute function public.enforce_sales_header_immutability();

create or replace function public.enforce_sale_line_immutability()
returns trigger
language plpgsql
as $$
declare
  v_old_status text;
  v_new_status text;
begin
  if tg_op = 'INSERT' then
    select status into v_new_status
    from public.sales_transactions
    where business_id = new.business_id and id = new.sale_transaction_id
    for share;

    if v_new_status is null or v_new_status <> 'draft' then
      raise exception 'Lines can only be inserted into an existing draft sale';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    select status into v_old_status
    from public.sales_transactions
    where business_id = old.business_id and id = old.sale_transaction_id
    for share;

    if v_old_status is not null and v_old_status <> 'draft' then
      raise exception 'Lines cannot be deleted from a finalised sale';
    end if;
    return old;
  end if;

  if new.business_id is distinct from old.business_id then
    raise exception 'Sale line business_id cannot change';
  end if;

  select status into v_old_status
  from public.sales_transactions
  where business_id = old.business_id and id = old.sale_transaction_id
  for share;

  if v_old_status is distinct from 'draft' then
    raise exception 'Lines cannot be modified on a finalised sale';
  end if;

  if new.sale_transaction_id is distinct from old.sale_transaction_id then
    select status into v_new_status
    from public.sales_transactions
    where business_id = new.business_id and id = new.sale_transaction_id
    for share;

    if v_new_status is distinct from 'draft' then
      raise exception 'Lines cannot be moved to a non-draft sale';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sale_line_immutability on public.sale_lines;
create trigger trg_sale_line_immutability
before insert or update or delete on public.sale_lines
for each row execute function public.enforce_sale_line_immutability();

create or replace function public.enforce_sale_line_discount_immutability()
returns trigger
language plpgsql
as $$
declare
  v_status text;
begin
  if tg_op = 'INSERT' then
    select status into v_status
    from public.sales_transactions
    where business_id = new.business_id and id = new.sale_transaction_id
    for share;

    if v_status is distinct from 'draft' then
      raise exception 'Discounts can only be inserted into a draft sale';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    select status into v_status
    from public.sales_transactions
    where business_id = old.business_id and id = old.sale_transaction_id
    for share;

    if v_status is not null and v_status <> 'draft' then
      raise exception 'Discounts cannot be deleted from a finalised sale';
    end if;
    return old;
  end if;

  raise exception 'Sale line discounts are replaced wholesale on draft updates';
end;
$$;

drop trigger if exists trg_sale_line_discount_immutability on public.sale_line_discounts;
create trigger trg_sale_line_discount_immutability
before insert or update or delete on public.sale_line_discounts
for each row execute function public.enforce_sale_line_discount_immutability();

create or replace function public.verify_sale_header_totals()
returns trigger
language plpgsql
as $$
declare
  v_business_id text;
  v_tx_id text;
  v_sub bigint;
  v_disc bigint;
  v_tot bigint;
  v_h_sub bigint;
  v_h_disc bigint;
  v_h_tot bigint;
begin
  if tg_table_name = 'sales_transactions' then
    v_business_id := coalesce(new.business_id, old.business_id);
    v_tx_id := coalesce(new.id, old.id);
  else
    v_business_id := coalesce(new.business_id, old.business_id);
    v_tx_id := coalesce(new.sale_transaction_id, old.sale_transaction_id);
  end if;

  select subtotal_kobo, discount_total_kobo, total_kobo
  into v_h_sub, v_h_disc, v_h_tot
  from public.sales_transactions
  where business_id = v_business_id and id = v_tx_id;

  if not found then
    return null;
  end if;

  select
    coalesce(sum(subtotal_kobo), 0),
    coalesce(sum(discount_kobo), 0),
    coalesce(sum(line_total_kobo), 0)
  into v_sub, v_disc, v_tot
  from public.sale_lines
  where business_id = v_business_id and sale_transaction_id = v_tx_id;

  if v_h_sub <> v_sub or v_h_disc <> v_disc or v_h_tot <> v_tot then
    raise exception 'Sale header totals do not match line sums';
  end if;

  return null;
end;
$$;

drop trigger if exists trg_verify_sale_totals_header on public.sales_transactions;
create constraint trigger trg_verify_sale_totals_header
after insert or update on public.sales_transactions
deferrable initially deferred
for each row execute function public.verify_sale_header_totals();

drop trigger if exists trg_verify_sale_totals_lines on public.sale_lines;
create constraint trigger trg_verify_sale_totals_lines
after insert or update or delete on public.sale_lines
deferrable initially deferred
for each row execute function public.verify_sale_header_totals();

-- Row-Level Security
alter table public.sales_transactions enable row level security;
alter table public.sales_transactions force row level security;
alter table public.sale_lines enable row level security;
alter table public.sale_lines force row level security;
alter table public.sale_line_discounts enable row level security;
alter table public.sale_line_discounts force row level security;
alter table public.sale_number_counters enable row level security;
alter table public.sale_number_counters force row level security;
alter table public.idempotency_records enable row level security;
alter table public.idempotency_records force row level security;

grant select, insert, update on public.sales_transactions to authenticated;
grant select, insert, update, delete on public.sale_lines to authenticated;
grant select, insert, delete on public.sale_line_discounts to authenticated;
grant select, insert, update on public.sale_number_counters to authenticated;
grant select, insert on public.idempotency_records to authenticated;

create policy "Members can read and write business sales_transactions"
  on public.sales_transactions for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

create policy "Members can read and write business sale_lines"
  on public.sale_lines for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

create policy "Members can read and write business sale_line_discounts"
  on public.sale_line_discounts for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

create policy "Members can read and write business sale_number_counters"
  on public.sale_number_counters for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

create policy "Members can read and write business idempotency_records"
  on public.idempotency_records for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

-- Atomic transactional RPCs for SalesRepository
create or replace function public.sales_insert_lines_from_json(
  p_business_id text,
  p_tx_id text,
  p_lines jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_line jsonb;
  v_idx integer := 0;
  v_snap jsonb;
  v_disc jsonb;
begin
  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb))
  loop
    v_snap := v_line->'itemSnapshot';
    insert into public.sale_lines (
      business_id,
      sale_transaction_id,
      id,
      line_order,
      catalog_item_id,
      catalog_item_name,
      item_type,
      variant_id,
      variant_name,
      category_id,
      category_name,
      unit_price_kobo,
      quantity_units,
      allow_fractional_quantity,
      subtotal_kobo,
      discount_kobo,
      line_total_kobo
    ) values (
      p_business_id,
      p_tx_id,
      v_line->>'id',
      v_idx,
      v_snap->>'catalogItemId',
      v_snap->>'catalogItemName',
      v_snap->>'itemType',
      v_snap->>'variantId',
      v_snap->>'variantName',
      v_snap->>'categoryId',
      v_snap->>'categoryName',
      (v_snap->>'unitPriceKobo')::bigint,
      (v_snap->>'quantityUnits')::bigint,
      (v_snap->>'allowFractionalQuantity')::boolean,
      (v_line->>'subtotalKobo')::bigint,
      (v_line->>'discountKobo')::bigint,
      (v_line->>'lineTotalKobo')::bigint
    );

    v_disc := v_line->'discountApplied';
    if v_disc is not null and jsonb_typeof(v_disc) = 'object' then
      insert into public.sale_line_discounts (
        business_id,
        sale_transaction_id,
        sale_line_id,
        discount_source,
        rule_id,
        rule_name,
        rule_scope,
        is_quantity_override,
        discount_type,
        configured_or_entered_value,
        discount_kobo,
        reason,
        applied_by_user_id,
        applied_at
      ) values (
        p_business_id,
        p_tx_id,
        v_line->>'id',
        v_disc->>'source',
        v_disc->>'ruleId',
        v_disc->>'ruleName',
        v_disc->>'scope',
        (v_disc->>'isQuantityOverride')::boolean,
        v_disc->>'discountType',
        coalesce((v_disc->>'configuredValue')::bigint, (v_disc->>'enteredValue')::bigint),
        (v_disc->>'discountKobo')::bigint,
        v_disc->>'reason',
        v_disc->>'appliedByUserId',
        (v_disc->>'appliedAt')::timestamptz
      );
    end if;

    v_idx := v_idx + 1;
  end loop;
end;
$$;

create or replace function public.sales_create_draft(
  p_business_id text,
  p_id text,
  p_created_by_user_id text,
  p_created_at timestamptz,
  p_subtotal_kobo bigint,
  p_discount_total_kobo bigint,
  p_total_kobo bigint,
  p_notes text,
  p_lines jsonb,
  p_idempotency_key text default null,
  p_payload_hash text default null
)
returns table (
  sale_number text,
  version bigint,
  updated_at timestamptz,
  idempotency_conflict boolean,
  replayed_tx_id text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_existing_hash text;
  v_existing_tx_id text;
  v_next_num bigint;
  v_sale_number text;
  v_now timestamptz := now();
begin
  if not public.app_is_active_member(p_business_id) then
    raise exception 'Unauthorized business access';
  end if;

  if p_idempotency_key is not null then
    insert into public.idempotency_records (
      business_id, operation, idempotency_key, payload_hash, sale_transaction_id
    ) values (
      p_business_id, 'createDraft', p_idempotency_key, coalesce(p_payload_hash, ''), p_id
    )
    on conflict do nothing;

    if not found then
      select r.payload_hash, r.sale_transaction_id
      into v_existing_hash, v_existing_tx_id
      from public.idempotency_records r
      where r.business_id = p_business_id
        and r.operation = 'createDraft'
        and r.idempotency_key = p_idempotency_key;

      if v_existing_hash is distinct from coalesce(p_payload_hash, '') then
        return query select null::text, null::bigint, null::timestamptz, true, v_existing_tx_id;
        return;
      end if;

      return query select null::text, null::bigint, null::timestamptz, false, v_existing_tx_id;
      return;
    end if;
  end if;

  insert into public.sale_number_counters (business_id, next_number)
  values (p_business_id, 2)
  on conflict (business_id) do update
    set next_number = public.sale_number_counters.next_number + 1
  returning next_number - 1 into v_next_num;

  v_sale_number := 'SO-' || lpad(v_next_num::text, 6, '0');

  insert into public.sales_transactions (
    business_id, id, sale_number, status,
    subtotal_kobo, discount_total_kobo, total_kobo,
    created_by_user_id, created_at, notes, version, updated_at
  ) values (
    p_business_id, p_id, v_sale_number, 'draft',
    p_subtotal_kobo, p_discount_total_kobo, p_total_kobo,
    p_created_by_user_id, p_created_at, p_notes, 1, v_now
  );

  perform public.sales_insert_lines_from_json(p_business_id, p_id, p_lines);

  return query select v_sale_number, 1::bigint, v_now, false, p_id;
end;
$$;

create or replace function public.sales_update_draft(
  p_business_id text,
  p_id text,
  p_expected_version bigint,
  p_subtotal_kobo bigint,
  p_discount_total_kobo bigint,
  p_total_kobo bigint,
  p_notes text,
  p_lines jsonb
)
returns table (
  version bigint,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := now();
  v_new_version bigint;
begin
  if not public.app_is_active_member(p_business_id) then
    raise exception 'Unauthorized business access';
  end if;

  update public.sales_transactions
  set
    subtotal_kobo = p_subtotal_kobo,
    discount_total_kobo = p_discount_total_kobo,
    total_kobo = p_total_kobo,
    notes = p_notes,
    version = sales_transactions.version + 1,
    updated_at = v_now
  where business_id = p_business_id
    and id = p_id
    and status = 'draft'
    and version = p_expected_version
  returning sales_transactions.version into v_new_version;

  if not found then
    raise exception 'STALE_OR_INVALID_STATE';
  end if;

  delete from public.sale_lines
  where business_id = p_business_id and sale_transaction_id = p_id;

  perform public.sales_insert_lines_from_json(p_business_id, p_id, p_lines);

  return query select v_new_version, v_now;
end;
$$;

create or replace function public.sales_complete(
  p_business_id text,
  p_id text,
  p_expected_version bigint,
  p_completed_by_user_id text,
  p_completed_at timestamptz,
  p_subtotal_kobo bigint,
  p_discount_total_kobo bigint,
  p_total_kobo bigint,
  p_notes text,
  p_lines jsonb,
  p_idempotency_key text default null,
  p_payload_hash text default null
)
returns table (
  version bigint,
  updated_at timestamptz,
  idempotency_conflict boolean,
  replayed_tx_id text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_existing_hash text;
  v_existing_tx_id text;
  v_now timestamptz := now();
  v_new_version bigint;
  v_current_status text;
begin
  if not public.app_is_active_member(p_business_id) then
    raise exception 'Unauthorized business access';
  end if;

  if p_idempotency_key is not null then
    insert into public.idempotency_records (
      business_id, operation, idempotency_key, payload_hash, sale_transaction_id
    ) values (
      p_business_id, 'complete', p_idempotency_key, coalesce(p_payload_hash, ''), p_id
    )
    on conflict do nothing;

    if not found then
      select r.payload_hash, r.sale_transaction_id
      into v_existing_hash, v_existing_tx_id
      from public.idempotency_records r
      where r.business_id = p_business_id
        and r.operation = 'complete'
        and r.idempotency_key = p_idempotency_key;

      if v_existing_hash is distinct from coalesce(p_payload_hash, '') then
        return query select null::bigint, null::timestamptz, true, v_existing_tx_id;
        return;
      end if;

      return query select null::bigint, null::timestamptz, false, v_existing_tx_id;
      return;
    end if;
  end if;

  select status into v_current_status
  from public.sales_transactions
  where business_id = p_business_id and id = p_id
  for update;

  if not found then
    raise exception 'NOT_FOUND';
  end if;

  if v_current_status <> 'draft' then
    raise exception 'INVALID_STATE';
  end if;

  delete from public.sale_lines
  where business_id = p_business_id and sale_transaction_id = p_id;

  perform public.sales_insert_lines_from_json(p_business_id, p_id, p_lines);

  update public.sales_transactions
  set
    status = 'completed',
    completed_by_user_id = p_completed_by_user_id,
    completed_at = p_completed_at,
    subtotal_kobo = p_subtotal_kobo,
    discount_total_kobo = p_discount_total_kobo,
    total_kobo = p_total_kobo,
    notes = p_notes,
    version = sales_transactions.version + 1,
    updated_at = v_now
  where business_id = p_business_id
    and id = p_id
    and status = 'draft'
    and version = p_expected_version
  returning sales_transactions.version into v_new_version;

  if not found then
    raise exception 'STALE_VERSION';
  end if;

  return query select v_new_version, v_now, false, p_id;
end;
$$;

create or replace function public.sales_cancel(
  p_business_id text,
  p_id text,
  p_expected_version bigint,
  p_cancelled_by_user_id text,
  p_cancelled_at timestamptz,
  p_cancellation_reason text,
  p_idempotency_key text default null,
  p_payload_hash text default null
)
returns table (
  version bigint,
  updated_at timestamptz,
  idempotency_conflict boolean,
  replayed_tx_id text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_existing_hash text;
  v_existing_tx_id text;
  v_now timestamptz := now();
  v_new_version bigint;
begin
  if not public.app_is_active_member(p_business_id) then
    raise exception 'Unauthorized business access';
  end if;

  if p_idempotency_key is not null then
    insert into public.idempotency_records (
      business_id, operation, idempotency_key, payload_hash, sale_transaction_id
    ) values (
      p_business_id, 'cancel', p_idempotency_key, coalesce(p_payload_hash, ''), p_id
    )
    on conflict do nothing;

    if not found then
      select r.payload_hash, r.sale_transaction_id
      into v_existing_hash, v_existing_tx_id
      from public.idempotency_records r
      where r.business_id = p_business_id
        and r.operation = 'cancel'
        and r.idempotency_key = p_idempotency_key;

      if v_existing_hash is distinct from coalesce(p_payload_hash, '') then
        return query select null::bigint, null::timestamptz, true, v_existing_tx_id;
        return;
      end if;

      return query select null::bigint, null::timestamptz, false, v_existing_tx_id;
      return;
    end if;
  end if;

  update public.sales_transactions
  set
    status = 'cancelled',
    cancelled_by_user_id = p_cancelled_by_user_id,
    cancelled_at = p_cancelled_at,
    cancellation_reason = p_cancellation_reason,
    version = sales_transactions.version + 1,
    updated_at = v_now
  where business_id = p_business_id
    and id = p_id
    and status = 'completed'
    and version = p_expected_version
  returning sales_transactions.version into v_new_version;

  if not found then
    raise exception 'STALE_OR_INVALID_STATE';
  end if;

  return query select v_new_version, v_now, false, p_id;
end;
$$;

revoke all on function public.sales_insert_lines_from_json(text, text, jsonb) from public;
revoke all on function public.sales_create_draft(text, text, text, timestamptz, bigint, bigint, bigint, text, jsonb, text, text) from public;
revoke all on function public.sales_update_draft(text, text, bigint, bigint, bigint, bigint, text, jsonb) from public;
revoke all on function public.sales_complete(text, text, bigint, text, timestamptz, bigint, bigint, bigint, text, jsonb, text, text) from public;
revoke all on function public.sales_cancel(text, text, bigint, text, timestamptz, text, text, text) from public;

grant execute on function public.sales_create_draft(text, text, text, timestamptz, bigint, bigint, bigint, text, jsonb, text, text) to authenticated;
grant execute on function public.sales_update_draft(text, text, bigint, bigint, bigint, bigint, text, jsonb) to authenticated;
grant execute on function public.sales_complete(text, text, bigint, text, timestamptz, bigint, bigint, bigint, text, jsonb, text, text) to authenticated;
grant execute on function public.sales_cancel(text, text, bigint, text, timestamptz, text, text, text) to authenticated;
