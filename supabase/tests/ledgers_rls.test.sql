begin;

select plan(6);

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000101', 'authenticated', 'authenticated', 'ledger-a@example.test', '', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000102', 'authenticated', 'authenticated', 'ledger-b@example.test', '', now(), now(), now());

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000101', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

insert into public.ledgers (user_id, data)
values ('00000000-0000-0000-0000-000000000101', '{"version":2}');

select is((select count(*)::integer from public.ledgers), 1, 'user can read own ledger');
select throws_ok(
  $$insert into public.ledgers (user_id, data) values ('00000000-0000-0000-0000-000000000102', '{"version":2}')$$,
  '42501',
  null,
  'user cannot insert another user ledger'
);

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000102', true);
insert into public.ledgers (user_id, data)
values ('00000000-0000-0000-0000-000000000102', '{"version":2}');
select is((select count(*)::integer from public.ledgers), 1, 'second user can create their own ledger');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000101', true);
update public.ledgers set data = '{"version":3}' where user_id = '00000000-0000-0000-0000-000000000102';
select is((select data->>'version' from public.ledgers where user_id = '00000000-0000-0000-0000-000000000101'), '2', 'user cannot update another user ledger');
select is((select count(*)::integer from public.ledgers where user_id = '00000000-0000-0000-0000-000000000102'), 0, 'other ledger is not visible');

select is(
  (select count(*)::integer from pg_policies where schemaname = 'public' and tablename = 'ledgers' and cmd = 'DELETE'),
  0,
  'there is no delete policy'
);

select * from finish();
rollback;
