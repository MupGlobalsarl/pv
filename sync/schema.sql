-- MupSOLAR : synchronisation des projets. Le serveur ne reçoit que des données chiffrées sur l'appareil.
create table public.sy_group (
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  auth bytea not null, seq bigint not null default 0,
  created_at timestamptz not null default now(), seen_at timestamptz not null default now());
create table public.sy_item (
  group_id text not null references public.sy_group(id) on delete cascade,
  id text not null check (id ~ '^[a-z0-9_]{1,40}$'),
  rev int not null, seq bigint not null, del boolean not null default false,
  blob text not null default '' check (length(blob) <= 6000000),
  at timestamptz not null default now(), primary key (group_id, id));
create index sy_item_seq on public.sy_item (group_id, seq);
create table public.sy_pair (id text primary key check (id ~ '^[0-9a-f]{64}$'), blob text not null check (length(blob) <= 2000), exp timestamptz not null);
alter table public.sy_group enable row level security;
alter table public.sy_item enable row level security;
alter table public.sy_pair enable row level security;
revoke all on public.sy_group, public.sy_item, public.sy_pair from anon, authenticated;

create function public.sy_ok(g text, a text) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.sy_group x where x.id = g and x.auth = pg_catalog.sha256(pg_catalog.convert_to(a, 'UTF8'))) $$;

create function public.sy_open(g text, a text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if a !~ '^[0-9a-f]{64}$' or g !~ '^[0-9a-f]{64}$' then return '{"err":"format"}'; end if;
  if public.sy_ok(g, a) then return '{"ok":true}'; end if;
  if exists (select 1 from public.sy_group where id = g) then return '{"err":"auth"}'; end if;
  if (select count(*) from public.sy_group where created_at > now() - interval '1 day') >= 300 then return '{"err":"busy"}'; end if;
  insert into public.sy_group(id, auth) values (g, pg_catalog.sha256(pg_catalog.convert_to(a, 'UTF8')));
  return '{"ok":true}';
end $$;

create function public.sy_pull(g text, a text, since bigint) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; m bigint;
begin
  if not public.sy_ok(g, a) then return '{"err":"none"}'; end if;
  update public.sy_group set seen_at = now() where id = g and seen_at < now() - interval '1 day';
  select seq into m from public.sy_group where id = g;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'rev', q.rev, 'seq', q.seq, 'del', q.del, 'blob', q.blob) order by q.seq), '[]') into r
    from (select * from public.sy_item i where i.group_id = g and i.seq > since order by i.seq limit 4) q;
  return jsonb_build_object('seq', m, 'items', r);
end $$;

create function public.sy_push(g text, a text, i text, base int, b text, d boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; s bigint; n int; tot bigint;
begin
  if not public.sy_ok(g, a) then return '{"err":"none"}'; end if;
  if length(b) > 6000000 then return '{"err":"size"}'; end if;
  select seq into s from public.sy_group where id = g for update;
  select rev into c from public.sy_item where group_id = g and id = i;
  if coalesce(c.rev, 0) <> base then return jsonb_build_object('err', 'rev', 'rev', coalesce(c.rev, 0)); end if;
  if not d then
    select count(*), coalesce(sum(length(blob)), 0) into n, tot from public.sy_item where group_id = g and id <> i and not del;
    if n >= 500 or tot + length(b) > 25000000 then return '{"err":"full"}'; end if;
  end if;
  update public.sy_group set seq = s + 1, seen_at = now() where id = g;
  insert into public.sy_item(group_id, id, rev, seq, del, blob) values (g, i, base + 1, s + 1, d, case when d then '' else b end)
    on conflict (group_id, id) do update set rev = excluded.rev, seq = excluded.seq, del = excluded.del, blob = excluded.blob, at = now();
  return jsonb_build_object('ok', true, 'rev', base + 1, 'seq', s + 1);
end $$;

create function public.sy_drop(g text, a text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.sy_ok(g, a) then return '{"err":"none"}'; end if;
  delete from public.sy_group where id = g; return '{"ok":true}';
end $$;

create function public.sy_pair_put(p text, b text) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  delete from public.sy_pair where exp < now();
  if p !~ '^[0-9a-f]{64}$' or length(b) > 2000 then return '{"err":"format"}'; end if;
  if (select count(*) from public.sy_pair) >= 1000 then return '{"err":"busy"}'; end if;
  insert into public.sy_pair values (p, b, now() + interval '10 minutes') on conflict (id) do nothing;
  return '{"ok":true}';
end $$;

create function public.sy_pair_get(p text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r text;
begin
  delete from public.sy_pair where id = p and exp >= now() returning blob into r;
  return case when r is null then '{"err":"none"}'::jsonb else jsonb_build_object('blob', r) end;
end $$;

revoke all on function public.sy_ok(text,text), public.sy_open(text,text), public.sy_pull(text,text,bigint), public.sy_push(text,text,text,int,text,boolean), public.sy_drop(text,text), public.sy_pair_put(text,text), public.sy_pair_get(text) from public, anon, authenticated;
grant execute on function public.sy_open(text,text), public.sy_pull(text,text,bigint), public.sy_push(text,text,text,int,text,boolean), public.sy_drop(text,text), public.sy_pair_put(text,text), public.sy_pair_get(text) to anon;
