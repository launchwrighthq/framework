import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { temp } from '../../support/cli.mts';

const BEFORE = `export async function hold(proxy, payments, actor, order) {
  const sticky = await proxy.lease(actor.userId, true);
  const rotating = await proxy.lease(\`probe:\${order.id}\`, false, { country: 'DE', exclude: [sticky.proxy.id] });
  await payments.cancelSubscription(actor, order.id, false);
  await payments.cancelSubscription(actor, order.id);
  return proxy.lease(actor.userId, !order.rotate, {});
}
`;

const AFTER = `export async function hold(proxy, payments, actor, order) {
  const sticky = await proxy.lease(actor.userId, { sticky: true });
  const rotating = await proxy.lease(\`probe:\${order.id}\`, { sticky: false, country: 'DE', exclude: [sticky.proxy.id] });
  await payments.cancelSubscription(actor, order.id, { atPeriodEnd: false });
  await payments.cancelSubscription(actor, order.id);
  return proxy.lease(actor.userId, !order.rotate, {});
}
`;

type Codemod = (ctx: { root: string; from: string; to: string; out: (line: string) => void }) => Promise<void>;
const CODEMOD = fileURLToPath(new URL('../../../../codemods/0.17.0/050-option-objects.mjs', import.meta.url));

async function run(root: string): Promise<string[]> {
  const codemod = ((await import(pathToFileURL(CODEMOD).href)) as { default: Codemod }).default;
  const lines: string[] = [];
  await codemod({ root, from: '0.16.2', to: '0.17.0', out: (line: string) => lines.push(line) });
  return lines;
}

async function fixtureApp(): Promise<string> {
  const root = await temp();
  const file = join(root, 'apps/api/src/services/hold.mts');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, BEFORE);
  return root;
}

describe('codemod 0.17.0 option objects', () => {
  it('rewrites the literal switches of a fixture app and names the call it cannot rewrite', async () => {
    const root = await fixtureApp();
    expect(await run(root)).toEqual([
      '0.17.0 option objects: rewrote 3 calls in apps/api/src/services/hold.mts',
      '0.17.0 option objects: apps/api/src/services/hold.mts:6 passes a switch that is not true or false: move it into the option object by hand',
    ]);
    expect(await readFile(join(root, 'apps/api/src/services/hold.mts'), 'utf8')).toBe(AFTER);
  });

  it('rewrites nothing on a second run', async () => {
    const root = await fixtureApp();
    await run(root);
    await run(root);
    expect(await readFile(join(root, 'apps/api/src/services/hold.mts'), 'utf8')).toBe(AFTER);
  });
});
