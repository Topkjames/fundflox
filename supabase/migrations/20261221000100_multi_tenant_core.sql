-- FF-003.2.4 Phase 2A: Multi-tenant identity, businesses, and memberships

create table if not exists public.app_users (
  id text primary key,
  auth_subject uuid unique not null references auth.users (id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  constraint app_users_id_nonempty check (btrim(id) <> '')
);

create table if not exists public.businesses (
  id text primary key,
  name text not null,
  currency_code text not null default 'NGN',
  operating_days_per_year integer not null default 300,
  created_at timestamptz not null default now(),
  constraint businesses_id_nonempty check (btrim(id) <> ''),
  constraint businesses_name_nonempty check (btrim(name) <> ''),
  constraint businesses_operating_days_range check (operating_days_per_year between 1 and 366)
);

create table if not exists public.business_memberships (
  business_id text not null references public.businesses (id) on delete restrict,
  user_id text not null references public.app_users (id) on delete restrict,
  role text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (business_id, user_id),
  constraint business_memberships_role_valid check (role in ('owner', 'manager', 'cashier'))
);

create index if not exists idx_business_memberships_user
  on public.business_memberships (user_id)
  where revoked_at is null;

-- Trusted helper functions (SECURITY DEFINER with fixed search_path)
create or replace function public.app_current_user_id()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select u.id
  from public.app_users u
  where u.auth_subject = auth.uid()
  limit 1;
$$;

create or replace function public.app_is_active_member(p_business_id text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.business_memberships m
    join public.app_users u on u.id = m.user_id
    where m.business_id = p_business_id
      and u.auth_subject = auth.uid()
      and m.revoked_at is null
  );
$$;

-- Idempotently provisions app_users + default business + owner membership on sign-in
create or replace function public.app_bootstrap_user_business(
  p_business_name text default 'My Business'
)
returns table (
  user_id text,
  business_id text,
  business_name text,
  role text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth_uid uuid := auth.uid();
  v_email text;
  v_user_id text;
  v_business_id text;
  v_business_name text;
  v_role text;
begin
  if v_auth_uid is null then
    raise exception 'Authentication required';
  end if;

  select au.email into v_email
  from auth.users au
  where au.id = v_auth_uid;

  select u.id into v_user_id
  from public.app_users u
  where u.auth_subject = v_auth_uid;

  if v_user_id is null then
    v_user_id := 'usr_' || replace(v_auth_uid::text, '-', '');
    insert into public.app_users (id, auth_subject, email, display_name)
    values (v_user_id, v_auth_uid, v_email, coalesce(split_part(v_email, '@', 1), 'Owner'))
    on conflict (auth_subject) do update set email = excluded.email
    returning id into v_user_id;
  end if;

  select m.business_id, b.name, m.role
  into v_business_id, v_business_name, v_role
  from public.business_memberships m
  join public.businesses b on b.id = m.business_id
  where m.user_id = v_user_id
    and m.revoked_at is null
  order by m.created_at asc
  limit 1;

  if v_business_id is null then
    v_business_id := 'biz_' || replace(v_auth_uid::text, '-', '');
    v_business_name := coalesce(nullif(btrim(p_business_name), ''), 'My Business');
    v_role := 'owner';

    insert into public.businesses (id, name)
    values (v_business_id, v_business_name)
    on conflict (id) do nothing;

    insert into public.business_memberships (business_id, user_id, role)
    values (v_business_id, v_user_id, v_role)
    on conflict (business_id, user_id) do nothing;
  end if;

  return query select v_user_id, v_business_id, v_business_name, v_role;
end;
$$;

revoke all on function public.app_current_user_id() from public;
revoke all on function public.app_is_active_member(text) from public;
revoke all on function public.app_bootstrap_user_business(text) from public;
grant execute on function public.app_current_user_id() to authenticated;
grant execute on function public.app_is_active_member(text) to authenticated;
grant execute on function public.app_bootstrap_user_business(text) to authenticated;

-- Row-Level Security
alter table public.app_users enable row level security;
alter table public.app_users force row level security;
alter table public.businesses enable row level security;
alter table public.businesses force row level security;
alter table public.business_memberships enable row level security;
alter table public.business_memberships force row level security;

grant select, update on public.app_users to authenticated;
grant select, update on public.businesses to authenticated;
grant select on public.business_memberships to authenticated;

create policy "Users can view own profile"
  on public.app_users for select
  to authenticated
  using (auth_subject = auth.uid());

create policy "Users can update own profile"
  on public.app_users for update
  to authenticated
  using (auth_subject = auth.uid())
  with check (auth_subject = auth.uid());

create policy "Members can view their businesses"
  on public.businesses for select
  to authenticated
  using (public.app_is_active_member(id));

create policy "Owners can update their businesses"
  on public.businesses for update
  to authenticated
  using (
    exists (
      select 1
      from public.business_memberships m
      join public.app_users u on u.id = m.user_id
      where m.business_id = businesses.id
        and u.auth_subject = auth.uid()
        and m.revoked_at is null
        and m.role = 'owner'
    )
  )
  with check (
    exists (
      select 1
      from public.business_memberships m
      join public.app_users u on u.id = m.user_id
      where m.business_id = businesses.id
        and u.auth_subject = auth.uid()
        and m.revoked_at is null
        and m.role = 'owner'
    )
  );

create policy "Members can view memberships in their business"
  on public.business_memberships for select
  to authenticated
  using (public.app_is_active_member(business_id));
