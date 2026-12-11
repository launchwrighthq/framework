// The dev tailnet skill installs into every project, and the tunnel docs and the help of
// `lw-tailnet` are public. So none of them holds a fact of one machine or one tailnet: an address
// outside the documentation ranges, a tailnet name without a placeholder, or a home folder. The
// skill also keeps its setup steps in order and names `lw-tailnet <verb>` for each verb.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TAILNET_COMMANDS, tailnetHelp } from '../../../../modules/tunnel/ts/src/commands/lw-tailnet.mts';
import { ROOT } from '../../../repo/framework-config.mts';

const SKILL_DIR = 'modules/tunnel/harness/skills/lw-dev-tailnet';
const SKILL = `${SKILL_DIR}/SKILL.md`;
const PAGES = [SKILL, 'modules/tunnel/README.md', 'modules/gpu/README.md', 'docs/site/digging-deeper/tunnels.md'];

const STEPS = [
  '1. Pick the driver of each consumer',
  '2. Install tailscale and tailscaled',
  '3. Make the tailnet ready',
  '4. Run the setup',
  '5. Turn local access and LAN access on',
  '6. Put the broker on the tailnet',
  '7. Fix an error',
];

const IPV4 = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?!\.?\d)/g;
// The documentation ranges of RFC 5737, loopback and the wildcard address.
const ALLOWED_ADDRESS = /^(?:192\.0\.2\.\d+|198\.51\.100\.\d+|203\.0\.113\.\d+|127\.\d+\.\d+\.\d+|0\.0\.0\.0)$/;
const TAILNET_NAME = /[A-Za-z0-9<>{}_.-]*[A-Za-z0-9>}]\.ts\.net\b/g;
const HOME_PATH = /(?<![\w.])(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)(?!<)[\w.-]+/g;

/** Each machine fact of `text`: an IPv4 address outside the allowed ranges, a `ts.net` name with no placeholder, a home path. */
function machineFacts(text: string): string[] {
  const addresses = [...text.matchAll(IPV4)]
    .filter((m) => m.slice(1, 5).every((octet) => Number(octet) <= 255))
    .map((m) => m[0])
    .filter((address) => !ALLOWED_ADDRESS.test(address));
  const names = (text.match(TAILNET_NAME) ?? []).filter((name) => !name.includes('<'));
  return [...addresses, ...names, ...(text.match(HOME_PATH) ?? [])];
}

const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');

describe('the dev tailnet skill', () => {
  it('gives the seven setup steps as headings in their order', () => {
    const headings = [...read(SKILL).matchAll(/^## (\d+\. .+)$/gm)].map((m) => m[1]);
    expect(headings).toEqual(STEPS);
  });

  it('holds text only, with no script beside it', () => {
    expect(readdirSync(join(ROOT, SKILL_DIR), { recursive: true, encoding: 'utf8' })).toEqual(['SKILL.md']);
  });

  it('runs only lw-tailnet and lw commands in its shell blocks', () => {
    const blocks = [...read(SKILL).matchAll(/^ *```bash\n([\s\S]*?)^ *```$/gm)].map((m) => m[1] as string);
    const lines = blocks.flatMap((block) => block.split('\n')).map((line) => line.trim());
    expect(lines.filter((line) => line !== '' && !line.startsWith('lw-tailnet ') && !line.startsWith('lw '))).toEqual([]);
    expect(lines.filter((line) => line.startsWith('lw-tailnet ')).length).toBeGreaterThan(0);
  });

  it('names lw-tailnet with each verb of its dispatch table', () => {
    const text = read(SKILL);
    expect(Object.keys(TAILNET_COMMANDS).filter((verb) => !text.includes(`lw-tailnet ${verb}`))).toEqual([]);
  });
});

describe('machine facts in the tailnet skill and the tunnel docs', () => {
  it.each(PAGES)('finds no machine fact in %s', (page) => {
    expect(machineFacts(read(page))).toEqual([]);
  });

  it('finds no machine fact in the help of lw-tailnet', () => {
    const help = tailnetHelp().join('\n');
    expect(Object.keys(TAILNET_COMMANDS).filter((verb) => !help.includes(`\n  ${verb}`))).toEqual([]);
    expect(machineFacts(help)).toEqual([]);
  });

  it('finds a home path in a help line that a verb adds', () => {
    const help = tailnetHelp({ ...TAILNET_COMMANDS, extra: { usage: '', summary: 'state in /home/someone/state', run: async () => 0 } }).join('\n');
    expect(machineFacts(help)).toEqual(['/home/someone']);
  });

  it('finds a real-looking address in a copy of the skill', () => {
    const copy = read(SKILL).replace('192.0.2.10', '100.101.102.103');
    expect(copy).not.toBe(read(SKILL));
    expect(machineFacts(copy)).toEqual(['100.101.102.103']);
  });

  it.each([
    ['a private address', 'the gateway is 10.0.0.1 here', ['10.0.0.1']],
    ['a tailnet name with no placeholder', 'open https://client-box.example-tailnet.ts.net now', ['client-box.example-tailnet.ts.net']],
    ['a Linux home path', 'state in /home/someone/.local/state', ['/home/someone']],
    ['a macOS home path', 'state in /Users/someone/Library', ['/Users/someone']],
    ['a Windows home path', 'state in C:\\Users\\someone\\AppData', ['C:\\Users\\someone']],
  ])('reports %s as a machine fact', (_what, text, facts) => {
    expect(machineFacts(text)).toEqual(facts);
  });

  it('accepts the documentation ranges, loopback and a name with a placeholder', () => {
    const text = [
      '192.0.2.7 198.51.100.0/24 203.0.113.9 127.0.0.2 0.0.0.0',
      '<instance>-<machine>.<tailnet>.ts.net and the suffix .ts.net',
      '/home/<name>/.config and C:\\Users\\<name>',
    ].join('\n');
    expect(machineFacts(text)).toEqual([]);
  });
});
