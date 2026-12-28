-- FF-003.2.4 Phase 2B: Multi-tenant catalogue and discount rules

create table if not exists public.catalog_categories (
  business_id text not null references public.businesses (id) on delete restrict,
  id text not null,
  name text not null,
  description text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  primary key (business_id, id),
  constraint catalog_categories_id_nonempty check (btrim(id) <> ''),
  constraint catalog_categories_name_nonempty check (btrim(name) <> ''),
  constraint catalog_categories_status_valid check (status in ('active', 'disabled', 'archived'))
);

create table if not exists public.catalog_items (
  business_id text not null references public.businesses (id) on delete restrict,
  id text not null,
  name text not null,
  type text not null,
  description text,
  category_id text,
  has_variants boolean not null default false,
  allow_fractional_quantity boolean not null default false,
  unit_price_kobo bigint,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  primary key (business_id, id),
  constraint catalog_items_category_fk
    foreign key (business_id, category_id)
    references public.catalog_categories (business_id, id)
    on delete restrict,
  constraint catalog_items_id_nonempty check (btrim(id) <> ''),
  constraint catalog_items_name_nonempty check (btrim(name) <> ''),
  constraint catalog_items_type_valid check (type in ('product', 'service')),
  constraint catalog_items_status_valid check (status in ('active', 'disabled', 'archived')),
  constraint catalog_items_pricing_policy check (
    (has_variants = true and unit_price_kobo is null)
    or (has_variants = false and unit_price_kobo between 0 and 9007199254740991)
  )
);

create table if not exists public.catalog_variants (
  business_id text not null,
  id text not null,
  catalog_item_id text not null,
  name text not null,
  unit_price_kobo bigint not null,
  sku text,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  primary key (business_id, id),
  constraint catalog_variants_item_fk
    foreign key (business_id, catalog_item_id)
    references public.catalog_items (business_id, id)
    on delete restrict,
  constraint catalog_variants_id_nonempty check (btrim(id) <> ''),
  constraint catalog_variants_name_nonempty check (btrim(name) <> ''),
  constraint catalog_variants_price_bounds check (unit_price_kobo between 0 and 9007199254740991),
  constraint catalog_variants_status_valid check (status in ('active', 'disabled', 'archived'))
);

create table if not exists public.discount_rules (
  business_id text not null references public.businesses (id) on delete restrict,
  id text not null,
  name text not null,
  enabled boolean not null default true,
  discount_type text not null,
  discount_value bigint not null,
  scope_type text not null,
  scope_target_id text,
  min_quantity_units bigint,
  max_quantity_units bigint,
  created_at timestamptz not null default now(),
  primary key (business_id, id),
  constraint discount_rules_id_nonempty check (btrim(id) <> ''),
  constraint discount_rules_name_nonempty check (btrim(name) <> ''),
  constraint discount_rules_type_valid check (discount_type in ('percentage', 'fixed')),
  constraint discount_rules_value_bounds check (
    (discount_type = 'percentage' and discount_value between 0 and 10000)
    or (discount_type = 'fixed' and discount_value between 0 and 9007199254740991)
  ),
  constraint discount_rules_scope_valid check (
    (scope_type = 'business' and scope_target_id is null)
    or (scope_type in ('variant', 'catalogItem', 'category') and scope_target_id is not null and btrim(scope_target_id) <> '')
  ),
  constraint discount_rules_quantity_range check (
    (min_quantity_units is null or min_quantity_units > 0)
    and (max_quantity_units is null or max_quantity_units > 0)
    and (min_quantity_units is null or max_quantity_units is null or min_quantity_units <= max_quantity_units)
  )
);

-- RLS
alter table public.catalog_categories enable row level security;
alter table public.catalog_categories force row level security;
alter table public.catalog_items enable row level security;
alter table public.catalog_items force row level security;
alter table public.catalog_variants enable row level security;
alter table public.catalog_variants force row level security;
alter table public.discount_rules enable row level security;
alter table public.discount_rules force row level security;

grant select, insert, update on public.catalog_categories to authenticated;
grant select, insert, update on public.catalog_items to authenticated;
grant select, insert, update on public.catalog_variants to authenticated;
grant select, insert, update on public.discount_rules to authenticated;

create policy "Members can manage catalog_categories"
  on public.catalog_categories for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

create policy "Members can manage catalog_items"
  on public.catalog_items for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

create policy "Members can manage catalog_variants"
  on public.catalog_variants for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));

create policy "Members can manage discount_rules"
  on public.discount_rules for all
  to authenticated
  using (public.app_is_active_member(business_id))
  with check (public.app_is_active_member(business_id));
