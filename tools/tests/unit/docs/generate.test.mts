import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import type { CommandSpec } from '../../../../cli/src/registry.mts';
import { generate, writeOrCheck } from '../../../docs/generate.mts';
import { GENERATED_LINE, escapeTags, driverConfigPrefix, renderCliPage, renderDriverPage, renderModulePage, referenceSidebar } from '../../../docs/render.mts';
import { driverKinds } from '../../../docs/drivers.mts';
import { readModule } from '../../../docs/sources.mts';
import { alphaWith } from './support/module-source.mts';

const FIXTURES = resolve(import.meta.dirname, '../../../fixtures/docs');
const MINI = join(FIXTURES, 'mini-repo');
const DRIFT = join(FIXTURES, 'drift');
const SPECS = [{ name: 'alpha', summary: 'Alpha commands' } as CommandSpec];
const OUT = 'docs/site/reference';

const run = (root: string, specs: CommandSpec[]) => generate({ root, outDir: OUT, specs, guides: [] });

describe('generate', () => {
  it('gives identical bytes on two runs', async () => {
    const a = await run(MINI, SPECS);
    const b = await run(MINI, SPECS);
    expect([...a.files]).toEqual([...b.files]);
  });
  it('writes one page per module and per driver kind', async () => {
    const out = await run(MINI, SPECS);
    expect([...out.files.keys()].sort()).toEqual(['cli.md', 'drivers/alpha-store.md', 'drivers/alpha-zeta-runner.md', 'drivers/alpha-zeta-vault.md', 'drivers/alpha-zeta-voice.md', 'modules/alpha.md', 'modules/beta.md', 'sidebar.json']);
    expect(out.errors).toEqual([]);
  });
  it('starts every page with the generated line', async () => {
    const out = await run(MINI, SPECS);
    const pages = [...out.files].filter(([path]) => path.endsWith('.md'));
    expect(pages.filter(([, text]) => !text.startsWith(`${GENERATED_LINE}\n`))).toEqual([]);
  });
  it('names the drifted page in check mode', async () => {
    const out = await run(DRIFT, []);
    expect(writeOrCheck(out.files, join(DRIFT, OUT), true).changed).toEqual(['modules/alpha.md']);
  });
  it('reports a command that the CLI lacks', async () => {
    const out = await run(MINI, []);
    expect(out.errors).toEqual(['alpha: module.toml lists `lw alpha run`, which the CLI does not register']);
  });
});

describe('writeOrCheck', () => {
  it('writes nothing in check mode', async () => {
    const dir = await tmpDir();
    expect(writeOrCheck(new Map([['a.md', 'x\n']]), dir, true).changed).toEqual(['a.md']);
    expect(() => readFileSync(join(dir, 'a.md'))).toThrow();
  });
  it('writes new files and deletes extra files', async () => {
    const dir = await tmpDir();
    mkdirSync(join(dir, 'old'));
    writeFileSync(join(dir, 'old/gone.md'), 'x');
    const out = writeOrCheck(new Map([['new/a.md', 'x\n']]), dir, false);
    expect(out.changed).toEqual(['new/a.md', 'old/gone.md']);
    expect(readFileSync(join(dir, 'new/a.md'), 'utf8')).toBe('x\n');
    expect(writeOrCheck(new Map([['new/a.md', 'x\n']]), dir, true).changed).toEqual([]);
  });
  it('counts an extra file as changed in check mode', async () => {
    const dir = await tmpDir();
    writeFileSync(join(dir, 'extra.md'), 'x');
    expect(writeOrCheck(new Map(), dir, true).changed).toEqual(['extra.md']);
  });
  it('writes and compares a binary file by its bytes', async () => {
    const dir = await tmpDir();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff]);
    expect(writeOrCheck(new Map([['a.png', png]]), dir, false).changed).toEqual(['a.png']);
    expect(readFileSync(join(dir, 'a.png')).equals(png)).toBe(true);
    expect(writeOrCheck(new Map([['a.png', png]]), dir, true).changed).toEqual([]);
    expect(writeOrCheck(new Map([['a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xfe])]]), dir, true).changed).toEqual(['a.png']);
  });
});

describe('renderModulePage', () => {
  it('escapes a pipe and a newline in a cell', () => {
    const page = renderModulePage(alphaWith([]), [{ path: 'k', type: 'string', default: null, required: true, meaning: 'a | b\nc' }], [], []);
    expect(page).toContain('| `k` | `string` | required | a \\| b c |');
  });
  it('prints optional for a key with no default that is not required', () => {
    const page = renderModulePage(alphaWith([]), [{ path: 'k', type: 'string', default: null, required: false, meaning: 'm' }], [], []);
    expect(page).toContain('| `k` | `string` | optional | m |');
  });
  it('prints the default for a key that has one', () => {
    const page = renderModulePage(alphaWith([]), [{ path: 'k', type: 'number', default: '5', required: false, meaning: 'm' }], [], []);
    expect(page).toContain('| `k` | `number` | `5` | m |');
  });
  it('leaves out the empty sections', () => {
    const page = renderModulePage(alphaWith([]), [], [], []);
    expect(page).not.toMatch(/^## (Config keys|Env keys|Tables|Commands|Driver kinds|Guides|Exports)/m);
  });
  it('copies the exports table under a named heading', () => {
    const readme = '## What the kernel gives\n\n| Export | Meaning |\n|---|---|\n| `createApp` | Builds an app. |\n';
    const page = renderModulePage({ ...alphaWith([]), readme }, [], [], []);
    expect(page).toContain('## Exports {#exports}\n\n| Export | Meaning |\n|---|---|\n| `createApp` | Builds an app. |');
  });
  it('copies the driver keys and Python keys tables', () => {
    const readme = [
      '## Config keys',
      '',
      '| Key | Default | Meaning |',
      '|---|---|---|',
      '| `logs.drivers.<name>` | `{}` | See the driver keys below. |',
      '',
      'Driver keys. Each is a key of `<kind>.drivers.<driver>`:',
      '',
      '| Kind | Driver | Keys |',
      '|---|---|---|',
      '| `logs` | `stdout` | `maxLineBytes` |',
      '',
      '| Python key | Default | Meaning |',
      '|---|---|---|',
      '| `table` | `alpha_log` | The table name. |',
      '',
      '## Example',
    ].join('\n');
    const page = renderModulePage({ ...alphaWith([]), readme }, [{ path: 'k', type: 'string', default: null, required: true, meaning: 'm' }], [], []);
    expect(page).toContain('| `k` | `string` | required | m |\n\n### Driver keys {#driver-keys}\n\n| Kind | Driver | Keys |\n|---|---|---|\n| `logs` | `stdout` | `maxLineBytes` |\n\n### Python keys {#python-keys}\n\n| Python key | Default | Meaning |\n|---|---|---|\n| `table` | `alpha_log` | The table name. |\n');
  });
  it('lists guides and anchors every heading', () => {
    const page = renderModulePage(alphaWith(['lw alpha run']), [], [], ['[Queues](/digging-deeper/queues)']);
    expect(page).toContain('## Guides {#guides}\n\n- [Queues](/digging-deeper/queues)');
    expect(page).toContain('## Commands {#commands}');
  });
});

describe('renderCliPage', () => {
  it('anchors the core group in lower case', () => {
    const page = renderCliPage([{ module: null, commands: [{ name: 'lw doctor', summary: 'D' }] }]);
    expect(page).toContain('## Core {#core}');
  });
  it('sorts the commands of a group by name', () => {
    const page = renderCliPage([{ module: null, commands: [{ name: 'lw z', summary: 'Z' }, { name: 'lw a', summary: 'A' }] }]);
    expect(page.indexOf('`lw a`')).toBeLessThan(page.indexOf('`lw z`'));
  });
});

async function bareKind() {
  const [kind] = driverKinds(await readModule(MINI, 'alpha'));
  return { ...(kind as NonNullable<typeof kind>), interfaceName: '', interfaces: { ts: '', py: '' }, specVersion: '' };
}

describe('renderDriverPage', () => {
  it('renders none for an empty interface and spec version', async () => {
    const page = renderDriverPage(await bareKind());
    expect(page).toContain('| Interface | none | none |');
    expect(page).toContain('| Spec version | none | none |');
  });
  it('renders a Python interface in the Python column', async () => {
    const kind = driverKinds(await readModule(MINI, 'alpha')).find((k) => k.kind === 'zeta-runner');
    expect(renderDriverPage(kind as NonNullable<typeof kind>)).toContain('| Interface | none | `ZetaRunner` |');
  });
  it('renders an empty cell for a capability without meaning', async () => {
    const kind = await bareKind();
    const page = renderDriverPage({ ...kind, capabilities: [{ name: 'bare', meaning: '', ts: true, py: false }] });
    expect(page).toContain('| `bare` | yes | no |  |');
  });
  it('writes the capability and driver tables', async () => {
    const out = await run(MINI, SPECS);
    const page = out.files.get('drivers/alpha-store.md') ?? '';
    expect(page).toContain('| `ttl` | yes | yes |');
    expect(page).toContain('| `scan` | yes | no |');
    expect(page).toContain('| `memory` | TS |');
    expect(page).toContain('| Contract | `modules/alpha/ts/src/drivers/store/contract.mts` |');
  });
});

describe('renderDriverPage facts', () => {
  it('renders the suite, test file and manager rows', async () => {
    const kind = await bareKind();
    const page = renderDriverPage({
      ...kind,
      facts: {
        suite: { ts: { name: 'storeContract', file: 'modules/alpha/ts/src/testing/contract.mts', call: false }, py: { name: 'store_contract', file: 'modules/alpha/py/c.py', call: true } },
        runsIn: { ts: ['modules/alpha/ts/tests/contract/a.test.mts', 'modules/alpha/ts/tests/contract/b.test.mts'], py: [] },
        manager: { ts: ['StoreManager'], py: [] },
      },
    });
    expect(page).toContain('| Contract suite | `storeContract` in `modules/alpha/ts/src/testing/contract.mts` | `store_contract(...)` in `modules/alpha/py/c.py` |');
    expect(page).toContain('| Suite runs in | `modules/alpha/ts/tests/contract/a.test.mts`, `modules/alpha/ts/tests/contract/b.test.mts` | none |');
    expect(page).toContain('| Manager | `StoreManager` | none |');
  });
  it('links the guide that tells how to write a driver', async () => {
    const page = renderDriverPage(await bareKind());
    expect(page).toContain('](../../architecture/drivers-contracts.md#write-a-driver)');
  });
});

describe('referenceSidebar', () => {
  it('groups modules, driver kinds and the CLI page', async () => {
    const sidebar = referenceSidebar(['alpha'], [await bareKind()]);
    expect(sidebar.map((i) => i.text)).toEqual(['Modules', 'Driver Kinds', 'CLI Commands']);
    expect(sidebar[1]?.items).toEqual([{ text: 'alpha store', link: '/reference/drivers/alpha-store' }]);
    expect(sidebar[2]?.link).toBe('/reference/cli');
  });
});

describe('escapeTags', () => {
  it('escapes a tag outside a code span', () => {
    expect(escapeTags('Write <name>.job.mts')).toBe('Write &lt;name>.job.mts');
  });
  it('keeps a tag inside a code span', () => {
    expect(escapeTags('Run `lw make:job <name>` now')).toBe('Run `lw make:job <name>` now');
  });
  it('leaves an escaped value unchanged', () => {
    expect(escapeTags(escapeTags('a <x> and {{ y }}'))).toBe('a &lt;x> and &#123;&#123; y }}');
  });
  it('escapes a double brace outside a code span', () => {
    expect(escapeTags('Use {{ value }} and `{{ kept }}`')).toBe('Use &#123;&#123; value }} and `{{ kept }}`');
  });
});

describe('driverConfigPrefix', () => {
  const root = ['default', 'drivers.<name>', 'other'];
  const sub = ['pixels.default', 'pixels.drivers.<name>', 'x'];
  it('finds a pair at the config root', () => {
    expect(driverConfigPrefix('queue', root)).toBe('');
  });
  it('finds a sub-key pair for a singular kind name', () => {
    expect(driverConfigPrefix('pixel', sub)).toBe('pixels');
  });
  it('picks the pair whose name starts with the kind among several', () => {
    const paths = [...sub, 'methods.default', 'methods.drivers.<name>'];
    expect(driverConfigPrefix('method', paths)).toBe('methods');
  });
  it('returns null when several pairs match no kind', () => {
    expect(driverConfigPrefix('queue', [...sub, 'methods.default', 'methods.drivers.<name>'])).toBeNull();
  });
  it('falls back to the root pair when a sub pair matches no kind', () => {
    expect(driverConfigPrefix('transport', [...root, 'mailbox.default', 'mailbox.drivers.<name>'])).toBe('');
  });
  it('returns null when no pair exists', () => {
    expect(driverConfigPrefix('queue', ['default', 'other'])).toBeNull();
  });
});

describe('renderDriverPage config path', () => {
  it('prints the sub-key path of the module', async () => {
    const page = renderDriverPage(await bareKind(), ['store.default', 'store.drivers.<name>']);
    expect(page).toContain('`alpha.store.default` names the driver');
    expect(page).toContain('`alpha.store.drivers.<name>` holds');
  });
  it('links the module page when no pair exists', async () => {
    const page = renderDriverPage(await bareKind(), ['ttl']);
    expect(page).toContain('The config keys of the [module page](/reference/modules/alpha) name the driver of this kind.');
    expect(page).not.toContain('names the driver that the module uses');
  });
});
