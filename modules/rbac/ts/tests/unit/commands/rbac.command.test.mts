import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { resolveApps } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { rbacCommand, renderPermissionTypes } from '../../../src/index.mts';
import type { Permission } from '../../../../fixtures/permissions.gen.expected.mts';

const FIXTURES = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures');
const PROJECT = join(FIXTURES, 'project');

async function run(args: string[], cwd: string, sources?: string[], config?: Record<string, unknown>) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await rbacCommand.run(args, { cwd, out: (l) => out.push(l), err: (l) => err.push(l), ...(sources ? { sources } : {}), ...(config ? { config } : {}) });
  return { code, out, err };
}

describe('lw rbac types', () => {
  it('writes the Permission union of the project leaves and the rbac leaves to the given path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-rbac-types-'));
    const target = join(dir, 'out', 'permissions.gen.mts');
    const { code, out, err } = await run(['types', target], PROJECT);
    expect({ code, err }).toEqual({ code: 0, err: [] });
    expect(out).toEqual([`wrote ${relative(PROJECT, target)} (7 permissions)`]);
    expect(readFileSync(target, 'utf8')).toBe(readFileSync(join(FIXTURES, 'permissions.gen.expected.mts'), 'utf8'));
  });

  it('writes to packages/contract/src/permissions.gen.mts by default, from the given sources', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-rbac-types-'));
    const { code, out } = await run(['types'], dir, [join(PROJECT, 'apps/api/src/permissions.mts')]);
    expect(code).toBe(0);
    expect(out).toEqual(['wrote packages/contract/src/permissions.gen.mts (7 permissions)']);
    expect(readFileSync(join(dir, 'packages/contract/src/permissions.gen.mts'), 'utf8')).toContain("  | 'reports.export'\n");
  });

  it('reads the permissions file of each node app that section apps names', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-rbac-types-'));
    const elsewhere = { apps: resolveApps({ apps: { web: { runtime: 'node', path: 'apps/web' } } }) };
    expect((await run(['types', join(dir, 'a.mts')], PROJECT, undefined, elsewhere)).out).toEqual([`wrote ${relative(PROJECT, join(dir, 'a.mts'))} (3 permissions)`]);
    const admin = { apps: resolveApps({ apps: { web: { runtime: 'node', path: 'apps/web' }, admin: { runtime: 'node', path: 'apps/api' } } }) };
    expect((await run(['types', join(dir, 'b.mts')], PROJECT, undefined, admin)).out).toEqual([`wrote ${relative(PROJECT, join(dir, 'b.mts'))} (7 permissions)`]);
  });

  it('writes only the rbac leaves for a project with no permissions file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-rbac-types-'));
    expect((await run(['types', 'p.mts'], dir)).code).toBe(0);
    expect(readFileSync(join(dir, 'p.mts'), 'utf8')).toBe(renderPermissionTypes(['roles.read', 'roles.write', 'roles.assign']));
  });

  it('exits 1 with the code for a source that does not import', async () => {
    const { code, err } = await run(['types', 'p.mts'], tmpdir(), ['./missing-permissions.mts']);
    expect(code).toBe(1);
    expect(err[0]).toMatch(/^rbac\.types\.import: Cannot import permission source \.\/missing-permissions\.mts/);
  });

  it('writes the leaves as Python constants with --python --out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-rbac-types-'));
    const target = join(dir, 'py', 'permissions_gen.py');
    const { code, out, err } = await run(['types', '--python', '--out', target], PROJECT);
    expect({ code, err }).toEqual({ code: 0, err: [] });
    expect(out).toEqual([`wrote ${relative(PROJECT, target)} (7 permissions)`]);
    const source = readFileSync(target, 'utf8');
    expect(source).toContain('NOTES_PUBLISH: Final = "notes.publish"\n');
    expect(source).toContain('ROLES_ASSIGN: Final = "roles.assign"\n');
  });

  it('writes the TS union to the path that --out names', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-rbac-types-'));
    expect((await run(['types', '--out', 'p.mts'], dir)).code).toBe(0);
    expect(readFileSync(join(dir, 'p.mts'), 'utf8')).toBe(renderPermissionTypes(['roles.read', 'roles.write', 'roles.assign']));
  });

  it.each([[['types', '--python']], [['types', 'a.mts', '--out', 'b.mts']], [['types', '--out']], [['types', '--ts']]])(
    'prints the usage and exits 2 for the arguments %j',
    async (args) => {
      const { code, err } = await run(args, tmpdir());
      expect(code).toBe(2);
      expect(err[1]).toMatch(/lw rbac types --python --out <file>/);
    },
  );

  it('prints the usage and exits 2 for another subcommand', async () => {
    const { code, err } = await run(['other'], tmpdir());
    expect(code).toBe(2);
    expect(err[0]).toMatch(/^usage: lw rbac types/);
  });

  it('renders never for no leaves, and the generated type checks', () => {
    expect(renderPermissionTypes([])).toMatch(/export type Permission = never;\n$/);
    const leaf: Permission = 'notes.publish';
    expect(leaf).toBe('notes.publish');
  });
});
