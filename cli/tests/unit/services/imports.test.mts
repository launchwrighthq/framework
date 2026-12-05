import { describe, expect, it } from 'vitest';
import { pyImports, tsImports } from '../../../src/services/imports.mts';

describe('tsImports', () => {
  it('reads static, re-export, dynamic and require specifiers in source order', () => {
    const text = [
      "import a from './a.mts';",
      "import type { B } from '@x/b';",
      "import './side.mts';",
      "export { c } from '../c.mts';",
      "export * from '@x/d/sub';",
      "const e = await import('./e.mts');",
      "const f = require('f');",
    ].join('\n');
    expect(tsImports('file.mts', text)).toEqual(['./a.mts', '@x/b', './side.mts', '../c.mts', '@x/d/sub', './e.mts', 'f']);
  });

  it('ignores specifiers inside strings, comments and computed calls', () => {
    const text = ["// import x from './comment.mts';", "const s = \"import y from './string.mts'\";", 'const name = "./dyn.mts";', 'await import(name);'].join('\n');
    expect(tsImports('file.mts', text)).toEqual([]);
  });

  it('parses a TSX file with JSX elements', () => {
    expect(tsImports('page.tsx', "import { Card } from '../features/pro/index.tsx';\nexport const Page = () => <Card />;\n")).toEqual(['../features/pro/index.tsx']);
  });
});

describe('pyImports', () => {
  it('reads plain imports with aliases and several modules', () => {
    expect(pyImports('import os\nimport a.b as ab, c\n')).toEqual([
      { module: 'os', level: 0, names: [] },
      { module: 'a.b', level: 0, names: [] },
      { module: 'c', level: 0, names: [] },
    ]);
  });

  it('reads from-imports with relative levels and aliases', () => {
    expect(pyImports('from a.b import c as d, e\nfrom . import x\nfrom ..pkg.mod import y\nfrom .z import *\n')).toEqual([
      { module: 'a.b', level: 0, names: ['c', 'e'] },
      { module: '', level: 1, names: ['x'] },
      { module: 'pkg.mod', level: 2, names: ['y'] },
      { module: 'z', level: 1, names: ['*'] },
    ]);
  });

  it('joins a parenthesized list and a backslash continuation into one statement', () => {
    expect(pyImports('from a import (\n    b,  # first\n    c,\n)\nfrom d import e, \\\n    f\n')).toEqual([
      { module: 'a', level: 0, names: ['b', 'c'] },
      { module: 'd', level: 0, names: ['e', 'f'] },
    ]);
  });

  it('reads an indented import inside a function body', () => {
    expect(pyImports('def run():\n    from a.b import c\n    return c\n')).toEqual([{ module: 'a.b', level: 0, names: ['c'] }]);
  });

  it('ignores import lines inside docstrings, strings and comments', () => {
    const text = '"""Usage:\nimport hidden\nfrom hidden import x\n"""\ntext = "import other"\n# import commented\nimport real\n';
    expect(pyImports(text)).toEqual([{ module: 'real', level: 0, names: [] }]);
  });

  it('splits two statements that a semicolon joins', () => {
    expect(pyImports('import a; import b\n')).toEqual([
      { module: 'a', level: 0, names: [] },
      { module: 'b', level: 0, names: [] },
    ]);
  });
});
