// The vendored GramJS: SHA256SUMS holds the sum of the tarball, and no published manifest field
// names the local file.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const VENDOR = join(ROOT, 'vendor', 'gramjs');

describe('vendor/gramjs', () => {
  it('holds one version whose tarball matches SHA256SUMS', () => {
    const versions = readdirSync(VENDOR);
    expect(versions.length).toBe(1);
    const dir = join(VENDOR, versions[0] as string);
    const [tarball] = readdirSync(dir).filter((f) => f.endsWith('.tgz'));
    const sum = createHash('sha256').update(readFileSync(join(dir, tarball as string))).digest('hex');
    expect(readFileSync(join(dir, 'SHA256SUMS'), 'utf8')).toBe(`${sum}  ${tarball}\n`);
  });

  it.each(['telegram', 'qa'])('is a file reference in the devDependencies of module %s only', (module) => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'modules', module, 'ts', 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    expect(pkg['devDependencies']?.['@launchwrighthq/gramjs']).toMatch(/^file:/);
    const published = ['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap((field) => Object.values(pkg[field] ?? {}));
    expect(published.filter((range) => range.startsWith('file:'))).toEqual([]);
    expect(pkg['peerDependencies']?.['@launchwrighthq/gramjs']).toBeDefined();
  });
});
