import { join } from 'node:path';

/** The fixtures that the TS and the Python tests both read. */
export const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');

/** A module env.toml, then the project env.toml that overrides it. */
export const FIXTURE_PATHS = [join(FIXTURES, 'registry', 'env.toml'), join(FIXTURES, 'registry', 'project', 'env.toml')];

/** An env.toml with key families. */
export const FAMILIES_PATH = join(FIXTURES, 'registry', 'families', 'env.toml');

/** The golden master template of `FIXTURE_PATHS`. */
export const TEMPLATE = join(FIXTURES, 'golden', 'template', 'template.example');

/** The reference L1 to L7 checker. The TS layout check must give the same findings on the same input. */
export const ORIGINAL_CHECKER = join(FIXTURES, 'env-layout', 'check_env_layout.py');
