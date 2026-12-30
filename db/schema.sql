-- Safe to run more than once.

-- Current version of every resource.
-- content holds the FHIR JSON without "id" and "meta": those come from the
-- id, version and last_updated columns, so the two can never disagree.
create table if not exists resources (
  id            uuid primary key default uuidv7(),
  resource_type text not null,
  patient_id    uuid references resources (id),
  content       jsonb not null,
  version       integer not null default 1,
  last_updated  timestamptz not null default now(),

  constraint resource_type_in_scope check (
    resource_type in ('Patient', 'Condition', 'Observation', 'MedicationRequest', 'Provenance')
  ),
  constraint content_matches_type check (content ->> 'resourceType' is not distinct from resource_type),
  -- A Patient has no patient_id. Everything else must have one.
  constraint patient_id_matches_type check ((resource_type = 'Patient') = (patient_id is null)),
  -- Stops a fact about one patient being filed under another.
  constraint subject_matches_patient check (
    resource_type in ('Patient', 'Provenance')
    or patient_id is null
    or content #>> '{subject,reference}' is not distinct from 'Patient/' || patient_id
  )
);

create index if not exists resources_patient_type_idx on resources (patient_id, resource_type);

-- Every replaced or deleted version. No foreign key, so history outlives a delete.
create table if not exists resource_history (
  resource_id   uuid not null,
  resource_type text not null,
  patient_id    uuid,
  content       jsonb not null,
  version       integer not null,
  last_updated  timestamptz not null,
  archived_at   timestamptz not null default now(),
  primary key (resource_id, version)
);

-- The database does the archiving, so no code path can forget it.
create or replace function archive_resource() returns trigger language plpgsql as $$
begin
  insert into resource_history (resource_id, resource_type, patient_id, content, version, last_updated)
  values (old.id, old.resource_type, old.patient_id, old.content, old.version, old.last_updated);
  if tg_op = 'DELETE' then
    return old;
  end if;
  new.id := old.id;
  new.version := old.version + 1;
  new.last_updated := now();
  return new;
end $$;

create or replace trigger archive_resource before update or delete on resources
  for each row execute function archive_resource();

create or replace function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% on % is refused: history is read-only', tg_op, tg_table_name;
end $$;

create or replace trigger history_is_read_only before update or delete or truncate on resource_history
  for each statement execute function refuse_change();

-- TRUNCATE skips row triggers, so it would lose versions without archiving them.
create or replace trigger resources_no_truncate before truncate on resources
  for each statement execute function refuse_change();
