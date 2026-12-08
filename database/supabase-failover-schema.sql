-- REGAL HOMES: public listings failover mirror.
-- Scope: published listings and their translations only.
-- Admin passwords, sessions, MFA secrets/recovery codes, security events and WAF data are intentionally excluded.
-- Apply in the dedicated Supabase failover project, never in the existing media project.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists public.listings (
  id text primary key,
  title text not null,
  description text not null default '',
  deal_type text not null,
  property_type text not null,
  location text not null,
  address text not null default '',
  price double precision,
  price_period text not null default '',
  area double precision,
  bedrooms integer not null default 0,
  bathrooms integer not null default 0,
  status text not null default 'published',
  photos text not null default '[]',
  created_at text not null,
  updated_at text not null
);
create index if not exists listings_public_status_created_idx on public.listings(status, created_at desc);
create index if not exists listings_public_location_idx on public.listings(location, status);
create index if not exists listings_public_deal_property_idx on public.listings(deal_type, property_type, status);

create table if not exists public.listing_translations (
  listing_id text not null references public.listings(id) on delete cascade,
  target_lang text not null,
  source_hash text not null,
  title text,
  description text,
  location text,
  address text,
  deal_type text,
  property_type text,
  price_period text,
  updated_at text not null,
  primary key (listing_id, target_lang, source_hash)
);
create index if not exists listing_translations_lang_idx on public.listing_translations(target_lang, listing_id);

alter table public.listings enable row level security;
alter table public.listing_translations enable row level security;
revoke all on public.listings, public.listing_translations from public, anon, authenticated;
grant select on public.listings, public.listing_translations to anon, authenticated;
grant all on public.listings, public.listing_translations to service_role;

drop policy if exists public_read_published_listings on public.listings;
create policy public_read_published_listings on public.listings
  for select to anon, authenticated using (status = 'published');
drop policy if exists public_read_published_listing_translations on public.listing_translations;
create policy public_read_published_listing_translations on public.listing_translations
  for select to anon, authenticated
  using (exists (select 1 from public.listings l where l.id=listing_translations.listing_id and l.status='published'));

create table if not exists private.failover_sync_state (
  singleton_id smallint primary key default 1 check(singleton_id=1),
  source_name text not null default 'cloudflare-d1',
  source_database_id text not null,
  last_success_at timestamptz,
  last_source_updated_at text,
  last_row_count bigint,
  last_checksum text,
  sync_status text not null default 'not_started'
    check(sync_status in ('not_started','running','healthy','degraded','failed')),
  last_error_code text,
  updated_at timestamptz not null default now()
);
create table if not exists private.failover_sync_runs (
  run_id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check(status in ('running','success','partial','failed')),
  rows_read bigint not null default 0,
  rows_inserted bigint not null default 0,
  rows_updated bigint not null default 0,
  rows_deleted bigint not null default 0,
  checksum text,
  error_code text,
  details jsonb not null default '{}'::jsonb
);
alter table private.failover_sync_state enable row level security;
alter table private.failover_sync_runs enable row level security;
revoke all on all tables in schema private from public, anon, authenticated;
grant all on all tables in schema private to service_role;
grant usage, select on all sequences in schema private to service_role;
drop policy if exists service_role_manage_failover_sync_state on private.failover_sync_state;
create policy service_role_manage_failover_sync_state on private.failover_sync_state
  for all to service_role using(true) with check(true);
drop policy if exists service_role_manage_failover_sync_runs on private.failover_sync_runs;
create policy service_role_manage_failover_sync_runs on private.failover_sync_runs
  for all to service_role using(true) with check(true);

create table if not exists public.failover_sync_auth (
  id smallint primary key default 1 check(id=1),
  secret_sha256 text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.failover_sync_auth enable row level security;
revoke all on public.failover_sync_auth from public, anon, authenticated;
grant all on public.failover_sync_auth to service_role;
drop policy if exists service_role_manage_failover_sync_auth on public.failover_sync_auth;
create policy service_role_manage_failover_sync_auth on public.failover_sync_auth
  for all to service_role using(true) with check(true);

create table if not exists public.failover_health (
  id smallint primary key default 1 check(id=1),
  sync_status text not null default 'not_started'
    check(sync_status in ('not_started','running','healthy','degraded','failed')),
  last_success_at timestamptz,
  last_row_count bigint,
  updated_at timestamptz not null default now()
);
alter table public.failover_health enable row level security;
revoke all on public.failover_health from public, anon, authenticated;
grant select on public.failover_health to anon, authenticated;
grant all on public.failover_health to service_role;
drop policy if exists public_read_failover_health on public.failover_health;
create policy public_read_failover_health on public.failover_health
  for select to anon, authenticated using(id=1);

create or replace function private.mirror_failover_health()
returns trigger language plpgsql security invoker
set search_path=pg_catalog,public,private as $$
begin
  insert into public.failover_health(id,sync_status,last_success_at,last_row_count,updated_at)
  values(1,new.sync_status,new.last_success_at,new.last_row_count,now())
  on conflict(id) do update set sync_status=excluded.sync_status,
    last_success_at=excluded.last_success_at,last_row_count=excluded.last_row_count,updated_at=now();
  return new;
end;
$$;
drop trigger if exists trg_mirror_failover_health on private.failover_sync_state;
create trigger trg_mirror_failover_health after insert or update on private.failover_sync_state
for each row execute function private.mirror_failover_health();

create or replace function public.apply_failover_snapshot(
  p_source_database_id text,p_sync_id uuid,p_listings jsonb,p_translations jsonb,p_checksum text
) returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,private as $$
declare
  expected_source text;
  listing_count integer;
  translation_count integer;
  upserted_listings integer;
  upserted_translations integer;
  deleted_translations integer;
  deleted_listings integer;
  newest_updated_at text;
begin
  if jsonb_typeof(p_listings)<>'array' or jsonb_typeof(p_translations)<>'array' then
    raise exception 'invalid_snapshot_shape';
  end if;
  listing_count:=jsonb_array_length(p_listings);
  translation_count:=jsonb_array_length(p_translations);
  if listing_count>1000 or translation_count>10000 then raise exception 'snapshot_size_limit_exceeded'; end if;
  select source_database_id into expected_source from private.failover_sync_state
    where singleton_id=1 for update;
  if expected_source is null or expected_source<>p_source_database_id then raise exception 'source_database_mismatch'; end if;

  insert into public.listings(id,title,description,deal_type,property_type,location,address,price,price_period,area,bedrooms,bathrooms,status,photos,created_at,updated_at)
  select x.id,x.title,coalesce(x.description,''),x.deal_type,x.property_type,x.location,coalesce(x.address,''),x.price,
    coalesce(x.price_period,''),x.area,coalesce(x.bedrooms,0),coalesce(x.bathrooms,0),'published',
    coalesce(x.photos,'[]'),x.created_at,x.updated_at
  from jsonb_to_recordset(p_listings) as x(
    id text,title text,description text,deal_type text,property_type text,location text,address text,
    price double precision,price_period text,area double precision,bedrooms integer,bathrooms integer,
    photos text,created_at text,updated_at text
  )
  on conflict(id) do update set title=excluded.title,description=excluded.description,deal_type=excluded.deal_type,
    property_type=excluded.property_type,location=excluded.location,address=excluded.address,price=excluded.price,
    price_period=excluded.price_period,area=excluded.area,bedrooms=excluded.bedrooms,bathrooms=excluded.bathrooms,
    status='published',photos=excluded.photos,created_at=excluded.created_at,updated_at=excluded.updated_at;
  get diagnostics upserted_listings=row_count;

  insert into public.listing_translations(listing_id,target_lang,source_hash,title,description,location,address,deal_type,property_type,price_period,updated_at)
  select x.listing_id,x.target_lang,x.source_hash,x.title,x.description,x.location,x.address,x.deal_type,x.property_type,x.price_period,x.updated_at
  from jsonb_to_recordset(p_translations) as x(
    listing_id text,target_lang text,source_hash text,title text,description text,location text,address text,
    deal_type text,property_type text,price_period text,updated_at text
  )
  on conflict(listing_id,target_lang,source_hash) do update set title=excluded.title,description=excluded.description,
    location=excluded.location,address=excluded.address,deal_type=excluded.deal_type,property_type=excluded.property_type,
    price_period=excluded.price_period,updated_at=excluded.updated_at;
  get diagnostics upserted_translations=row_count;

  delete from public.listing_translations t where not exists (
    select 1 from jsonb_to_recordset(p_translations) as x(listing_id text,target_lang text,source_hash text)
    where x.listing_id=t.listing_id and x.target_lang=t.target_lang and x.source_hash=t.source_hash
  );
  get diagnostics deleted_translations=row_count;
  delete from public.listings l where not exists (
    select 1 from jsonb_to_recordset(p_listings) as x(id text) where x.id=l.id
  );
  get diagnostics deleted_listings=row_count;
  select max(updated_at) into newest_updated_at from jsonb_to_recordset(p_listings) as x(updated_at text);

  update private.failover_sync_state set last_success_at=now(),last_source_updated_at=newest_updated_at,
    last_row_count=listing_count,last_checksum=p_checksum,sync_status='healthy',last_error_code=null,updated_at=now()
    where singleton_id=1;
  insert into private.failover_sync_runs(run_id,started_at,finished_at,status,rows_read,rows_inserted,rows_updated,rows_deleted,checksum,details)
  values(p_sync_id,now(),now(),'success',listing_count+translation_count,upserted_listings+upserted_translations,0,
    deleted_listings+deleted_translations,p_checksum,jsonb_build_object('source_database_id',p_source_database_id,
    'listing_rows',listing_count,'translation_rows',translation_count));
  return jsonb_build_object('ok',true,'listing_rows',listing_count,'translation_rows',translation_count,
    'upserted_listings',upserted_listings,'upserted_translations',upserted_translations,
    'deleted_listings',deleted_listings,'deleted_translations',deleted_translations,'checksum',p_checksum);
end;
$$;
revoke all on function public.apply_failover_snapshot(text,uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.apply_failover_snapshot(text,uuid,jsonb,jsonb,text) to service_role;

-- Provision the source identity only after selecting the target D1 environment:
-- insert into private.failover_sync_state(singleton_id,source_name,source_database_id,sync_status)
-- values(1,'cloudflare-d1','<D1_DATABASE_ID>','not_started')
-- on conflict(singleton_id) do update set source_database_id=excluded.source_database_id,updated_at=now();
