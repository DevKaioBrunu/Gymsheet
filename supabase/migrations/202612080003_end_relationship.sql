-- Encerrar um vínculo não pode prender o aluno a uma sessão impossível de concluir.
create or replace function public.update_relationship(p_id uuid,p_name text,p_objective text,p_level text,p_end boolean default false) returns void language plpgsql security definer set search_path = '' as $$
begin
 if not public.owns_relationship(p_id) then raise exception 'Acesso negado'; end if;
 if length(trim(p_name)) not between 2 and 100 then raise exception 'Nome inválido'; end if;
 update public.relationships set display_name=trim(p_name),objective=left(p_objective,500),level=left(p_level,50),status=case when p_end then 'ended' else status end,ended_at=case when p_end then now() else ended_at end where id=p_id;
 if p_end then
 update public.invitations set status='revoked' where relationship_id=p_id and status='pending';
 update public.sessions set status='completed',completed_at=now(),rest_ends_at=null where relationship_id=p_id and status='in_progress';
 end if;
end $$;
