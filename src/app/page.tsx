import { connection } from 'next/server';
import { ReviewApp } from '@/components/review-app';
import { getPool } from '@/lib/db/pool';
import { listPatients } from '@/lib/db/resources';

export default async function Home() {
  await connection();
  const patients = (await listPatients(getPool())).map(({ id, name, birthDate }) => ({
    id,
    name: name?.[0]?.text ?? [...(name?.[0]?.given ?? []), name?.[0]?.family].filter(Boolean).join(' '),
    birthDate,
  }));
  return <ReviewApp patients={patients} />;
}
