create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.profiles (
 id uuid primary key references auth.users on delete cascade,
 name text not null check (length(name) between 1 and 100),
 role text not null default 'student' check(role in ('teacher','student')),
 created_at timestamptz not null default now()
);
create function public.on_signup() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 insert into public.profiles(id,name) values(new.id, left(coalesce(nullif(new.raw_user_meta_data->>'name',''),'Aluno'),100));
 return new;
end $$;
create trigger profile_on_signup after insert on auth.users for each row execute function public.on_signup();
create table private.students (
 id uuid primary key default gen_random_uuid(),
 cpf text not null unique check(cpf ~ '^\d{11}$'),
 account_id uuid unique references public.profiles(id),
 created_at timestamptz not null default now()
);
create table public.relationships (
 id uuid primary key default gen_random_uuid(),
 teacher_id uuid not null references public.profiles(id),
 student_id uuid not null references private.students(id),
 display_name text not null check(length(display_name) between 2 and 100),
 objective text not null default '', level text not null default 'Iniciante',
 status text not null default 'pending' check(status in ('pending','active','ended')),
 created_at timestamptz not null default now(), ended_at timestamptz,
 unique(teacher_id,student_id)
);
create table public.invitations (
 id uuid primary key default gen_random_uuid(),
 relationship_id uuid not null references public.relationships(id),
 status text not null default 'pending' check(status in ('pending','accepted','revoked')),
 expires_at timestamptz not null default now() + interval '72 hours',
 created_at timestamptz not null default now(), accepted_at timestamptz
);
create unique index invitation_one_pending on public.invitations(relationship_id) where status='pending';
create table private.invitation_secrets (
 invitation_id uuid primary key references public.invitations(id) on delete cascade,
 email text not null, token_hash text unique
);
create table public.exercises (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid references public.profiles(id),
 name text not null check(length(name) between 2 and 120),
 muscle text not null, secondary_muscles text not null default '', equipment text not null,
 instructions text not null default '', media_url text,
 archived boolean not null default false, created_at timestamptz not null default now(),
 check(media_url is null or media_url ~ '^https://')
);
create index exercise_search on public.exercises using gin(to_tsvector('portuguese',name || ' ' || muscle));
create table public.plans (
 id uuid primary key default gen_random_uuid(), teacher_id uuid not null references public.profiles(id),
 relationship_id uuid references public.relationships(id), is_template boolean not null default false,
 draft jsonb not null, revision integer not null default 1, published_version_id uuid,
 archived boolean not null default false, updated_at timestamptz not null default now(),
 check ((is_template and relationship_id is null) or (not is_template and relationship_id is not null))
);
create table public.plan_versions (
 id uuid primary key default gen_random_uuid(), plan_id uuid not null references public.plans(id),
 number integer not null, snapshot jsonb not null, published_at timestamptz not null default now(),
 unique(plan_id,number)
);
alter table public.plans add constraint plan_current_version foreign key(published_version_id) references public.plan_versions(id);
create table public.sessions (
 id uuid primary key default gen_random_uuid(), relationship_id uuid not null references public.relationships(id),
 student_account_id uuid not null references public.profiles(id),
 version_id uuid not null references public.plan_versions(id), division_id uuid not null,
 status text not null default 'in_progress' check(status in ('in_progress','completed')),
 started_at timestamptz not null default now(), completed_at timestamptz, rest_ends_at timestamptz
);
create unique index one_running_session on public.sessions(student_account_id) where status='in_progress';
create table public.set_logs (
 id uuid primary key default gen_random_uuid(), session_id uuid not null references public.sessions(id),
 prescription_id uuid not null, set_number integer not null check(set_number between 1 and 20),
 status text not null check(status in ('done','skipped')), reps integer check(reps between 0 and 1000),
 load numeric(7,2) check(load between 0 and 10000), seconds integer check(seconds between 0 and 86400),
 updated_at timestamptz not null default now(), unique(session_id,prescription_id,set_number)
);
create index rel_teacher on public.relationships(teacher_id);
create index sessions_rel on public.sessions(relationship_id,started_at desc);
create index versions_plan on public.plan_versions(plan_id);
create index plans_rel on public.plans(relationship_id);

create function public.is_teacher() returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.profiles where id=auth.uid() and role='teacher');
$$;
create function public.can_read_relationship(rid uuid) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.relationships r join private.students s on s.id=r.student_id where r.id=rid and (r.teacher_id=auth.uid() or (s.account_id=auth.uid() and r.status in ('active','ended'))));
$$;
create function public.owns_relationship(rid uuid) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.relationships where id=rid and teacher_id=auth.uid() and status<>'ended');
$$;
create function public.student_active(rid uuid) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.relationships r join private.students s on s.id=r.student_id where r.id=rid and s.account_id=auth.uid() and r.status='active');
$$;

alter table public.profiles enable row level security;
alter table public.relationships enable row level security;
alter table public.invitations enable row level security;
alter table public.exercises enable row level security;
alter table public.plans enable row level security;
alter table public.plan_versions enable row level security;
alter table public.sessions enable row level security;
alter table public.set_logs enable row level security;
alter table private.students enable row level security;
alter table private.invitation_secrets enable row level security;
create policy profile_read on public.profiles for select to authenticated using(id=auth.uid() or exists(select 1 from public.relationships r where r.teacher_id=profiles.id and public.can_read_relationship(r.id)));
create policy rel_read on public.relationships for select to authenticated using(public.can_read_relationship(id));
create policy invite_read on public.invitations for select to authenticated using(exists(select 1 from public.relationships r where r.id=relationship_id and r.teacher_id=auth.uid()));
create policy exercise_read on public.exercises for select to authenticated using(owner_id is null or owner_id=auth.uid());
create policy plan_read on public.plans for select to authenticated using(teacher_id=auth.uid());
create policy version_read on public.plan_versions for select to authenticated using(exists(select 1 from public.plans p where p.id=plan_id and (p.teacher_id=auth.uid() or (not p.archived and public.student_active(p.relationship_id)) or exists(select 1 from public.sessions s where s.version_id=plan_versions.id and s.student_account_id=auth.uid()))));
create policy session_read on public.sessions for select to authenticated using(student_account_id=auth.uid() or exists(select 1 from public.relationships r where r.id=relationship_id and r.teacher_id=auth.uid()));
create policy logs_read on public.set_logs for select to authenticated using(exists(select 1 from public.sessions s where s.id=session_id));
-- Toda escrita passa por funções limitadas, sem grants de DML ao cliente.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.profiles,public.relationships,public.invitations,public.exercises,public.plans,public.plan_versions,public.sessions,public.set_logs to authenticated;

create function public.cpf_valid(input text) returns boolean language plpgsql immutable set search_path = '' as $$
declare c text := regexp_replace(input,'\D','','g'); total int; digit int; n int; j int;
begin
 if length(c)<>11 or c=repeat(substr(c,1,1),11) then return false; end if;
 for n in 9..10 loop
 total:=0;
 for j in 1..n loop total:=total+substr(c,j,1)::int*(n+2-j); end loop;
 digit:=(total*10)%11; if digit=10 then digit:=0; end if;
 if digit<>substr(c,n+1,1)::int then return false; end if;
 end loop; return true;
end $$;
create function public.register_student(p_name text,p_cpf text,p_email text,p_objective text default '',p_level text default 'Iniciante') returns uuid language plpgsql security definer set search_path = '' as $$
declare sid uuid; rid uuid; iid uuid;
begin
 if not public.is_teacher() then raise exception 'Acesso negado'; end if;
 if not public.cpf_valid(p_cpf) then raise exception 'CPF inválido'; end if;
 if length(trim(p_name)) not between 2 and 100 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'Confira nome e e-mail'; end if;
 insert into private.students(cpf) values(regexp_replace(p_cpf,'\D','','g')) on conflict(cpf) do update set cpf=excluded.cpf returning id into sid;
 insert into public.relationships(teacher_id,student_id,display_name,objective,level) values(auth.uid(),sid,trim(p_name),left(p_objective,500),left(p_level,50)) on conflict(teacher_id,student_id) do nothing returning id into rid;
 if rid is null then
 select id into rid from public.relationships where teacher_id=auth.uid() and student_id=sid;
 if exists(select 1 from public.relationships where id=rid and status='ended') then
 update public.relationships set status='pending',ended_at=null,display_name=trim(p_name),objective=left(p_objective,500),level=left(p_level,50) where id=rid;
 else return rid; end if;
 end if;
 insert into public.invitations(relationship_id) values(rid) returning id into iid;
 insert into private.invitation_secrets(invitation_id,email) values(iid,lower(trim(p_email)));
 return rid;
end $$;
create function public.invitation_action(p_id uuid,p_action text) returns void language plpgsql security definer set search_path = '' as $$
begin
 if not exists(select 1 from public.invitations i join public.relationships r on r.id=i.relationship_id where i.id=p_id and r.teacher_id=auth.uid() and r.status='pending') then raise exception 'Convite indisponível'; end if;
 if p_action='revoke' then update public.invitations set status='revoked' where id=p_id and status='pending';
 elsif p_action='resend' then update public.invitations set status='pending',expires_at=now()+interval '72 hours' where id=p_id and status<>'accepted';
 else raise exception 'Ação inválida'; end if;
end $$;
-- A função de entrega é exclusiva do servidor. Nunca retorna e-mail/token ao professor.
create function public.invitation_delivery(p_id uuid,p_teacher uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare token text; destination text; rid uuid;
begin
 select i.relationship_id,coalesce(u.email,x.email) into rid,destination from public.invitations i join public.relationships r on r.id=i.relationship_id join private.students s on s.id=r.student_id join private.invitation_secrets x on x.invitation_id=i.id left join auth.users u on u.id=s.account_id where i.id=p_id and r.teacher_id=p_teacher and r.status='pending' and i.status='pending' and i.expires_at>now() for update of i;
 if rid is null then return null; end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 update private.invitation_secrets set token_hash=encode(extensions.digest(token,'sha256'),'hex') where invitation_id=p_id;
 return jsonb_build_object('email',destination,'token',token);
end $$;
create function public.accept_invitation(p_token text) returns uuid language plpgsql security definer set search_path = '' as $$
declare inv public.invitations; sid uuid; aid uuid; expected text; actual text; rid uuid;
begin
 select i.* into inv from public.invitations i join private.invitation_secrets x on x.invitation_id=i.id where x.token_hash=encode(extensions.digest(p_token,'sha256'),'hex') for update of i;
 if inv.id is null or inv.status<>'pending' or inv.expires_at<=now() then raise exception 'Convite inválido ou indisponível'; end if;
 select email into actual from auth.users where id=auth.uid() and email_confirmed_at is not null;
 if actual is null then raise exception 'Entre com uma conta de e-mail verificado'; end if;
 select r.student_id into sid from public.relationships r where r.id=inv.relationship_id and r.status='pending' for update;
 if sid is null then raise exception 'Convite indisponível'; end if;
 select account_id into aid from private.students where id=sid for update;
 select email into expected from private.invitation_secrets where invitation_id=inv.id;
 if (aid is not null and aid<>auth.uid()) or (aid is null and lower(actual)<>lower(expected)) then raise exception 'Use a conta verificada que recebeu o convite'; end if;
 if not exists(select 1 from public.profiles where id=auth.uid() and role='student') then raise exception 'Este convite requer uma conta de aluno'; end if;
 update private.students set account_id=auth.uid() where id=sid;
 update public.relationships set status='active' where id=inv.relationship_id;
 update public.invitations set status='accepted',accepted_at=now() where id=inv.id;
 return inv.relationship_id;
end $$;
create function public.update_relationship(p_id uuid,p_name text,p_objective text,p_level text,p_end boolean default false) returns void language plpgsql security definer set search_path = '' as $$
begin
 if not public.owns_relationship(p_id) then raise exception 'Acesso negado'; end if;
 if length(trim(p_name)) not between 2 and 100 then raise exception 'Nome inválido'; end if;
 update public.relationships set display_name=trim(p_name),objective=left(p_objective,500),level=left(p_level,50),status=case when p_end then 'ended' else status end,ended_at=case when p_end then now() else ended_at end where id=p_id;
 if p_end then update public.invitations set status='revoked' where relationship_id=p_id and status='pending'; end if;
end $$;
create function public.update_profile(p_name text) returns void language plpgsql security definer set search_path = '' as $$
begin
 if length(trim(p_name)) not between 2 and 100 then raise exception 'Nome inválido'; end if;
 update public.profiles set name=trim(p_name) where id=auth.uid();
end $$;

create function public.exercise_used(eid uuid) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.plans p, lateral jsonb_array_elements(p.draft->'divisions') d,lateral jsonb_array_elements(d->'exercises') e where e->>'exerciseId'=eid::text) or exists(select 1 from public.plan_versions v,lateral jsonb_array_elements(v.snapshot->'divisions') d,lateral jsonb_array_elements(d->'exercises') e where e->>'exerciseId'=eid::text);
$$;
create function public.save_exercise(p_id uuid,p_data jsonb) returns uuid language plpgsql security definer set search_path = '' as $$
declare eid uuid;
begin
 if not public.is_teacher() then raise exception 'Acesso negado'; end if;
 if length(trim(p_data->>'name')) not between 2 and 120 or coalesce(p_data->>'muscle','')='' or coalesce(p_data->>'equipment','')='' then raise exception 'Preencha nome, grupo muscular e equipamento'; end if;
 if p_id is not null and not exists(select 1 from public.exercises where id=p_id and owner_id=auth.uid()) then raise exception 'Exercício indisponível'; end if;
 insert into public.exercises(id,owner_id,name,muscle,secondary_muscles,equipment,instructions,media_url) values(coalesce(p_id,gen_random_uuid()),auth.uid(),p_data->>'name',p_data->>'muscle',coalesce(p_data->>'secondaryMuscles',''),p_data->>'equipment',coalesce(p_data->>'instructions',''),nullif(p_data->>'mediaUrl','')) on conflict(id) do update set name=excluded.name,muscle=excluded.muscle,secondary_muscles=excluded.secondary_muscles,equipment=excluded.equipment,instructions=excluded.instructions,media_url=excluded.media_url returning id into eid;
 return eid;
end $$;
create function public.remove_exercise(p_id uuid,p_delete boolean default false) returns void language plpgsql security definer set search_path = '' as $$
begin
 -- Mesmo lock das operações de prescrição evita excluir um item durante referência concorrente.
 perform pg_advisory_xact_lock(820140);
 if not exists(select 1 from public.exercises where id=p_id and owner_id=auth.uid()) then raise exception 'Acesso negado'; end if;
 if p_delete then
 if public.exercise_used(p_id) then raise exception 'Exercício em uso. Arquive para preservar o histórico.'; end if;
 delete from public.exercises where id=p_id;
 else update public.exercises set archived=true where id=p_id; end if;
end $$;

create function public.validate_draft(data jsonb,strict_mode boolean default false) returns void language plpgsql set search_path = '' as $$
declare d jsonb; e jsonb; ids text[]:='{}'; dids text[]:='{}';
begin
 if jsonb_typeof(data)<>'object' or coalesce(length(trim(data->>'title')),0) not between 2 and 120 or jsonb_typeof(data->'divisions') is distinct from 'array' or jsonb_array_length(data->'divisions') not between 1 and 20 then raise exception 'Informe título e ao menos uma divisão (máximo 20).'; end if;
 if nullif(data->>'startDate','') is not null and nullif(data->>'endDate','') is not null and (data->>'endDate')::date < (data->>'startDate')::date then raise exception 'Vigência final anterior à inicial'; end if;
 for d in select * from jsonb_array_elements(data->'divisions') loop
 if d->>'id' is null then raise exception 'Identificador da divisão obrigatório'; end if;
 perform (d->>'id')::uuid;
 if d->>'id'=any(dids) then raise exception 'Divisão duplicada'; end if; dids:=array_append(dids,d->>'id');
 if coalesce(length(trim(d->>'name')),0) not between 1 and 100 or jsonb_typeof(d->'exercises') is distinct from 'array' or jsonb_array_length(d->'exercises')>80 then raise exception 'Confira nome e exercícios da divisão'; end if;
 if strict_mode and jsonb_array_length(d->'exercises')=0 then raise exception 'Inclua exercícios na divisão %', d->>'name'; end if;
 if jsonb_typeof(d->'days') is distinct from 'array' or exists(select 1 from jsonb_array_elements_text(d->'days') x where x::int not between 0 and 6) then raise exception 'Dias inválidos'; end if;
 for e in select * from jsonb_array_elements(d->'exercises') loop
 if e->>'id' is null then raise exception 'Identificador da prescrição obrigatório'; end if;
 perform (e->>'id')::uuid;
 if e->>'id'=any(ids) then raise exception 'Prescrição duplicada'; end if; ids:=array_append(ids,e->>'id');
 if not exists(select 1 from public.exercises where id=(e->>'exerciseId')::uuid and (owner_id is null or owner_id=auth.uid())) then raise exception 'Exercício indisponível'; end if;
 if coalesce((e->>'sets')::int,0) not between 1 and 20 or coalesce(e->>'mode','') not in ('reps','time','bodyweight') or coalesce((e->>'rest')::int,-1) not between 0 and 3600 then raise exception 'Confira séries, tipo e descanso de %', e->>'name'; end if;
 if e->>'mode'='time' then
 if coalesce((e->>'seconds')::int,0) not between 1 and 86400 then raise exception 'Duração inválida em %', e->>'name'; end if;
 elsif coalesce((e->>'repsMin')::int,0) not between 1 and 1000 or coalesce((e->>'repsMax')::int,0) < (e->>'repsMin')::int or (e->>'repsMax')::int>1000 then raise exception 'Repetições inválidas em %', e->>'name'; end if;
 if nullif(e->>'load','') is not null and (e->>'load')::numeric not between 0 and 10000 then raise exception 'Carga inválida'; end if;
 end loop; end loop;
end $$;
create function public.save_plan(p_id uuid,p_relationship uuid,p_template boolean,p_draft jsonb,p_revision int default 0) returns public.plans language plpgsql security definer set search_path = '' as $$
declare result public.plans;
begin
 perform pg_advisory_xact_lock(820140);
 if not public.is_teacher() or (not p_template and not public.owns_relationship(p_relationship)) then raise exception 'Acesso negado'; end if;
 perform public.validate_draft(p_draft,false);
 if p_id is null then
 insert into public.plans(teacher_id,relationship_id,is_template,draft) values(auth.uid(),case when p_template then null else p_relationship end,p_template,p_draft) returning * into result;
 else
 update public.plans set draft=p_draft,revision=revision+1,updated_at=now() where id=p_id and teacher_id=auth.uid() and revision=p_revision and not archived and is_template=p_template and relationship_id is not distinct from (case when p_template then null else p_relationship end) returning * into result;
 if result.id is null then raise exception 'A ficha mudou em outra janela ou está indisponível. Reabra antes de salvar.'; end if;
 end if; return result;
end $$;
create function public.publish_plan(p_id uuid,p_revision int) returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.plans; vid uuid; snap jsonb; divs jsonb:='[]'; d jsonb; es jsonb; e jsonb; ex public.exercises;
begin
 perform pg_advisory_xact_lock(820140);
 select * into p from public.plans where id=p_id and teacher_id=auth.uid() and not archived and not is_template for update;
 if p.id is null or not public.owns_relationship(p.relationship_id) then raise exception 'Ficha indisponível'; end if;
 if p.revision<>p_revision then raise exception 'Salve e reabra a versão atual antes de publicar'; end if;
 perform public.validate_draft(p.draft,true);
 -- Repetir publicação sem alterar rascunho é idempotente.
 if exists(select 1 from public.plan_versions where id=p.published_version_id and snapshot->>'draftRevision'=p.revision::text) then return p.published_version_id; end if;
 for d in select * from jsonb_array_elements(p.draft->'divisions') loop
 es:='[]';
 for e in select * from jsonb_array_elements(d->'exercises') loop
 select * into ex from public.exercises where id=(e->>'exerciseId')::uuid;
 es:=es || jsonb_build_array(e || jsonb_build_object('name',ex.name,'instructions',ex.instructions,'equipment',ex.equipment,'muscle',ex.muscle,'mediaUrl',ex.media_url));
 end loop;
 divs:=divs || jsonb_build_array(d || jsonb_build_object('exercises',es));
 end loop;
 snap:=p.draft || jsonb_build_object('divisions',divs,'draftRevision',p.revision);
 insert into public.plan_versions(plan_id,number,snapshot) values(p.id,coalesce((select max(number)+1 from public.plan_versions where plan_id=p.id),1),snap) returning id into vid;
 update public.plans set published_version_id=vid,updated_at=now() where id=p.id;
 return vid;
end $$;
create function public.archive_plan(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
 update public.plans set archived=true where id=p_id and teacher_id=auth.uid();
 if not found then raise exception 'Ficha indisponível'; end if;
end $$;
create function public.student_plans() returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'relationship_id',p.relationship_id,'version_id',v.id,'number',v.number,'snapshot',v.snapshot,'teacher_name',pr.name)),'[]') from public.plans p join public.plan_versions v on v.id=p.published_version_id join public.profiles pr on pr.id=p.teacher_id where not p.archived and public.student_active(p.relationship_id);
$$;
create function public.start_session(p_plan uuid,p_division uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.plans; sid uuid; snap jsonb;
begin
 perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
 select id into sid from public.sessions where student_account_id=auth.uid() and status='in_progress';
 if sid is not null then return sid; end if;
 select * into p from public.plans where id=p_plan and not archived and public.student_active(relationship_id) for share;
 select snapshot into snap from public.plan_versions where id=p.published_version_id;
 if p.id is null or not exists(select 1 from jsonb_array_elements(snap->'divisions') d where d->>'id'=p_division::text) then raise exception 'Treino indisponível'; end if;
 if nullif(snap->>'startDate','') is not null and (snap->>'startDate')::date>current_date or nullif(snap->>'endDate','') is not null and (snap->>'endDate')::date<current_date then raise exception 'Ficha fora da vigência'; end if;
 insert into public.sessions(relationship_id,student_account_id,version_id,division_id) values(p.relationship_id,auth.uid(),p.published_version_id,p_division) returning id into sid;
 return sid;
end $$;
create function public.record_set(p_session uuid,p_prescription uuid,p_number int,p_status text,p_reps int default null,p_load numeric default null,p_seconds int default null) returns void language plpgsql security definer set search_path = '' as $$
declare s public.sessions; ex jsonb;
begin
 select * into s from public.sessions where id=p_session and student_account_id=auth.uid() and status='in_progress' for update;
 if s.id is null or not public.student_active(s.relationship_id) then raise exception 'Sessão indisponível'; end if;
 select e into ex from public.plan_versions v,lateral jsonb_array_elements(v.snapshot->'divisions') d,lateral jsonb_array_elements(d->'exercises') e where v.id=s.version_id and d->>'id'=s.division_id::text and e->>'id'=p_prescription::text;
 if ex is null or p_number not between 1 and (ex->>'sets')::int or p_status not in ('done','skipped') then raise exception 'Série inválida'; end if;
 if p_status='done' and ((ex->>'mode'='time' and (p_seconds is null or p_seconds<1)) or (ex->>'mode'<>'time' and (p_reps is null or p_reps<1)) or (ex->>'mode'='reps' and p_load is null)) then raise exception 'Informe o valor realizado'; end if;
 insert into public.set_logs(session_id,prescription_id,set_number,status,reps,load,seconds) values(s.id,p_prescription,p_number,p_status,p_reps,p_load,p_seconds) on conflict(session_id,prescription_id,set_number) do update set status=excluded.status,reps=excluded.reps,load=excluded.load,seconds=excluded.seconds,updated_at=now();
 update public.sessions set rest_ends_at=case when p_status='done' then now()+make_interval(secs=>(ex->>'rest')::int) else null end where id=s.id;
end $$;
create function public.end_rest(p_session uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
 update public.sessions set rest_ends_at=null where id=p_session and student_account_id=auth.uid() and status='in_progress' and public.student_active(relationship_id);
end $$;
create function public.finish_session(p_session uuid,p_confirm boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare s public.sessions; expected int; recorded int;
begin
 select * into s from public.sessions where id=p_session and student_account_id=auth.uid() for update;
 if s.id is null or not public.student_active(s.relationship_id) then raise exception 'Sessão indisponível'; end if;
 if s.status='completed' then return; end if;
 select sum((e->>'sets')::int) into expected from public.plan_versions v,lateral jsonb_array_elements(v.snapshot->'divisions') d,lateral jsonb_array_elements(d->'exercises') e where v.id=s.version_id and d->>'id'=s.division_id::text;
 select count(*) into recorded from public.set_logs where session_id=s.id;
 if recorded<expected and not p_confirm then raise exception 'Há séries pendentes. Confirme para finalizar.'; end if;
 update public.sessions set status='completed',completed_at=now(),rest_ends_at=null where id=s.id;
end $$;
-- Sem EXECUTE público implícito. Apenas operações explicitamente selecionadas.
revoke execute on all functions in schema public from public,anon,authenticated;
grant execute on function public.is_teacher(),public.can_read_relationship(uuid),public.owns_relationship(uuid),public.student_active(uuid) to authenticated;
grant execute on function public.register_student(text,text,text,text,text),public.invitation_action(uuid,text),public.accept_invitation(text),public.update_relationship(uuid,text,text,text,boolean),public.update_profile(text),public.save_exercise(uuid,jsonb),public.remove_exercise(uuid,boolean),public.save_plan(uuid,uuid,boolean,jsonb,int),public.publish_plan(uuid,int),public.archive_plan(uuid),public.student_plans(),public.start_session(uuid,uuid),public.record_set(uuid,uuid,int,text,int,numeric,int),public.end_rest(uuid),public.finish_session(uuid,boolean) to authenticated;
grant execute on function public.invitation_delivery(uuid,uuid) to service_role;
grant all on all tables in schema public to service_role;
create function public.can_read_version(vid uuid) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.plan_versions v join public.plans p on p.id=v.plan_id where v.id=vid and (p.teacher_id=auth.uid() or (not p.archived and public.student_active(p.relationship_id)) or exists(select 1 from public.sessions s where s.version_id=v.id and s.student_account_id=auth.uid())));
$$;
revoke all on function public.can_read_version(uuid) from public,anon;
grant execute on function public.can_read_version(uuid) to authenticated;
drop policy version_read on public.plan_versions;
create policy version_read on public.plan_versions for select to authenticated using(public.can_read_version(id));
create function public.find_student_by_cpf(p_cpf text) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare rid uuid;
begin
 if not public.is_teacher() or not public.cpf_valid(p_cpf) then raise exception 'Busca indisponível'; end if;
 select r.id into rid from public.relationships r join private.students s on s.id=r.student_id where r.teacher_id=auth.uid() and s.cpf=regexp_replace(p_cpf,'\D','','g');
 return rid;
end $$;
revoke all on function public.find_student_by_cpf(text) from public,anon;
grant execute on function public.find_student_by_cpf(text) to authenticated;
