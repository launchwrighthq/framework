import { describe, expect, it } from 'vitest';
import type { HostScriptRequest } from '../../../src/drivers/step/host-script.mts';
import { runNodeScripts } from '../../../src/services/node-scripts.mts';
import type { SshSession } from '../../../src/services/ssh.mts';
import { NodeFilesHost } from '../../support/node-files-host.mts';

function node(): { host: NodeFilesHost; session: SshSession } {
  const host = new NodeFilesHost();
  return { host, session: { exec: async (command, opts = {}) => host.exec(command, opts.stdin), close: async () => undefined } };
}

const REQ: HostScriptRequest = { dir: '/var/tmp/gw', files: [{ name: 'gateway.sh', content: '# gw\n' }], runs: [{ name: 'gateway.sh', args: ['--install'], sudo: true }], env: {} };

describe('runNodeScripts', () => {
  it('copies the files and runs each script, and reads no placeholder without env', async () => {
    const { host, session } = node();
    let reads = 0;
    const lines = await runNodeScripts(session, 'gw1', REQ, async () => (reads++, {}));
    expect([host.files.get('/var/tmp/gw/gateway.sh'), host.scriptRuns, lines, reads]).toEqual(['# gw\n', ["cd '/var/tmp/gw' && sudo -n bash './gateway.sh' '--install'"], ['ran ./gateway.sh'], 0]);
  });

  it('fills the placeholder parts and leaves an unknown one empty', async () => {
    const { host, session } = node();
    const env = { DIR: [{ placeholder: 'dir' as const }, '/x'], REL: [{ placeholder: 'release' as const }], IP: ['198.51.100.1'] };
    await runNodeScripts(session, 'gw1', { ...REQ, env }, async () => ({ dir: '/srv/acme' }));
    expect(host.scriptRuns).toEqual(["cd '/var/tmp/gw' && sudo -n env DIR='/srv/acme/x' REL='' IP='198.51.100.1' bash './gateway.sh' '--install'"]);
  });

  it('keeps the braces of a text part as they are', async () => {
    const { host, session } = node();
    const env = { PEERS: ['{}'], TF: ['path={dir}'] };
    await runNodeScripts(session, 'gw1', { ...REQ, env }, async () => ({ dir: '/srv/acme' }));
    expect(host.scriptRuns).toEqual(["cd '/var/tmp/gw' && sudo -n env PEERS='{}' TF='path={dir}' bash './gateway.sh' '--install'"]);
  });

  it('stops at a failed script with deploy.step.host-script', async () => {
    const { host, session } = node();
    host.failScript = 'gateway.sh';
    await expect(runNodeScripts(session, 'gw1', REQ, async () => ({}))).rejects.toMatchObject({ code: 'deploy.step.host-script', context: { node: 'gw1', script: 'gateway.sh', code: 3 } });
  });

  it('skips a script whose creates path exists on the node, and checks it with sudo for a sudo script', async () => {
    const { host, session } = node();
    host.files.set('/opt/acme/.made', '');
    const lines = await runNodeScripts(session, 'gw1', { ...REQ, runs: [{ name: 'gateway.sh', args: [], sudo: true, creates: '/opt/acme/.made' }] }, async () => ({}));
    expect([lines, host.scriptRuns, host.commands.filter((c) => c.includes('test -e'))]).toEqual([['skip ./gateway.sh, /opt/acme/.made exists'], [], ["sudo -n test -e '/opt/acme/.made'"]]);
  });

  it('runs a script whose creates path is absent on the node', async () => {
    const { host, session } = node();
    const lines = await runNodeScripts(session, 'gw1', { ...REQ, runs: [{ name: 'gateway.sh', args: [], sudo: false, creates: '/opt/acme/.made' }] }, async () => ({}));
    expect([lines, host.scriptRuns]).toEqual([['ran ./gateway.sh'], ["cd '/var/tmp/gw' && bash './gateway.sh'"]]);
  });
});
