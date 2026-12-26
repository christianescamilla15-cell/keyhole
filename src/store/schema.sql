-- Two schemas on purpose. "keyring" holds the personal keys and is backed up apart, for no longer than one period:
-- it is what makes an erasure final. "vault" can be kept as long as you like: without the keyring it is noise.
create schema if not exists keyring;
create schema if not exists vault;
create schema if not exists control;
create schema if not exists ledger;

create table if not exists keyring.people (
  id       text primary key,
  ref      text not null unique,
  period   integer not null,
  wrapped  bytea not null,
  decoy    boolean not null default false
);
create index if not exists people_period on keyring.people (period);

create table if not exists vault.people_index (
  field     text not null,
  value     text not null,
  person_id text not null references keyring.people (id) on delete cascade,
  primary key (field, value)
);
create index if not exists people_index_person on vault.people_index (person_id);

create table if not exists vault.people_values (
  person_id text not null references keyring.people (id) on delete cascade,
  field     text not null,
  revision  integer not null,
  value     bytea not null,
  primary key (person_id, field)
);

create table if not exists control.settings (
  only_one boolean primary key default true check (only_one),
  policy   jsonb,
  period   integer not null default 0
);
insert into control.settings default values on conflict do nothing;

create table if not exists control.api_keys (
  id         text primary key,
  public_key text not null,
  facts      jsonb not null
);
create table if not exists control.nonces (
  owner      text not null,
  nonce      text not null,
  uses       integer not null default 1,
  keep_until bigint not null,
  primary key (owner, nonce)
);
create index if not exists nonces_keep on control.nonces (keep_until);
create table if not exists control.seen (
  api_key text not null,
  purpose text not null,
  ref     text not null,
  last_at bigint not null,
  primary key (api_key, purpose, ref)
);
create index if not exists seen_window on control.seen (api_key, purpose, last_at);
create table if not exists control.operators (
  id         text primary key,
  name       text not null,
  public_key text not null unique
);
create table if not exists control.proposals (
  id     text primary key,
  by     text not null,
  at     bigint not null,
  action text not null
);

create table if not exists ledger.entries (
  chain text not null,
  seq   bigint not null,
  prev  text not null,
  body  text not null,
  hash  text not null,
  ref   text,
  primary key (chain, seq)
);
create index if not exists entries_ref on ledger.entries (ref) where ref is not null;
create table if not exists ledger.checkpoints (
  number    bigint generated always as identity primary key,
  body      text not null,
  signature text not null
);

-- The application can add to the ledger, never change it. That only holds if it connects as someone who doesn't own these
-- tables: an owner can drop this role and be itself again. docs/RUNBOOK.md says how to make that second user.
do $$
begin
  if not exists (select from pg_roles where rolname = 'keyhole_app') then
    create role keyhole_app nologin;
  end if;
end $$;
grant usage on schema keyring, vault, control, ledger to keyhole_app;
grant select, insert, update, delete on all tables in schema keyring, vault, control to keyhole_app;
grant select, insert on all tables in schema ledger to keyhole_app;
revoke update, delete, truncate on all tables in schema ledger from keyhole_app;
