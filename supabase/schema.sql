-- Punto de partida para Supabase/PostgreSQL. NO se ha ejecutado contra una base real: revisar antes de usar.
create type app_role as enum ('admin','supervisor','medico','enfermera');
create type conv_status as enum ('abierta','en_atencion','pendiente','escalada','resuelta','archivada');
create type priority as enum ('Crítico','Escalar','Normal','Resuelto');
create type ai_state as enum ('atendiendo','necesita_info','derivando','humano_solicitado','pausada','humano_activo');

create table teams (id uuid primary key default gen_random_uuid(), name text not null unique, description text, color text);
create table agents (id uuid primary key references auth.users(id), name text not null, email text unique not null, role app_role not null, available boolean default true);
create table team_members (team_id uuid references teams(id) on delete cascade, agent_id uuid references agents(id) on delete cascade, primary key (team_id, agent_id));
create table coverage_rules (team_id uuid references teams(id), agent_id uuid references agents(id), primary key (team_id, agent_id)); -- cobertura explícita entre áreas

create table patients (id uuid primary key default gen_random_uuid(), code text unique, name text not null, phone text unique, email text, city text, team_id uuid references teams(id), unidentified boolean default false);
create table patient_clinical (patient_id uuid primary key references patients(id) on delete cascade, cancer text, doctor_id uuid references agents(id), nurse_id uuid references agents(id), treatment text, last_visit timestamptz, next_visit timestamptz, next_visit_validated boolean default false); -- datos sensibles (Ley 29733)

create table conversations (id uuid primary key default gen_random_uuid(), patient_id uuid references patients(id), team_id uuid references teams(id), agent_id uuid references agents(id), channel text default 'whatsapp', status conv_status default 'abierta', priority priority default 'Normal', ai_state ai_state default 'atendiendo', created_at timestamptz default now(), last_at timestamptz default now(), resolved_at timestamptz, resolved_by uuid references agents(id), resolution_note text, prev_conversation_id uuid references conversations(id));
create table messages (id uuid primary key default gen_random_uuid(), conversation_id uuid references conversations(id) on delete cascade, type text check (type in ('patient','ai','agent','note','event','summary')), body text, author_id uuid references agents(id), wa_message_id text unique, delivery text, data jsonb, created_at timestamptz default now()); -- wa_message_id único = deduplicación
create table tags (id uuid primary key default gen_random_uuid(), name text unique not null, kind text, color text);
create table conversation_tags (conversation_id uuid references conversations(id) on delete cascade, tag_id uuid references tags(id) on delete cascade, primary key (conversation_id, tag_id));
create table notifications (id uuid primary key default gen_random_uuid(), user_id uuid references agents(id), type text, body text, conversation_id uuid references conversations(id), read boolean default false, created_at timestamptz default now());
create table activity_log (id bigserial primary key, conversation_id uuid, actor text, action text, detail text, created_at timestamptz default now());
create table quick_replies (id uuid primary key default gen_random_uuid(), title text, body text);
create table settings (key text primary key, value jsonb not null);

-- RLS: cada agente solo ve conversaciones de sus equipos (o cobertura explícita); supervisores ven todo.
alter table conversations enable row level security; alter table messages enable row level security; alter table patient_clinical enable row level security; alter table activity_log enable row level security;
create function my_role() returns app_role language sql stable as $$ select role from agents where id = auth.uid() $$;
create policy conv_read on conversations for select using (
  my_role() in ('supervisor','admin') or team_id in (select team_id from team_members where agent_id = auth.uid()) or team_id in (select team_id from coverage_rules where agent_id = auth.uid()));
create policy msg_read on messages for select using (exists (select 1 from conversations c where c.id = conversation_id));
create policy clinical_read on patient_clinical for select using (my_role() in ('medico','enfermera','supervisor') and exists (select 1 from patients p where p.id = patient_id and p.team_id in (select team_id from team_members where agent_id = auth.uid()) or my_role() = 'supervisor'));
create policy clinical_write on patient_clinical for update using (my_role() in ('medico','supervisor'));
create policy audit_read on activity_log for select using (my_role() in ('supervisor','admin'));
-- Pendiente: políticas de escritura por rol, trigger de auditoría de lecturas clínicas, cifrado en reposo y retención de datos.
