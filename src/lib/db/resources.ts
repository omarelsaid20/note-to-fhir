import type { ExtractResource, Patient, Resource, ResourceType } from '@medplum/fhirtypes';
import type { Pool, PoolClient } from 'pg';

export type Db = Pool | PoolClient;
export type Saved<T extends Resource> = T & { id: string };

interface Row {
  id: string;
  content: Resource;
  version: number;
  last_updated: Date;
}

const COLUMNS = 'id, content, version, last_updated';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Puts the id and version columns back into the FHIR JSON. */
function toFhir<T extends Resource>(row: Row): Saved<T> {
  return {
    ...row.content,
    id: row.id,
    meta: { versionId: String(row.version), lastUpdated: row.last_updated.toISOString() },
  } as Saved<T>;
}

/** Saves a new resource. The database sets its id and version, so any on the input are ignored. */
export async function insertResource<T extends Resource>(db: Db, resource: T, patientId?: string): Promise<Saved<T>> {
  const { id: _id, meta: _meta, ...content } = resource;
  const { rows } = await db.query<Row>(
    `insert into resources (resource_type, patient_id, content) values ($1, $2, $3) returning ${COLUMNS}`,
    [resource.resourceType, patientId, content],
  );
  return toFhir<T>(rows[0]!);
}

export async function getResource<K extends ResourceType>(
  db: Db,
  type: K,
  id: string,
): Promise<Saved<ExtractResource<K>> | undefined> {
  if (!UUID.test(id)) return undefined;
  const { rows } = await db.query<Row>(`select ${COLUMNS} from resources where id = $1 and resource_type = $2`, [id, type]);
  return rows[0] && toFhir<ExtractResource<K>>(rows[0]);
}

export async function listPatients(db: Db): Promise<Saved<Patient>[]> {
  const { rows } = await db.query<Row>(`select ${COLUMNS} from resources where resource_type = 'Patient' order by id`);
  return rows.map((row) => toFhir<Patient>(row));
}

/** Oldest first: UUIDv7 ids sort by creation time. */
export async function searchByPatient<K extends ResourceType>(
  db: Db,
  type: K,
  patientId: string,
): Promise<Saved<ExtractResource<K>>[]> {
  if (!UUID.test(patientId)) return [];
  const { rows } = await db.query<Row>(
    `select ${COLUMNS} from resources where patient_id = $1 and resource_type = $2 order by id`,
    [patientId, type],
  );
  return rows.map((row) => toFhir<ExtractResource<K>>(row));
}
