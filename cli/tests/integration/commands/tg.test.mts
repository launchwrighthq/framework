// `lw tg menu sync` in a project whose bot features come from a project provider. The Bot API is a
// loopback server that keeps the body of each call.
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../../src/main.mts';
import { capture, modproject } from '../../support/cli.mts';

const telegramPackage = fileURLToPath(new URL('../../../../modules/telegram/ts', import.meta.url));

const PROVIDER = [
  "import { provider } from '@launchwrighthq/kernel';",
  "import { defineFeature, TELEGRAM_FEATURES } from '@launchwrighthq/telegram';",
  'const product = defineFeature({',
  "  name: 'product',",
  '  commands: { version: () => undefined, order: () => undefined },',
  "  menu: [{ command: 'order', description: 'telegram.cmd.order', priority: 1 }, { command: 'version', description: 'telegram.cmd.product_version', priority: 2 }],",
  '});',
  "export default provider({ name: 'product', requires: ['telegram', 'storage'], register() {}, boot(app) { app.get(TELEGRAM_FEATURES).add(product); } });",
  '',
].join('\n');

/** A project with the telegram module, one bot on the Bot API at `apiUrl` and the provider above. */
async function telegramProject(apiUrl: string): Promise<string> {
  const root = await modproject();
  await symlink(telegramPackage, join(root, 'node_modules', '@launchwrighthq', 'telegram'));
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
  for (const name of ['telegram', 'http', 'queue', 'cache', 'i18n', 'rbac', 'secrets', 'storage']) pkg.dependencies[`@launchwrighthq/${name}`] = '0.1.0';
  await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg)}\n`);
  const telegram = { apiUrl, sessions: { default: 'memory' }, bots: { brand: { token: `111111:${'A'.repeat(32)}`, transport: 'polling' } } };
  const modules = { db: { driver: 'pglite', dataDir: join(root, '.lw', 'pg') }, queue: { default: 'fake' }, i18n: { locales: ['en'] }, secrets: { default: 'fake' }, storage: {}, telegram };
  await writeFile(join(root, 'launchwright.config.ts'), `export default { name: 'tgproject', modules: ${JSON.stringify(modules)} };\n`);
  await rm(join(root, 'apps/api/src/providers/app.provider.mts'));
  await mkdir(join(root, 'apps/api/src/providers'), { recursive: true });
  await writeFile(join(root, 'apps/api/src/providers/product.provider.mts'), PROVIDER);
  for (const args of [['db', 'diff', 'init'], ['db', 'migrate']]) {
    const io = capture();
    expect(await main(args, { cwd: root }), io.err.join('')).toBe(0);
    vi.restoreAllMocks();
  }
  return root;
}

describe('lw tg menu sync', () => {
  let server: Server | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    if (server) await new Promise((done) => server?.close(done));
    server = undefined;
  });

  it('writes the commands that a project provider adds, its own /version included', async () => {
    const calls: Array<{ method: string; body: unknown }> = [];
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        calls.push({ method: (req.url ?? '').split('/').at(-1) ?? '', body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') });
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true,"result":true}');
      });
    });
    await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
    const root = await telegramProject(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const io = capture();
    expect(await main(['tg', 'menu', 'sync'], { cwd: root }), io.err.join('')).toBe(0);
    const menu = calls.find((c) => c.method === 'setMyCommands')?.body as { commands: Array<{ command: string }> } | undefined;
    expect(menu?.commands.map((c) => c.command)).toEqual(['order', 'version']);
  });
});
