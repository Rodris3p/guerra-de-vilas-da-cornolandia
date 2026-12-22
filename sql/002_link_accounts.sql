-- 1. Crie as seis contas em Authentication > Users > Add user (auto-confirmar).
--    Endereços: dabrucs@cornolandia.example, ritter@cornolandia.example,
--    coxinha@cornolandia.example, vini@cornolandia.example,
--    varinat@cornolandia.example, tutu@cornolandia.example.
-- 2. Desabilite o cadastro público de novos usuários.
-- 3. Execute este arquivo. Não há senhas no SQL ou no repositório.
begin;
insert into public.player_links(user_id,name)
select u.id,v.name from public.villages v
join auth.users u on lower(u.email)=lower(v.name)||'@cornolandia.example'
on conflict do nothing;
do $$ begin
  if (select count(*) from public.player_links)<>6 then
    raise exception 'Crie e confirme todas as seis contas antes de executar este SQL.';
  end if;
end $$;
commit;
select name from public.player_links order by name;
