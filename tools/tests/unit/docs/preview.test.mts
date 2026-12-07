import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { PREVIEW_HOST, PREVIEW_PORT, resolvePath, startPreview, withoutBase } from '../../../docs/preview.mts';

const FILES = new Set(['/d/index.html', '/d/guide.html', '/d/basics/index.html', '/d/assets/app.js']);
const has = (path: string): boolean => FILES.has(path);

describe('resolvePath', () => {
  it('serves the html file of a clean URL', () => {
    expect(resolvePath('/d', '/guide', has)).toBe('/d/guide.html');
  });
  it('serves the index file of a folder URL', () => {
    expect([resolvePath('/d', '/', has), resolvePath('/d', '/basics/', has)]).toEqual(['/d/index.html', '/d/basics/index.html']);
  });
  it('serves an asset by its own name', () => {
    expect(resolvePath('/d', '/assets/app.js?v=1', has)).toBe('/d/assets/app.js');
  });
  it('refuses a path outside the build folder', () => {
    expect(resolvePath('/d', '/../etc/passwd', () => true)).toBeNull();
  });
});

describe('withoutBase', () => {
  it('strips the site base path from a request path', () => {
    expect([withoutBase('/framework/'), withoutBase('/framework/assets/app.js'), withoutBase('/basics/')]).toEqual(['/', '/assets/app.js', '/basics/']);
  });
});

describe('startPreview', () => {
  const servers: { close(): void }[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
  });

  async function site(): Promise<string> {
    const dist = await tmpDir();
    mkdirSync(join(dist, 'basics'));
    writeFileSync(join(dist, 'index.html'), 'home');
    writeFileSync(join(dist, 'basics/routing.html'), 'routing');
    return dist;
  }

  it('listens on the loopback address only', async () => {
    const server = await startPreview(await site(), 0);
    servers.push(server);
    expect([PREVIEW_HOST, PREVIEW_PORT, (server.address() as AddressInfo).address]).toEqual(['127.0.0.1', 5181, '127.0.0.1']);
  });
  it('answers a clean URL with its page', async () => {
    const server = await startPreview(await site(), 0);
    servers.push(server);
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/basics/routing`);
    expect([response.status, await response.text()]).toEqual([200, 'routing']);
  });
  it('fails when the port is taken', async () => {
    const dist = await site();
    const first = await startPreview(dist, 0);
    servers.push(first);
    await expect(startPreview(dist, (first.address() as AddressInfo).port)).rejects.toThrow(/docs\.preview: cannot listen on 127\.0\.0\.1/);
  });
});
