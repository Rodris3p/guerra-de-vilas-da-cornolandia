-- Guerra de Vilas da Cornolândia | migration inicial. Rode uma única vez no SQL Editor.
begin;
create table public.villages (
  name text primary key check (name in ('Dabrucs','ritter','coxinha','vini','varinat','tutu')),
  gold bigint not null default 200 check (gold >= 0),
  trophies bigint not null default 0 check (trophies >= 0),
  tower integer not null default 1 check (tower >= 1),
  wall integer not null default 1 check (wall >= 1),
  mine integer not null default 1 check (mine >= 1),
  barracks integer not null default 1 check (barracks >= 1),
  pending_mine bigint not null default 0 check (pending_mine >= 0),
  mine_clock timestamptz not null default now()
);
insert into public.villages(name) values ('Dabrucs'),('ritter'),('coxinha'),('vini'),('varinat'),('tutu');

-- IDs de autenticação são privados, atribuídos pelo administrador após criar as seis contas.
create table public.player_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null unique references public.villages(name)
);
create table public.battles (
  id bigint generated always as identity primary key,
  attacker text not null references public.villages(name),
  defender text not null references public.villages(name),
  giants integer not null check (giants >= 0),
  archers integer not null check (archers >= 0),
  thieves integer not null check (thieves >= 0),
  stars integer not null check (stars between 0 and 3),
  loot bigint not null check (loot >= 0),
  force numeric not null check (force >= 0),
  defense numeric not null check (defense > 0),
  created_at timestamptz not null default now(),
  check (attacker <> defender)
);

alter table public.villages enable row level security;
alter table public.battles enable row level security;
alter table public.player_links enable row level security;
revoke all on table public.villages, public.battles, public.player_links from public, anon, authenticated;
grant select on public.villages, public.battles to authenticated;

create function public.current_player() returns text
language sql stable security definer set search_path = ''
as $$ select name from public.player_links where user_id = auth.uid() $$;

create policy game_members_view_villages on public.villages for select to authenticated
using (public.current_player() is not null);
create policy game_members_view_battles on public.battles for select to authenticated
using (public.current_player() is not null);
-- Não há políticas INSERT/UPDATE/DELETE; cliente não pode alterar tabelas.
-- player_links também não possui nenhuma política para o cliente.

create function public.game_state() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare player text := public.current_player();
begin
  if player is null then raise exception 'Sua conta não tem uma vila.'; end if;
  return jsonb_build_object(
    'me',player,
    'players',(select coalesce(jsonb_agg(to_jsonb(v) order by v.name),'[]'::jsonb) from public.villages v),
    'history',(select coalesce(jsonb_agg(to_jsonb(b) order by b.id desc),'[]'::jsonb) from (select * from public.battles order by id desc limit 100) b));
end $$;

-- Helper privado: acumula minutos completos, limitado a 12 horas de produção.
-- Chamado somente depois de identificar e bloquear a vila.
create function public.settle_mine(player text) returns void
language plpgsql security definer set search_path = ''
as $$
declare v public.villages%rowtype; minutes bigint;
begin
  select * into strict v from public.villages where name=player for update;
  minutes := greatest(0, floor(extract(epoch from (clock_timestamp()-v.mine_clock))/60)::bigint);
  update public.villages
     set pending_mine=least(v.mine::bigint*1440, v.pending_mine+least(minutes,720)*v.mine::bigint*2),
         mine_clock=v.mine_clock+minutes*interval '1 minute'
   where name=player;
end $$;

create function public.collect_mine() returns bigint
language plpgsql security definer set search_path = ''
as $$
declare player text := public.current_player(); amount bigint;
begin
  if player is null then raise exception 'Sua conta não tem uma vila.'; end if;
  perform public.settle_mine(player);
  select pending_mine into strict amount from public.villages where name=player;
  update public.villages set gold=gold+amount, pending_mine=0 where name=player;
  return amount;
end $$;

create function public.upgrade_building(building text) returns integer
language plpgsql security definer set search_path = ''
as $$
declare player text := public.current_player(); v public.villages%rowtype; lvl integer; price bigint;
begin
  if player is null then raise exception 'Sua conta não tem uma vila.'; end if;
  if building is null or building not in ('tower','wall','mine','barracks') then raise exception 'Construção inválida.'; end if;
  select * into strict v from public.villages where name=player for update;
  lvl := case building when 'tower' then v.tower when 'wall' then v.wall when 'mine' then v.mine when 'barracks' then v.barracks end;
  price := lvl::bigint*100;
  if v.gold < price then raise exception 'Ouro insuficiente.'; end if;
  if building='mine' then perform public.settle_mine(player); end if;
  update public.villages set
    gold=gold-price,
    tower=tower+(case when building='tower' then 1 else 0 end),
    wall=wall+(case when building='wall' then 1 else 0 end),
    mine=mine+(case when building='mine' then 1 else 0 end),
    barracks=barracks+(case when building='barracks' then 1 else 0 end)
    where name=player;
  return lvl+1;
end $$;

create function public.launch_attack(enemy_name text, giants integer, archers integer, thieves integer) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  player text := public.current_player();
  a public.villages%rowtype;
  d public.villages%rowtype;
  f numeric; def numeric; ratio numeric; s integer; stolen bigint;
  battle public.battles%rowtype;
begin
  if player is null then raise exception 'Sua conta não tem uma vila.'; end if;
  if enemy_name is null or enemy_name=player then raise exception 'Não é possível atacar sua própria vila.'; end if;
  if giants is null or archers is null or thieves is null or giants<0 or archers<0 or thieves<0 then raise exception 'Tropas inválidas.'; end if;
  -- Ordem fixa de bloqueios para evitar deadlock entre ataques simultâneos.
  perform name from public.villages where name in (player,enemy_name) order by name for update;
  select * into a from public.villages where name=player;
  select * into d from public.villages where name=enemy_name;
  if d.name is null then raise exception 'Vila inimiga inexistente.'; end if;
  if a.gold<30 then raise exception 'Ouro insuficiente para atacar.'; end if;
  if giants::bigint*2+archers::bigint+thieves::bigint not between 1 and (8+a.barracks::bigint*2) then raise exception 'Exército excede a capacidade ou está vazio.'; end if;
  f := (giants*(4+d.wall*0.5)+archers*(2+d.tower*0.3)+thieves)*(0.8+random()::numeric*0.4);
  def := 12+d.tower::numeric*5+d.wall::numeric*4;
  ratio := f/def;
  s := case when ratio>=1.4 then 3 when ratio>=1.0 then 2 when ratio>=0.6 then 1 else 0 end;
  stolen := case when s=0 then 0 else least(d.gold, floor(d.gold::numeric*(s*5+thieves::numeric*2)/100))::bigint end;
  update public.villages set gold=gold-30+stolen,trophies=trophies+10*s where name=player;
  update public.villages set gold=gold-stolen,trophies=trophies+(case when s=0 then 10 else 0 end) where name=enemy_name;
  insert into public.battles(attacker,defender,giants,archers,thieves,stars,loot,force,defense)
    values(player,enemy_name,giants,archers,thieves,s,stolen,round(f,3),def)
    returning * into battle;
  return to_jsonb(battle);
end $$;

-- SECURITY DEFINER: somente RPCs explicitamente autorizadas são executáveis.
revoke all on function public.current_player() from public,anon,authenticated;
revoke all on function public.game_state() from public,anon,authenticated;
revoke all on function public.settle_mine(text) from public,anon,authenticated;
revoke all on function public.collect_mine() from public,anon,authenticated;
revoke all on function public.upgrade_building(text) from public,anon,authenticated;
revoke all on function public.launch_attack(text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.current_player(), public.game_state(), public.collect_mine(), public.upgrade_building(text), public.launch_attack(text,integer,integer,integer) to authenticated;

-- Eventos Realtime sujeitos à mesma RLS.
do $$
begin
  if not exists(select 1 from pg_publication where pubname='supabase_realtime') then
    execute 'create publication supabase_realtime';
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='villages') then
    alter publication supabase_realtime add table public.villages;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='battles') then
    alter publication supabase_realtime add table public.battles;
  end if;
end $$;
commit;
