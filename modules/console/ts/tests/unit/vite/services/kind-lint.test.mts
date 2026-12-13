// The ESLint rule of the console kinds, run on the import nodes that ESLint gives it.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { kindImportsRule, type KindLintContext } from '../../../../src/vite/index.mts';
import { FIXTURES } from '../../../support/vite-build.mts';

const APP = join(FIXTURES, 'kinds-app');

interface Report {
  messageId: string;
  data: Record<string, string>;
}

/** The reports of the rule for one file and its import sources. */
function lint(filename: string, sources: string[], options: unknown[] = []): Report[] {
  const reports: Report[] = [];
  const context: KindLintContext = { filename, cwd: APP, options, report: (r) => reports.push({ messageId: r.messageId, data: r.data }) };
  const visitors = kindImportsRule.create(context);
  for (const value of sources) visitors.ImportDeclaration?.({ type: 'ImportDeclaration', source: { type: 'Literal', value } });
  return reports;
}

describe('kindImportsRule', () => {
  it('reports a kind page that imports an operator page', () => {
    expect(lint(join(APP, 'src/leaky/leak.page.tsx'), ['../operator/admin.page.tsx'], [{ file: 'console-kinds.leaky.json' }])).toEqual([
      { messageId: 'foreign', data: { kind: 'member', source: '../operator/admin.page.tsx' } },
    ]);
  });

  it('lets a kind page import a page of its own folders, a helper and a package', () => {
    expect(lint(join(APP, 'src/member/x.page.tsx'), ['./notes.page.tsx', '../operator/helper.tsx', '@launchwrighthq/console/react'])).toEqual([]);
  });

  it('lets an operator page import a kind page', () => {
    expect(lint(join(APP, 'src/operator/admin.page.tsx'), ['../member/notes.page.tsx'])).toEqual([]);
  });

  it('reads the allow list from the options in place of the file', () => {
    const folders = { member: ['./src/operator/'] };
    expect(lint(join(APP, 'src/operator/admin.page.tsx'), ['../member/notes.page'], [{ folders }])).toEqual([
      { messageId: 'foreign', data: { kind: 'member', source: '../member/notes.page' } },
    ]);
  });
});
