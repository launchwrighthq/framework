import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/** The fixtures that the TS and the Python tests both read. */
export const FIXTURES = join(import.meta.dirname, '../../../fixtures');

/** The export of `support/registry.mts`. The Python tests load it. */
export const DOCUMENT_FIXTURE = join(FIXTURES, 'registry', 'document.json');

/** The contract that a config document follows. */
export const CONTRACT = join(import.meta.dirname, '../../../../../contracts/config.schema.json');

interface Ajv {
  validate(schema: object, data: unknown): boolean | Promise<unknown>;
  errorsText(): string;
}

/** ajv is CommonJS, so the helper loads it through the package's require. */
const requireFromPackage = createRequire(join(import.meta.dirname, '../../package.json'));
const { Ajv2020 } = requireFromPackage('ajv/dist/2020') as { Ajv2020: new (options: object) => Ajv };

/** The ajv errors of `doc` against `contracts/config.schema.json`, or '' when it is valid. */
export function contractErrors(doc: unknown): string {
  const ajv = new Ajv2020({ strict: false });
  const contract = JSON.parse(readFileSync(CONTRACT, 'utf8')) as object;
  return ajv.validate(contract, doc) ? '' : ajv.errorsText();
}
