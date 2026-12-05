import { describe, expect, it } from 'vitest';
import { checkDomains, listDomains } from '../../../../src/services/domains/index.mts';
import { writeTree } from '../../../support/file-tree.mts';

const CONFIG = "export default { name: 'demo' };\n";

/** A node app with modules notes and settings, and a db package with one schema file per module. */
function project(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'launchwright.config.ts': CONFIG,
    'apps/api/package.json': '{ "name": "@demo/api" }\n',
    'apps/api/tsconfig.json': '{\n  // aliases of the app\n  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },\n}\n',
    'apps/api/src/modules/notes/domain.toml': 'name = "notes"\n',
    'apps/api/src/modules/notes/index.mts': "export { listNotes } from './services/list.mts';\n",
    'apps/api/src/modules/notes/services/list.mts': 'export const listNotes = () => [];\n',
    'apps/api/src/modules/settings/domain.toml': 'name = "settings"\n',
    'apps/api/src/modules/settings/index.mts': 'export const settings = 1;\n',
    'packages/db/package.json': '{ "name": "@demo/db", "exports": { "./schema/*": "./src/schema/*.mts" } }\n',
    'packages/db/src/schema/notes.mts': 'export const notes = 1;\n',
    'packages/db/src/schema/settings.mts': 'export const settings = 1;\n',
    ...extra,
  };
}

async function check(files: Record<string, string>) {
  return checkDomains(await writeTree(files), { writeBaseline: false });
}

async function rules(files: Record<string, string>): Promise<Array<[string, string]>> {
  return (await check(files)).findings.map((f) => [f.file, f.rule]);
}

describe('listDomains', () => {
  it('finds TS and Python modules in apps and packages', async () => {
    const root = await writeTree(
      project({
        'packages/core/package.json': '{ "name": "@demo/core" }\n',
        'packages/core/src/modules/billing/domain.toml': 'name = "billing"\nuses = ["notes"]\ntables = []\n',
        'packages/core/src/modules/billing/index.mts': 'export {};\n',
        'apps/ai/pyproject.toml': '[project]\nname = "demo-ai"\n',
        'apps/ai/src/demo_ai/__init__.py': '',
        'apps/ai/src/demo_ai/modules/digest/domain.toml': 'name = "digest"\nreads = ["notes"]\n',
        'apps/ai/src/demo_ai/modules/digest/__init__.py': '',
        'apps/api/node_modules/x/src/modules/hidden/domain.toml': 'name = "hidden"\n',
        'apps/api/.cache/src/modules/hidden/domain.toml': 'name = "hidden"\n',
      }),
    );
    const modules = (await listDomains(root)).sort((a, b) => a.name.localeCompare(b.name));
    expect(modules).toEqual([
      { name: 'billing', dir: 'packages/core/src/modules/billing', host: 'packages/core', language: 'ts', entry: 'packages/core/src/modules/billing/index.mts', uses: ['notes'], tables: [], reads: [] },
      { name: 'digest', dir: 'apps/ai/src/demo_ai/modules/digest', host: 'apps/ai', language: 'py', entry: 'apps/ai/src/demo_ai/modules/digest/__init__.py', uses: [], tables: [], reads: ['notes'] },
      { name: 'notes', dir: 'apps/api/src/modules/notes', host: 'apps/api', language: 'ts', entry: 'apps/api/src/modules/notes/index.mts', uses: [], tables: ['notes'], reads: [] },
      { name: 'settings', dir: 'apps/api/src/modules/settings', host: 'apps/api', language: 'ts', entry: 'apps/api/src/modules/settings/index.mts', uses: [], tables: ['settings'], reads: [] },
    ]);
  });
});

describe('checkDomains', () => {
  it('gives no finding to a project without modules or features', async () => {
    const files = {
      'launchwright.config.ts': CONFIG,
      'apps/api/src/main.mts': "import { x } from './lib/x.mts';\nexport default x;\n",
      'apps/api/src/lib/x.mts': 'export const x = 1;\n',
      'packages/db/src/schema/notes.mts': 'export const notes = 1;\n',
    };
    expect(await check(files)).toEqual({ findings: [], accepted: 0 });
  });

  it('gives no finding to modules that import each other through declared entry files', async () => {
    const files = project({
      'apps/api/src/modules/settings/domain.toml': 'name = "settings"\nuses = ["notes"]\n',
      'apps/api/src/modules/settings/index.mts': "import { listNotes } from '../notes/index.mts';\nimport * as n from '@/modules/notes';\nexport const all = [listNotes, n];\n",
      'apps/api/src/main.mts': "import { listNotes } from './modules/notes/index.mts';\nexport default listNotes;\n",
      'apps/api/src/modules/notes/services/db.mts': "import { notes } from '@demo/db/schema/notes';\nimport { format } from '../../../lib/format.mts';\nexport const t = [notes, format];\n",
      'apps/api/src/lib/format.mts': 'export const format = 1;\n',
    });
    expect(await check(files)).toEqual({ findings: [], accepted: 0 });
  });

  it('fails a private import from shared code, an alias and another module', async () => {
    const files = project({
      'apps/api/src/lib/use.mts': "import { listNotes } from '../modules/notes/services/list.mts';\nexport default listNotes;\n",
      'apps/api/src/modules/settings/domain.toml': 'name = "settings"\nuses = ["notes"]\n',
      'apps/api/src/modules/settings/index.mts': "import { listNotes } from '@/modules/notes/services/list.mjs';\nexport default listNotes;\n",
    });
    const { findings } = await check(files);
    expect(findings).toEqual([
      {
        file: 'apps/api/src/lib/use.mts',
        rule: 'domain.internal',
        target: 'apps/api/src/modules/notes/services/list.mts',
        message: 'imports apps/api/src/modules/notes/services/list.mts, a private file of module notes; import its entry file apps/api/src/modules/notes/index.mts',
      },
      {
        file: 'apps/api/src/modules/settings/index.mts',
        rule: 'domain.internal',
        target: 'apps/api/src/modules/notes/services/list.mts',
        message: 'imports apps/api/src/modules/notes/services/list.mts, a private file of module notes; import its entry file apps/api/src/modules/notes/index.mts',
      },
    ]);
  });

  it('lets a test in the tier mirror of a module import its private files', async () => {
    const files = project({
      'apps/api/tests/unit/modules/notes/services/list.test.mts': "import { listNotes } from '../../../../../src/modules/notes/services/list.mts';\nexport default listNotes;\n",
      'apps/api/tests/unit/other.test.mts': "import { listNotes } from '../../src/modules/notes/services/list.mts';\nexport default listNotes;\n",
    });
    expect(await rules(files)).toEqual([['apps/api/tests/unit/other.test.mts', 'domain.internal']]);
  });

  it('fails an import of a module that uses does not list and prints the line to add', async () => {
    const files = project({ 'apps/api/src/modules/settings/index.mts': "import { listNotes } from '../notes/index.mts';\nexport default listNotes;\n" });
    const { findings } = await check(files);
    expect(findings).toEqual([
      {
        file: 'apps/api/src/modules/settings/index.mts',
        rule: 'domain.uses',
        target: 'notes',
        message: 'module settings imports module notes, which uses does not list; set this line in apps/api/src/modules/settings/domain.toml: uses = ["notes"]',
      },
    ]);
  });

  it('fails a cycle in the uses graph and lists the cycle', async () => {
    const files = project({
      'apps/api/src/modules/notes/domain.toml': 'name = "notes"\nuses = ["settings"]\n',
      'apps/api/src/modules/settings/domain.toml': 'name = "settings"\nuses = ["notes"]\n',
    });
    expect((await check(files)).findings).toEqual([
      { file: 'apps/api/src/modules/notes/domain.toml', rule: 'domain.cycle', target: 'notes,settings', message: 'the uses graph has a cycle: notes -> settings -> notes' },
    ]);
  });

  it('fails a foreign schema import unless reads lists the owner', async () => {
    const importer = { 'apps/api/src/modules/settings/services/report.mts': "import { notes } from '@demo/db/schema/notes';\nexport default notes;\n" };
    expect((await check(project(importer))).findings).toEqual([
      {
        file: 'apps/api/src/modules/settings/services/report.mts',
        rule: 'domain.table',
        target: 'notes',
        message: 'module settings imports schema file notes, which module notes owns; call a function of apps/api/src/modules/notes/index.mts, or add "notes" to reads in apps/api/src/modules/settings/domain.toml',
      },
    ]);
    const reads = { ...importer, 'apps/api/src/modules/settings/domain.toml': 'name = "settings"\nreads = ["notes"]\n' };
    expect((await check(project(reads))).findings).toEqual([]);
  });

  it('warns about a schema file with no owner', async () => {
    expect((await check(project({ 'packages/db/src/schema/audit.mts': 'export const audit = 1;\n' }))).findings).toEqual([
      {
        file: 'packages/db/src/schema/audit.mts',
        rule: 'domain.table.owner',
        level: 'warning',
        target: 'audit',
        message: 'schema file audit has no owner; add "audit" to tables in the domain.toml of the module that owns it',
      },
    ]);
  });

  it('fails a schema file that two modules list', async () => {
    const files = project({ 'apps/api/src/modules/settings/domain.toml': 'name = "settings"\ntables = ["settings", "notes"]\n' });
    expect(await rules(files)).toEqual([['apps/api/src/modules/settings/domain.toml', 'domain.table.shared']]);
  });

  it('fails a manifest with an unknown key, a wrong type, a wrong name or bad TOML', async () => {
    const files = project({
      'apps/api/src/modules/notes/domain.toml': 'name = "memo"\nsummary = 3\nuses = "settings"\nowner = "x"\n',
      'apps/api/src/modules/settings/domain.toml': 'name = \n',
      'apps/api/src/notes/domain.toml': 'name = "loose"\n',
    });
    const manifest = (await check(files)).findings.filter((f) => f.rule === 'domain.manifest');
    expect(manifest.map((f) => [f.file, f.rule, f.message])).toEqual([
      ['apps/api/src/modules/notes/domain.toml', 'domain.manifest', 'key owner is unknown; domain.toml takes name, summary, uses, tables, reads'],
      ['apps/api/src/modules/notes/domain.toml', 'domain.manifest', 'name memo differs from the folder name notes'],
      ['apps/api/src/modules/notes/domain.toml', 'domain.manifest', 'summary must be a string'],
      ['apps/api/src/modules/notes/domain.toml', 'domain.manifest', 'uses must be a list of strings'],
      ['apps/api/src/modules/settings/domain.toml', 'domain.manifest', expect.stringContaining('domain.toml is not valid TOML')],
      ['apps/api/src/notes/domain.toml', 'domain.manifest', 'domain.toml must sit in apps/api/src/modules/<name>/, the module folder of a TS host'],
    ]);
  });

  it('fails two modules with one name and names both folders', async () => {
    const files = project({
      'packages/core/package.json': '{ "name": "@demo/core" }\n',
      'packages/core/src/modules/notes/domain.toml': 'name = "notes"\ntables = []\n',
      'packages/core/src/modules/notes/index.mts': 'export {};\n',
    });
    expect((await check(files)).findings).toEqual([
      {
        file: 'packages/core/src/modules/notes/domain.toml',
        rule: 'domain.name.clash',
        target: 'notes',
        message: 'module name notes is in apps/api/src/modules/notes/ and in packages/core/src/modules/notes/; a module name is unique in the project',
      },
    ]);
  });

  it('fails unknown names in uses, reads and tables, and a use across languages', async () => {
    const files = project({
      'apps/api/src/modules/settings/domain.toml': 'name = "settings"\nuses = ["ghost", "digest"]\nreads = ["phantom"]\ntables = ["missing"]\n',
      'apps/ai/pyproject.toml': '[project]\nname = "demo-ai"\n',
      'apps/ai/src/demo_ai/__init__.py': '',
      'apps/ai/src/demo_ai/modules/digest/domain.toml': 'name = "digest"\n',
      'apps/ai/src/demo_ai/modules/digest/__init__.py': '',
    });
    const found = (await check(files)).findings.filter((f) => f.rule === 'domain.unknown');
    expect(found.map((f) => [f.target, f.message])).toEqual([
      ['digest', 'uses names digest, a py module that a ts module cannot import; use a job contract or a registered event'],
      ['ghost', 'uses names ghost, which is no domain module'],
      ['missing', 'tables names missing, which is no schema file of packages/db/src/schema/'],
      ['phantom', 'reads names phantom, which is no domain module'],
    ]);
  });

  it('fails Python private imports, foreign tables and the aggregate tables file', async () => {
    const files = project({
      'launchwright.config.ts': "export default { name: 'demo', db: { python: { tables: 'apps/ai/src/demo_ai/tables.py' } } };\n",
      'packages/db/src/schema/transcripts.mts': 'export const transcripts = 1;\n',
      'apps/ai/pyproject.toml': '[project]\nname = "demo-ai"\n',
      'apps/ai/src/demo_ai/__init__.py': '',
      'apps/ai/src/demo_ai/tables.py': 'from .tables.notes import *\n',
      'apps/ai/src/demo_ai/tables/notes.py': '',
      'apps/ai/src/demo_ai/tables/transcripts.py': '',
      'apps/ai/src/demo_ai/modules/transcripts/domain.toml': 'name = "transcripts"\n',
      'apps/ai/src/demo_ai/modules/transcripts/__init__.py': 'from .services.run import run\nfrom demo_ai.tables.transcripts import t\n',
      'apps/ai/src/demo_ai/modules/transcripts/services/__init__.py': '',
      'apps/ai/src/demo_ai/modules/transcripts/services/run.py': 'def run(): ...\n',
      'apps/ai/src/demo_ai/modules/digest/domain.toml': 'name = "digest"\nuses = ["transcripts"]\ntables = []\n',
      'apps/ai/src/demo_ai/modules/digest/__init__.py': [
        'from ..transcripts import run',
        'from demo_ai.modules.transcripts.services.run import run as private_run',
        'from demo_ai.tables import notes_table',
        'from demo_ai.tables import transcripts',
      ].join('\n'),
      'apps/ai/tests/unit/modules/transcripts/test_run.py': 'from demo_ai.modules.transcripts.services.run import run\n',
    });
    expect((await check(files)).findings.map((f) => [f.file, f.rule, f.target])).toEqual([
      ['apps/ai/src/demo_ai/modules/digest/__init__.py', 'domain.internal', 'apps/ai/src/demo_ai/modules/transcripts/services/run.py'],
      ['apps/ai/src/demo_ai/modules/digest/__init__.py', 'domain.table', 'transcripts'],
      ['apps/ai/src/demo_ai/modules/digest/__init__.py', 'domain.tables.aggregate', 'apps/ai/src/demo_ai/tables.py'],
    ]);
  });

  it('reads the tables package: a split file is its schema file, the package is the aggregate and _base is free', async () => {
    const files = project({
      'launchwright.config.ts': "export default { name: 'demo', db: { python: { tables: 'apps/ai/src/demo_ai/tables.py' } } };\n",
      'packages/db/src/schema/transcripts.mts': 'export const transcripts = 1;\n',
      'apps/ai/pyproject.toml': '[project]\nname = "demo-ai"\n',
      'apps/ai/src/demo_ai/__init__.py': '',
      'apps/ai/src/demo_ai/tables.py': 'from .tables.notes import *\n',
      'apps/ai/src/demo_ai/tables/__init__.py': 'from ._base import metadata\nfrom .notes import notes_table\n',
      'apps/ai/src/demo_ai/tables/_base.py': '',
      'apps/ai/src/demo_ai/tables/notes.py': '',
      'apps/ai/src/demo_ai/tables/transcripts.py': '',
      'apps/ai/src/demo_ai/modules/transcripts/domain.toml': 'name = "transcripts"\n',
      'apps/ai/src/demo_ai/modules/transcripts/__init__.py': 'from demo_ai.tables import transcripts, _base\nfrom demo_ai.tables._base import metadata\n',
      'apps/ai/src/demo_ai/modules/digest/domain.toml': 'name = "digest"\ntables = []\nreads = ["transcripts"]\n',
      'apps/ai/src/demo_ai/modules/digest/__init__.py': ['import demo_ai.tables.notes', 'from demo_ai.tables import transcripts', 'from demo_ai.tables import notes_table'].join('\n'),
      'apps/ai/src/demo_ai/modules/digest/jobs/__init__.py': 'import demo_ai.tables\n',
    });
    expect((await check(files)).findings.map((f) => [f.file, f.rule, f.target])).toEqual([
      ['apps/ai/src/demo_ai/modules/digest/__init__.py', 'domain.table', 'notes'],
      ['apps/ai/src/demo_ai/modules/digest/__init__.py', 'domain.tables.aggregate', 'apps/ai/src/demo_ai/tables/__init__.py'],
      ['apps/ai/src/demo_ai/modules/digest/jobs/__init__.py', 'domain.tables.aggregate', 'apps/ai/src/demo_ai/tables/__init__.py'],
    ]);
  });

  it('accepts baselined findings, then fails a fixed one as stale', async () => {
    const root = await writeTree(project({ 'apps/api/src/lib/use.mts': "import { listNotes } from '../modules/notes/services/list.mts';\nexport default listNotes;\n" }));
    expect(await checkDomains(root, { writeBaseline: true })).toEqual({ findings: [], accepted: 1 });
    expect(await checkDomains(root, { writeBaseline: false })).toEqual({ findings: [], accepted: 1 });
    await writeTree({ 'apps/api/src/lib/use.mts': "import { listNotes } from '../modules/notes/index.mts';\nexport default listNotes;\n" }, root);
    expect((await checkDomains(root, { writeBaseline: false })).findings.map((f) => [f.file, f.rule])).toEqual([['domains-baseline.json', 'domain.baseline.stale']]);
  });

  it('fails an import of a private file of a web feature', async () => {
    const files = {
      'launchwright.config.ts': CONFIG,
      'apps/client/src/features/pro/index.tsx': "export { Card } from './card.tsx';\n",
      'apps/client/src/features/pro/card.tsx': 'export const Card = () => null;\n',
      'apps/client/src/features/loose/thing.tsx': 'export const Thing = 1;\n',
      'apps/client/src/pages/home.tsx': "import { Card } from '../features/pro/index.tsx';\nimport { Thing } from '../features/loose/thing.tsx';\nexport const all = [Card, Thing];\n",
      'apps/client/src/features/other/index.tsx': "import { Card } from '../pro/card.tsx';\nexport default Card;\n",
    };
    expect((await check(files)).findings).toEqual([
      {
        file: 'apps/client/src/features/other/index.tsx',
        rule: 'feature.internal',
        target: 'apps/client/src/features/pro/card.tsx',
        message: 'imports apps/client/src/features/pro/card.tsx, a private file of feature pro; import its entry file apps/client/src/features/pro/index.tsx',
      },
    ]);
  });
});
