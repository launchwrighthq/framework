// The kind bundle: page discovery takes the pages of the kind folders, and the kind guard fails a
// real `vite build` whose bundle holds a page of another kind.
import { join } from 'node:path';
import { mergeConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import { checkKindFolders, consoleKind, definedKind, foreignPage, inFolders, KIND_FLAG, pageDiscovery } from '../../../../src/vite/index.mts';
import { FIXTURES, recorder, viteBuild } from '../../../support/vite-build.mts';

const RUNTIME = join(import.meta.dirname, '..', '..', '..', '..', 'src', 'react', 'services', 'page-discovery.mts');
const APP = join(FIXTURES, 'kinds-app');

async function rejection(p: Promise<unknown>): Promise<Error> {
  return p.then(
    () => {
      throw new Error('expected the build to fail');
    },
    (e: unknown) => e as Error,
  );
}

describe('inFolders', () => {
  it('reads a ./ entry against the app root and any other entry as a path part', () => {
    expect(inFolders('/app/src/member/a.page.tsx', '/app', ['./src/member/'])).toBe(true);
    expect(inFolders('/app/src/membership/a.page.tsx', '/app', ['./src/member'])).toBe(false);
    expect(inFolders('/repo/node_modules/@x/pkg/src/member-pages/a.page.tsx', '/app', ['/src/member-pages/'])).toBe(true);
  });
});

describe('foreignPage', () => {
  it('flags a page file outside the kind folders and lets every page pass for the operator', () => {
    const folders = { member: ['./src/member/'] };
    const foreign = foreignPage('member', folders, '/app');
    expect(foreign('/app/src/operator/admin.page.tsx?used')).toBe(true);
    expect(foreign('/app/src/member/notes.page.tsx')).toBe(false);
    expect(foreign('/app/src/operator/helper.tsx')).toBe(false);
    expect(foreignPage('operator', folders, '/app')('/app/src/operator/admin.page.tsx')).toBe(false);
  });

  it('refuses a kind that the allow list does not name', () => {
    expect(() => foreignPage('other', { member: ['./src/member/'] }, '/app')).toThrow(expect.objectContaining({ code: 'console.kinds.unknown' }));
  });
});

describe('checkKindFolders', () => {
  it('refuses an operator entry and an empty folder list', () => {
    expect(() => checkKindFolders({ operator: ['./src/'] }, 'f.json')).toThrow(expect.objectContaining({ code: 'console.kinds.file' }));
    expect(() => checkKindFolders({ member: [] }, 'f.json')).toThrow(expect.objectContaining({ code: 'console.kinds.file' }));
  });
});

describe('consoleKind', () => {
  it('defines the kind flag that page discovery reads', () => {
    const config = consoleKind({ kind: 'member', folders: { member: ['./src/member/'] } });
    expect(definedKind(config.define)).toBe('member');
    expect(Object.keys(config.define ?? {})).toEqual([KIND_FLAG]);
  });

  it('builds a member bundle with only the pages of the member folders', async () => {
    const ids: string[] = [];
    await viteBuild('kinds-app', mergeConfig(consoleKind({ kind: 'member' }), { plugins: [pageDiscovery({ runtime: RUNTIME }), recorder(ids)] }));
    expect(new Set(ids.filter((id) => id.startsWith(`${APP}/src/`)))).toEqual(new Set([`${APP}/src/member/notes.page.tsx`]));
  });

  it('fails the build when a member page imports an operator page', async () => {
    const err = await rejection(
      viteBuild('kinds-app', mergeConfig(consoleKind({ kind: 'member', file: 'console-kinds.leaky.json' }), { plugins: [pageDiscovery({ runtime: RUNTIME, kinds: 'console-kinds.leaky.json' })] })),
    );
    expect(err.message).toMatch(/member console carries 2 page\(s\) of another console kind/);
    expect(err.message).toContain('src/operator/admin.page.tsx');
  });
});
