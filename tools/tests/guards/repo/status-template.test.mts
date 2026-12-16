// The playground status app is the status template with its names filled in. The playground test
// boots the playground copy, so a template that drifts from it ships wiring that no test runs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../../repo/framework-config.mts';

/** The placeholders of `lw add app status --template status`, filled as the playground has them. */
const FILLED: Array<[string, string]> = [
  ['__ROOT__', '../..'],
  ['__APP__', 'status'],
];

describe('status app template', () => {
  it('keeps the template main equal to the playground status main', () => {
    let template = readFileSync(join(ROOT, 'templates/status/src/main.mts'), 'utf8');
    for (const [placeholder, value] of FILLED) template = template.replaceAll(placeholder, value);
    expect(template).toBe(readFileSync(join(ROOT, 'playground/apps/status/src/main.mts'), 'utf8'));
  });
});
