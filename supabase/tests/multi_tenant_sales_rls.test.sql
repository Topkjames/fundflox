begin;

select plan(6);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000201', 'authenticated', 'authenticated', 'owner-a@example.test', '', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000202', 'authenticated', 'authenticated', 'owner-b@example.test', '', now(), now(), now());

insert into public.app_users (id, auth_subject, email)
values
  ('usr_a', '00000000-0000-0000-0000-000000000201', 'owner-a@example.test'),
  ('usr_b', '00000000-0000-0000-0000-000000000202', 'owner-b@example.test');

insert into public.businesses (id, name)
values
  ('biz_a', 'Shop A'),
  ('biz_b', 'Shop B');

insert into public.business_memberships (business_id, user_id, role)
values
  ('biz_a', 'usr_a', 'owner'),
  ('biz_b', 'usr_b', 'owner');

insert into public.sales_transactions (
  business_id, id, sale_number, status,
  subtotal_kobo, discount_total_kobo, total_kobo,
  created_by_user_id, created_at,
  completed_by_user_id, completed_at, version
) values (
  'biz_a', 'sale_a1', 'SO-000001', 'completed',
  100000, 0, 100000,
  'usr_a', now() - interval '1 minute',
  'usr_a', now(), 2
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000201', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select is((select count(*)::integer from public.sales_transactions), 1, 'owner A sees own business sale');

select throws_ok(
  $$update public.sales_transactions set subtotal_kobo = 200000, total_kobo = 200000, version = 3 where business_id = 'biz_a' and id = 'sale_a1'$$,
  null,
  'finalised sale totals cannot be mutated'
);

select throws_ok(
  $$delete from public.sales_transactions where business_id = 'biz_a' and id = 'sale_a1'$$,
  null,
  'finalised sale cannot be deleted'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000202', true);

select is((select count(*)::integer from public.sales_transactions where business_id = 'biz_a'), 0, 'owner B cannot read business A sales');

select throws_ok(
  $$insert into public.catalog_items (business_id, id, name, type, has_variants, allow_fractional_quantity, unit_price_kobo) values ('biz_a', 'item_x', 'Sneaky Item', 'product', false, false, 1000)$$,
  '42501',
  null,
  'owner B cannot insert catalogue item into business A'
);

select is(
  (select count(*)::integer from pg_policies where schemaname = 'public' and tablename = 'sales_transactions'),
  1,
  'sales_transactions has RLS policy'
);

select * from finish();
rollback;
