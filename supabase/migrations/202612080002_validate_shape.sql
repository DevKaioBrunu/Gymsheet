-- Reforça a validação estrutural inclusive em chamadas diretas a RPC.
create or replace function public.validate_draft(data jsonb,strict_mode boolean default false) returns void language plpgsql set search_path = '' as $$
declare d jsonb; e jsonb; ids text[]:='{}'; dids text[]:='{}';
begin
 if jsonb_typeof(data->'title') is distinct from 'string' or exists(select 1 from unnest(array['objective','level','startDate','endDate','notes']) k where jsonb_typeof(data->k) is distinct from 'string') then raise exception 'Campos gerais da ficha inválidos'; end if;
 if jsonb_typeof(data)<>'object' or coalesce(length(trim(data->>'title')),0) not between 2 and 120 or jsonb_typeof(data->'divisions') is distinct from 'array' or jsonb_array_length(data->'divisions') not between 1 and 20 then raise exception 'Informe título e ao menos uma divisão (máximo 20).'; end if;
 if nullif(data->>'startDate','') is not null and nullif(data->>'endDate','') is not null and (data->>'endDate')::date < (data->>'startDate')::date then raise exception 'Vigência final anterior à inicial'; end if;
 for d in select * from jsonb_array_elements(data->'divisions') loop
 if d->>'id' is null then raise exception 'Identificador da divisão obrigatório'; end if;
 if jsonb_typeof(d->'name') is distinct from 'string' then raise exception 'Nome da divisão inválido'; end if;
 perform (d->>'id')::uuid;
 if d->>'id'=any(dids) then raise exception 'Divisão duplicada'; end if; dids:=array_append(dids,d->>'id');
 if coalesce(length(trim(d->>'name')),0) not between 1 and 100 or jsonb_typeof(d->'exercises') is distinct from 'array' or jsonb_array_length(d->'exercises')>80 then raise exception 'Confira nome e exercícios da divisão'; end if;
 if strict_mode and jsonb_array_length(d->'exercises')=0 then raise exception 'Inclua exercícios na divisão %', d->>'name'; end if;
 if jsonb_typeof(d->'days') is distinct from 'array' or exists(select 1 from jsonb_array_elements_text(d->'days') x where x::int not between 0 and 6) then raise exception 'Dias inválidos'; end if;
 for e in select * from jsonb_array_elements(d->'exercises') loop
 if e->>'id' is null then raise exception 'Identificador da prescrição obrigatório'; end if;
 if jsonb_typeof(e->'name') is distinct from 'string' or jsonb_typeof(e->'notes') is distinct from 'string' or exists(select 1 from unnest(array['sets','repsMin','repsMax','seconds','rest']) k where jsonb_typeof(e->k) is distinct from 'number') or jsonb_typeof(e->'load') is null or jsonb_typeof(e->'load') not in ('number','null') then raise exception 'Campos da prescrição inválidos'; end if;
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
