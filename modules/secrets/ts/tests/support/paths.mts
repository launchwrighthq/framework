import { join } from 'node:path';

/** The fixtures that the TS and the Python tests both read. */
export const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');
export const STORE_FILE = join(FIXTURES, 'store', 'store.env.example');
export const OVERRIDE_FILE = join(FIXTURES, 'store', 'override.env.example');
export const SEALED_VECTORS = join(FIXTURES, 'sealed-box', 'vectors.json');
