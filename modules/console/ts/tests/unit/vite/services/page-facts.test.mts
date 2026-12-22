// The facts of a page file: the code of `<page file>?lw-facts`.
import { describe, expect, it } from 'vitest';
import { FACTS_QUERY, isFactsId, pageFactsCode } from '../../../../src/vite/services/page-facts.mts';

const PAGE = `import { consolePage } from '@launchwrighthq/console/react';
import { StackedBars } from '@launchwrighthq/console/react/charts';
import './notes.css';
const PATH = '/notes';
const ROWS = [1, 2];
export const meta = consolePage({ path: PATH, permission: null });
export default function Notes() { return StackedBars(ROWS); }
`;

describe('pageFactsCode', () => {
  it('keeps meta and what it reaches, and drops the component, its imports and its CSS', () => {
    expect(pageFactsCode(PAGE, '/app/src/notes.page.tsx')).toBe(`import { consolePage } from '@launchwrighthq/console/react';
const PATH = '/notes';
export const meta = consolePage({ path: PATH, permission: null });
`);
  });

  it('keeps a meta that comes from another file', () => {
    const code = "export { notesFacts as meta } from './facts.mts';\nexport default function Notes() { return null; }\n";
    expect(pageFactsCode(code, '/app/src/notes.page.tsx')).toBe("export { notesFacts as meta } from './facts.mts';\n");
  });

  it.each([
    ['meta', 'export default function Notes() { return null; }', /has no "export const meta/],
    ['component', "export const meta = { path: '/notes' };", /has no default export component/],
  ])('refuses a page file with no %s and names the file', (_what, code, message) => {
    const run = (): string => pageFactsCode(code, '/app/src/notes.page.tsx');
    expect(run).toThrow(message);
    expect(run).toThrow('/app/src/notes.page.tsx');
  });
});

describe('isFactsId', () => {
  it('knows the id of the facts of a page file', () => {
    expect([isFactsId(`/app/a.page.tsx${FACTS_QUERY}`), isFactsId('/app/a.page.tsx')]).toEqual([true, false]);
  });
});
