import { join } from 'node:path';

/** The data that the TS and the Python tests both read. */
export const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');

/** The module schema, then the project schema and extension files. */
export const SOURCES = [
  join(import.meta.dirname, 'auth-schema.mts'),
  join(import.meta.dirname, 'project-files', 'schema', 'articles.mts'),
  join(import.meta.dirname, 'project-files', 'extend', 'auth.mts'),
];

/** The snapshot of SOURCES with no table map. The Python tests load it. */
export const SNAPSHOT_FIXTURE = join(FIXTURES, 'schema', 'snapshot.json');
