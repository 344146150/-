-- Install after kitchen.sql. Each authenticated seat writes only its own public album.
create table hcf_private.reward_albums(
  actor uuid primary key, cards jsonb not null, likes jsonb not null
);
alter table hcf_private.reward_albums enable row level security;
revoke all on hcf_private.reward_albums from public, anon, authenticated;

create function hcf_private.album_sync(cards jsonb, likes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid := auth.uid();
  partner uuid;
  result jsonb;
begin
  select case when who=owner_id then guest_id else owner_id end into partner
    from public.hcf_signal where id and who in (owner_id,guest_id);
  if partner is null then raise exception 'pair_required'; end if;
  if jsonb_typeof(cards) is distinct from 'array' or jsonb_typeof(likes) is distinct from 'array'
     or pg_column_size(cards)+pg_column_size(likes)>500000 then raise exception 'invalid_album'; end if;
  if exists(select from jsonb_array_elements(cards) c where
    jsonb_typeof(c)<>'object' or c-array['id','date','art','used']<>'{}'::jsonb
    or not (c ?& array['id','date','art','used'])
    or jsonb_typeof(c->'id')<>'string' or c->>'id' !~ '^[a-z0-9-]{1,90}$'
    or jsonb_typeof(c->'art')<>'number' or c->>'art' !~ '^([0-9]|1[01])$'
    or jsonb_typeof(c->'date')<>'string' or c->>'date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (c->'used'<>'null'::jsonb and c->>'used' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
    or exists(select from jsonb_array_elements(likes) l where jsonb_typeof(l)<>'string' or l#>>'{}' !~ '^[a-z0-9-]{1,90}$')
    then raise exception 'invalid_card'; end if;
  insert into hcf_private.reward_albums as a values(who,cards,likes)
    on conflict(actor) do update set cards=excluded.cards,likes=excluded.likes
    where (a.cards,a.likes) is distinct from (excluded.cards,excluded.likes);
  select jsonb_build_object('cards',a.cards,'likes',a.likes) into result from hcf_private.reward_albums a where actor=partner;
  return coalesce(result,'{"cards":[],"likes":[]}'::jsonb);
end $$;
create function public.hcf_album(cards jsonb,likes jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select hcf_private.album_sync(cards,likes) $$;
revoke all on function hcf_private.album_sync(jsonb,jsonb), public.hcf_album(jsonb,jsonb) from public,anon;
grant execute on function hcf_private.album_sync(jsonb,jsonb), public.hcf_album(jsonb,jsonb) to authenticated;
