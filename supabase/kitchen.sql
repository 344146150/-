-- One private kitchen per project. Execute as the project owner in SQL Editor.
begin;
create schema if not exists hcf_private;
revoke all on schema hcf_private from public, anon, authenticated;
create table if not exists hcf_private.room (
  id boolean primary key default true check (id),
  setup uuid default gen_random_uuid(),
  invite uuid, expires_at timestamptz
);
insert into hcf_private.room default values on conflict do nothing;
create table if not exists hcf_private.dishes (
  name text primary key check (length(name) between 1 and 100),
  active boolean not null, actor uuid not null, revision bigint not null
);
-- Quantities are stored in thousandths, just like the local inventory.
create table if not exists hcf_private.stock (
  name text primary key check (length(name) between 1 and 100),
  unit text not null check (length(unit) between 1 and 32),
  amount bigint check (amount between 0 and 999999000),
  staple boolean not null, active boolean not null,
  actor uuid not null, revision bigint not null,
  check (not active or staple or amount is not null)
);
alter table hcf_private.stock add column if not exists category text
  check (category in ('肉','菜','调料','水果','零食'));
alter table hcf_private.stock enable row level security;
revoke all on hcf_private.stock from public, anon, authenticated;
-- Each list entry has an independent revision. A NULL value records a deletion.
create table if not exists hcf_private.list_entries (
  kind text not null,
  id text not null check(length(id) between 1 and 40),
  body jsonb,
  actor uuid not null,
  revision bigint not null,
  position bigint generated always as identity,
  primary key(kind,id)
);
alter table hcf_private.list_entries drop constraint if exists list_entries_kind_check;
alter table hcf_private.list_entries add constraint list_entries_kind_check check(kind in ('plans','shopping','meals','recipes'));
alter table hcf_private.list_entries enable row level security;
revoke all on hcf_private.list_entries from public,anon,authenticated;

-- Image bytes are fetched separately, only when the corresponding revision changes.
create table if not exists hcf_private.thumbnails (
  name text primary key, jpeg bytea, revision bigint not null,
  check (octet_length(jpeg) <= 131072)
);
alter table hcf_private.thumbnails enable row level security;
revoke all on hcf_private.thumbnails from public,anon,authenticated;

-- Realtime publishes a change number only, never an invitation or dish data.
create table if not exists public.hcf_signal (
  id boolean primary key default true check (id),
  owner_id uuid, guest_id uuid, revision bigint not null default 0
);
insert into public.hcf_signal default values on conflict do nothing;
alter table public.hcf_signal enable row level security;
revoke all on public.hcf_signal from public, anon, authenticated;
grant select on public.hcf_signal to authenticated;
drop policy if exists hcf_read on public.hcf_signal;
create policy hcf_read on public.hcf_signal for select to authenticated
  using ((select auth.uid()) in (owner_id,guest_id));
do $$
begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime'
    and schemaname='public' and tablename='hcf_signal') then
    alter publication supabase_realtime add table public.hcf_signal;
  end if;
end $$;

alter table hcf_private.room enable row level security;
alter table hcf_private.dishes enable row level security;
revoke all on hcf_private.room, hcf_private.dishes from public, anon, authenticated;
create or replace function hcf_private.hcf_sync(action text default 'sync', ticket text default null,
  changes jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  who uuid := auth.uid();
  sig public.hcf_signal%rowtype;
  room hcf_private.room%rowtype;
  item jsonb;
  entry jsonb;
  dish text;
  wanted boolean;
  base bigint;
  quantity bigint;
  measure text;
  is_staple boolean;
  next_invite uuid;
  touched boolean := false;
  picture hcf_private.thumbnails%rowtype;
  content bytea;
begin
  if who is null then raise exception 'not_member'; end if;
  select * into sig from public.hcf_signal where id for update;
  select * into room from hcf_private.room where id;
  if action = 'join' and who is distinct from sig.owner_id and who is distinct from sig.guest_id then
    if sig.owner_id is null and room.setup::text = ticket then
      sig.owner_id := who;
      update hcf_private.room set setup=null where id;
    elsif sig.owner_id is not null and sig.guest_id is null and room.invite::text = ticket and room.expires_at > now() then
      sig.guest_id := who;
      update hcf_private.room set invite=null,expires_at=null where id;
    else
      raise exception 'invalid_ticket';
    end if;
    touched := true;
  end if;
  if who is distinct from sig.owner_id and who is distinct from sig.guest_id then
    raise exception 'not_member';
  end if;
  if action = 'thumb' then
    if not exists (select from hcf_private.list_entries where kind='recipes' and id=ticket and body is not null)
      then raise exception 'missing_recipe'; end if;
    select * into picture from hcf_private.thumbnails where name=ticket;
    if jsonb_typeof(changes) is distinct from 'array' or jsonb_array_length(changes)>1
      then raise exception 'invalid_thumb'; end if;
    if jsonb_array_length(changes)=1 then
      item := changes->0;
      if jsonb_typeof(item->'base') is distinct from 'number' or not (item ? 'jpeg')
        then raise exception 'invalid_thumb'; end if;
      base := (item->>'base')::bigint;
      if item->>'jpeg' is not null then
        if length(item->>'jpeg')>174764 or left(item->>'jpeg',4)<>'/9j/'
          then raise exception 'invalid_thumb'; end if;
        content := decode(item->>'jpeg','base64');
        if octet_length(content)>131072 or right(encode(content,'hex'),4)<>'ffd9'
          then raise exception 'invalid_thumb'; end if;
      end if;
      if base=coalesce(picture.revision,0) and content is distinct from picture.jpeg then
        update public.hcf_signal set revision=revision+1 where id returning revision into sig.revision;
        insert into hcf_private.thumbnails(name,jpeg,revision) values(ticket,content,sig.revision)
          on conflict(name) do update set jpeg=excluded.jpeg,revision=excluded.revision
          returning * into picture;
      end if;
    end if;
    return jsonb_build_object('version',coalesce(picture.revision,0),
      'jpeg',replace(encode(picture.jpeg,'base64'),chr(10),''));
  end if;
  if action = 'invite' then
    if who <> sig.owner_id then raise exception 'owner_only'; end if;
    if sig.guest_id is not null then raise exception 'already_paired'; end if;
    next_invite := gen_random_uuid();
    update hcf_private.room set invite=next_invite,expires_at=now()+interval '15 minutes' where id;
  elsif action = 'unbind' then
    sig.guest_id := null;
    update hcf_private.room set invite=null,expires_at=null where id;
    touched := true;
  elsif action = 'sync' then
    if jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes)>500 then raise exception 'invalid_changes'; end if;
    for item in select value from jsonb_array_elements(changes) loop
      dish := btrim(item->>'name');
      wanted := (item->>'on')::boolean;
      base := (item->>'base')::bigint;
      if dish is null or dish='' or wanted is null or base is null or base < 0 or base > sig.revision then
        raise exception 'invalid_changes';
      end if;
      if item->>'kind' = 'stock' then
        measure := btrim(item->>'unit');
        is_staple := (item->>'staple')::boolean;
        quantity := (item->>'amount')::bigint;
        if item->>'category' not in ('肉','菜','调料','水果','零食')
          or measure is null or length(measure) not between 1 and 32 or is_staple is null
          or quantity not between 0 and 999999000 or (wanted and not is_staple and quantity is null)
          or jsonb_typeof(item->'staple') is distinct from 'boolean'
          or jsonb_typeof(item->'on') is distinct from 'boolean'
          or (quantity is not null and jsonb_typeof(item->'amount') is distinct from 'number') then
          raise exception 'invalid_stock';
        end if;
        insert into hcf_private.stock as s(name,unit,amount,staple,active,actor,revision,category)
          values(dish,measure,quantity,is_staple,wanted,who,sig.revision+1,item->>'category')
        on conflict(name) do update set unit=excluded.unit,amount=excluded.amount,staple=excluded.staple,
          category=coalesce(excluded.category,s.category),active=wanted,actor=who,revision=excluded.revision
          where (s.revision <= base or (base>0 and s.actor=who)) and
            (s.unit,s.amount,s.staple,s.active,s.category) is distinct from
            (measure,quantity,is_staple,wanted,coalesce(excluded.category,s.category));
        if found then touched := true; end if;
        continue;
      elsif item->>'kind' in ('plans','shopping','meals','recipes') then
        entry := case when wanted then item->'value' else null end;
        if jsonb_typeof(item->'on') is distinct from 'boolean' or length(dish)>40
          or (wanted and (jsonb_typeof(entry) is distinct from 'object'
            or entry->>'id' is distinct from dish or jsonb_typeof(entry->'name') is distinct from 'string'
            or length(btrim(entry->>'name')) not between 1 and 120 or octet_length(entry::text)>32768)) then
          raise exception 'invalid_entry';
        end if;
        if wanted and item->>'kind'='plans' then
          if jsonb_typeof(entry->'completed') is distinct from 'string'
            or entry->>'completed' !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$'
            or entry - array['id','name','completed'] <> '{}'::jsonb then raise exception 'invalid_entry'; end if;
        elsif wanted and item->>'kind'='recipes' then
          if entry->>'name' <> dish or jsonb_typeof(entry->'id') <> 'string'
            or coalesce(entry->>'category','') not in ('hot','mixed','light','soup','staple','sweet','fruit','takeout','canteen')
            or coalesce(entry->>'art','') !~ '^[a-z-]{1,32}$'
            or not (entry ?& array['energy','portion'])
            or exists(select from jsonb_each(entry) f where key in ('energy','portion') and value <> 'null'::jsonb
              and (jsonb_typeof(value)<>'number' or value::text !~ '^[0-9]{1,9}$' or value::text::numeric>999999000))
            or jsonb_typeof(entry->'steps') is distinct from 'array'
            or exists(select from jsonb_array_elements(entry->'steps') x where jsonb_typeof(x)<>'string')
            or jsonb_typeof(entry->'ingredients') is distinct from 'array'
            or exists(select from jsonb_array_elements(entry->'ingredients') x where
              jsonb_typeof(x->'name') is distinct from 'string' or length(btrim(x->>'name')) not between 1 and 200
              or jsonb_typeof(x->'unit') is distinct from 'string' or length(btrim(x->>'unit')) not between 1 and 64
              or jsonb_typeof(x->'amount') is distinct from 'number' or x->>'amount' !~ '^[0-9]{1,9}$'
              or x - array['name','unit','amount'] <> '{}'::jsonb)
            or entry - array['id','name','category','art','portion','energy','ingredients','steps'] <> '{}'::jsonb
          then raise exception 'invalid_entry'; end if;
        elsif wanted and item->>'kind'='meals' then
          if jsonb_typeof(entry->'date') is distinct from 'string'
            or entry->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            or jsonb_typeof(entry->'cookedAt') is distinct from 'string'
            or entry->>'cookedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])?$'
            or not (entry ? 'kcal') or (entry->'kcal' <> 'null'::jsonb and
              (jsonb_typeof(entry->'kcal') <> 'number' or entry->>'kcal' !~ '^[0-9]{1,9}$' or (entry->>'kcal')::numeric>999999000))
            or jsonb_typeof(entry->'ingredients') is distinct from 'array'
            or entry - array['id','name','date','cookedAt','kcal','ingredients'] <> '{}'::jsonb
            or exists(select 1 from jsonb_array_elements(entry->'ingredients') x where
              jsonb_typeof(x->'name') is distinct from 'string' or length(btrim(x->>'name')) not between 1 and 200
              or jsonb_typeof(x->'unit') is distinct from 'string' or length(btrim(x->>'unit')) not between 1 and 64
              or jsonb_typeof(x->'amount') is distinct from 'number' or x->>'amount' !~ '^[0-9]{1,9}$'
              or (x->>'amount')::numeric>999999000 or x - array['name','unit','amount'] <> '{}'::jsonb)
          then raise exception 'invalid_entry'; end if;
          begin
            perform (entry->>'date')::date, (entry->>'cookedAt')::timestamptz;
          exception when data_exception then raise exception 'invalid_entry';
          end;
        elsif wanted then
          if jsonb_typeof(entry->'unit') is distinct from 'string' or length(btrim(entry->>'unit')) not between 1 and 32
            or jsonb_typeof(entry->'amount') is distinct from 'number' or entry->>'amount' !~ '^[0-9]{1,15}$'
            or jsonb_typeof(entry->'manual') is distinct from 'boolean'
            or jsonb_typeof(entry->'checked') is distinct from 'boolean'
            or jsonb_typeof(entry->'invalid') is distinct from 'boolean'
            or jsonb_typeof(entry->'sources') is distinct from 'array'
            or exists(select 1 from jsonb_array_elements(entry->'sources') x where jsonb_typeof(x)<>'string')
            or jsonb_typeof(entry->'invalidReason') not in ('string','null')
            or entry - array['id','name','unit','amount','sources','manual','checked','invalid','invalidReason'] <> '{}'::jsonb
            then raise exception 'invalid_entry'; end if;
          if not (entry->>'invalid')::boolean and exists(
            select 1 from hcf_private.list_entries e where e.kind='shopping' and e.id<>dish
            and e.body->>'invalid'='false' and e.body->>'name'=entry->>'name' and e.body->>'unit'=entry->>'unit'
          ) then continue; end if;
        end if;
        insert into hcf_private.list_entries as e(kind,id,body,actor,revision)
          values(item->>'kind',dish,entry,who,sig.revision+1)
        on conflict(kind,id) do update set body=excluded.body,actor=who,revision=excluded.revision
          where (e.revision<=base or (base>0 and e.actor=who)
            or (base=0 and e.kind='recipes' and e.body->'ingredients'='[]'::jsonb
              and e.body->'steps'='[]'::jsonb and e.body->'energy'='null'::jsonb
              and jsonb_array_length(excluded.body->'ingredients')>0))
            and e.body is distinct from excluded.body;
        if found and item->>'kind'='recipes' and not wanted then
          touched := true;
          delete from hcf_private.thumbnails where name=dish;
          update hcf_private.dishes set active=false,actor=who,revision=sig.revision+1 where name=dish and active;
        end if;
        if found then touched := true; end if;
        continue;
      elsif item ? 'kind' then
        raise exception 'invalid_changes';
      end if;
      if wanted and exists(select from hcf_private.list_entries where kind='recipes' and id=dish and body is null)
        then continue; end if;
      -- Keep deletions so that a stale offline add cannot undo a newer removal.
      insert into hcf_private.dishes as d values(dish,wanted,who,sig.revision+1)
      on conflict(name) do update set active=excluded.active,actor=who,revision=excluded.revision
        where d.active <> wanted and (d.revision <= base or d.actor=who);
      if found then touched := true; end if;
    end loop;
  elsif action is distinct from 'join' then
    raise exception 'invalid_action';
  end if;
  if touched then
    sig.revision := sig.revision+1;
    update public.hcf_signal set owner_id=sig.owner_id,guest_id=sig.guest_id,revision=sig.revision where id;
  end if;
  if action='unbind' and who <> sig.owner_id then return jsonb_build_object('left',true); end if;
  return jsonb_build_object('revision',sig.revision,'seat',case when who=sig.owner_id then 1 else 2 end,
    'paired',sig.guest_id is not null,'invite',next_invite,
    'thumbs',coalesce((select jsonb_object_agg(name,revision) from hcf_private.thumbnails),'{}'::jsonb),
    'recipes',coalesce((select jsonb_agg(body order by position) from hcf_private.list_entries
      where kind='recipes' and body is not null),'[]'::jsonb),
    'plans',coalesce((select jsonb_agg(body order by
      case when body->>'completed'<>'' then revision else 0 end,position) from hcf_private.list_entries
      where kind='plans' and body is not null),'[]'::jsonb),
    'meals',coalesce((select jsonb_agg(body order by position) from hcf_private.list_entries
      where kind='meals' and body is not null),'[]'::jsonb),
    'shopping',coalesce((select jsonb_agg(body order by position) from hcf_private.list_entries
      where kind='shopping' and body is not null),'[]'::jsonb),
    'stock',coalesce((select jsonb_agg(jsonb_build_object('name',name,'unit',unit,
      'amount',amount,'staple',staple,'category',category) order by name) from hcf_private.stock where active),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object('name',name,
      'seat',case when actor=sig.owner_id then 1 else 2 end) order by revision,name)
      from hcf_private.dishes where active),'[]'::jsonb));
end $$;
revoke all on function hcf_private.hcf_sync(text,text,jsonb) from public,anon;
grant usage on schema hcf_private to authenticated;
grant execute on function hcf_private.hcf_sync(text,text,jsonb) to authenticated;

create or replace function public.hcf_sync(action text default 'sync',ticket text default null,
  changes jsonb default '[]'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select hcf_private.hcf_sync(action,ticket,changes);
$$;
revoke all on function public.hcf_sync(text,text,jsonb) from public,anon;
grant execute on function public.hcf_sync(text,text,jsonb) to authenticated;
commit;
-- Copy the one-time setup value to the first phone. Re-running preserves existing data.
select setup from hcf_private.room;
