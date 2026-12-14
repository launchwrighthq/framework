import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contentDigest, fileDigest, pathExists, withNodeSession, writeNodeFile } from '../../../src/services/node-files.mts';
import type { SshSession } from '../../../src/services/ssh.mts';
import { NodeFilesHost, nodeFilesClient } from '../../support/node-files-host.mts';

const ROUTES = '{"gw1":["198.51.100.1"]}\n';
const PATH = '/opt/acme/mail-gateways.json';
/** The SSH port of a node; the fake client opens no socket. */
const SSH_PORT = 22;

/** One NodeFilesHost behind an SSH session. */
function node(): { host: NodeFilesHost; session: SshSession } {
  const host = new NodeFilesHost();
  return { host, session: { exec: async (command, opts = {}) => host.exec(command, opts.stdin), close: async () => undefined } };
}

describe('writeNodeFile', () => {
  it('writes the content on stdin, never in a command line, with its mode and owner by sudo', async () => {
    const { host, session } = node();
    await writeNodeFile(session, 'h1', { path: PATH, content: ROUTES, mode: '0644', owner: 'root:root' });
    expect([host.files.get(PATH), host.modes.get(PATH), host.owners.get(PATH)]).toEqual([ROUTES, '0644', 'root:root']);
    expect(host.commands).toEqual([
      `sudo -n mkdir -p '/opt/acme' && umask 077 && sudo -n tee '${PATH}.new' > /dev/null && sudo -n chmod 0644 '${PATH}.new' && sudo -n chown 'root:root' '${PATH}.new' && sudo -n mv -f '${PATH}.new' '${PATH}'`,
    ]);
    expect(host.commands.join('\n')).not.toContain('198.51.100.1');
  });

  it('writes mode 0600 as the SSH user without sudo when no owner is given', async () => {
    const { host, session } = node();
    await writeNodeFile(session, 'h1', { path: PATH, content: ROUTES });
    expect([host.modes.get(PATH), host.owners.has(PATH), host.commands[0]?.includes('sudo')]).toEqual(['0600', false, false]);
  });

  it('refuses a relative path, a bad mode and a bad owner with deploy.node.file', async () => {
    const { session } = node();
    for (const file of [{ path: 'opt/x', content: '' }, { path: PATH, content: '', mode: '644x' }, { path: PATH, content: '', owner: 'root;rm' }]) {
      await expect(writeNodeFile(session, 'h1', file)).rejects.toMatchObject({ code: 'deploy.node.file' });
    }
  });

  it('fails with deploy.ssh.write when the node refuses the write', async () => {
    const { host, session } = node();
    host.noSudo = true;
    await expect(writeNodeFile(session, 'h1', { path: PATH, content: ROUTES, owner: 'root' })).rejects.toMatchObject({ code: 'deploy.ssh.write', context: { node: 'h1', path: PATH } });
  });
});

describe('fileDigest', () => {
  it('gives the digest of a written file, equal to contentDigest of its content, and null when absent', async () => {
    const { session } = node();
    expect(await fileDigest(session, 'h1', PATH)).toBeNull();
    await writeNodeFile(session, 'h1', { path: PATH, content: ROUTES });
    expect(await fileDigest(session, 'h1', PATH, { sudo: true })).toBe(contentDigest(ROUTES));
    expect(contentDigest(ROUTES)).toBe(`sha256:${createHash('sha256').update(ROUTES).digest('hex')}`);
  });
});

describe('pathExists', () => {
  it('tells a present path from an absent one', async () => {
    const { session } = node();
    await writeNodeFile(session, 'h1', { path: PATH, content: ROUTES });
    expect([await pathExists(session, 'h1', PATH), await pathExists(session, 'h1', '/opt/acme/none')]).toEqual([true, false]);
  });
});

describe('withNodeSession', () => {
  it('connects to the named node only and refuses an unknown one', async () => {
    const ssh = nodeFilesClient(['10.0.0.1']);
    const hosts = [{ name: 'gw1', host: '10.0.0.1', port: SSH_PORT, user: 'admin' }];
    expect(await withNodeSession(ssh, hosts, 'gateways', 'gw1', async () => 'done')).toBe('done');
    expect(ssh.connects).toEqual(hosts);
    await expect(withNodeSession(ssh, hosts, 'gateways', 'gw9', async () => 'done')).rejects.toMatchObject({ code: 'deploy.target.node' });
  });
});
