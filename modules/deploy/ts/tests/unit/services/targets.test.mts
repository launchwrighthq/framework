import { describe, expect, it } from 'vitest';
import type { EarlierStep } from '../../../src/drivers/step/contract.mts';
import { parseTargets, resolveNodesFrom, targetSettings } from '../../../src/services/targets.mts';

// SSH ports of the fake gateways; no test opens a socket.
const GW_PORT = 2222;
const SSH_PORT = 22;
const GATEWAYS = [
  { name: 'gw1', ipv4s: ['198.51.100.1', '198.51.100.2'], ssh: { port: GW_PORT, user: 'admin' } },
  { name: 'gw2', ipv4s: ['198.51.100.3'], ssh: { port: '2200', user: 'ops' } },
];
const SPEC = { output: 'infra.production.mail_gateways', name: 'name', host: 'ipv4s.0' };
const infra = (gateways: unknown): EarlierStep[] => [{ name: 'infra', kind: 'infra', state: 'changed', outputs: { 'infra.production.mail_gateways': gateways } }];

describe('resolveNodesFrom', () => {
  it('gives one node per entry with its first IPv4 as host, its index and its whole entry', () => {
    expect(resolveNodesFrom('gateways', SPEC, infra(GATEWAYS))).toEqual([
      { name: 'gw1', host: GATEWAYS[0]?.ipv4s[0], port: SSH_PORT, index: 1, entry: GATEWAYS[0] },
      { name: 'gw2', host: GATEWAYS[1]?.ipv4s[0], port: SSH_PORT, index: 2, entry: GATEWAYS[1] },
    ]);
  });

  it('reads the port and the user from their paths', () => {
    const nodes = resolveNodesFrom('gateways', { ...SPEC, port: 'ssh.port', user: 'ssh.user' }, infra(GATEWAYS));
    expect(nodes.map((n) => [n.port, n.user])).toEqual([
      [GATEWAYS[0]?.ssh.port, GATEWAYS[0]?.ssh.user],
      [Number(GATEWAYS[1]?.ssh.port), GATEWAYS[1]?.ssh.user],
    ]);
  });

  it('gives no node for an empty list', () => {
    expect(resolveNodesFrom('gateways', SPEC, infra([]))).toEqual([]);
  });

  it('fails with deploy.target.nodes_from for two entries of one name', () => {
    expect(() => resolveNodesFrom('gateways', SPEC, infra([GATEWAYS[0], { ...GATEWAYS[1], name: 'gw1' }]))).toThrow(expect.objectContaining({ code: 'deploy.target.nodes_from', context: expect.objectContaining({ node: 'gw1' }) }));
  });

  it('fails with deploy.target.nodes_from for a missing output, a value that is not a list, and an entry without a host', () => {
    for (const earlier of [[], infra({ gw1: GATEWAYS[0] }), infra([{ name: 'gw1', ipv4s: [] }])]) {
      expect(() => resolveNodesFrom('gateways', SPEC, earlier)).toThrow(expect.objectContaining({ code: 'deploy.target.nodes_from' }));
    }
  });

  it('fails with deploy.target.nodes_from_waits for an output that an earlier plan declares pending', () => {
    const earlier: EarlierStep[] = [{ name: 'routes', kind: 'compute', state: 'planned', outputs: {}, pending: ['*', 'env', 'gateways'] }];
    expect(() => resolveNodesFrom('gateways', { ...SPEC, output: 'routes.gateways' }, earlier)).toThrow(
      expect.objectContaining({ code: 'deploy.target.nodes_from_waits', context: { target: 'gateways', waits: 'routes.gateways' } }),
    );
  });
});

describe('parseTargets nodesFrom', () => {
  const FILE = 'project = "acme"\n[targets.gateways]\ndriver = "ssh-nodes"\nnodesFrom = { output = "infra.production.mail_gateways", name = "name", host = "ipv4s.0" }\n';

  it('keeps nodesFrom out of the driver settings', () => {
    const file = parseTargets(FILE);
    expect([file.targets.gateways?.nodesFrom, targetSettings(file, 'gateways', [])]).toEqual([SPEC, { target: 'gateways', project: 'acme' }]);
  });

  it('refuses nodesFrom beside hosts', () => {
    expect(() => parseTargets(`${FILE}hosts = ["h1"]\n[servers.h1]\nhost = "h1"\n`)).toThrow(expect.objectContaining({ code: 'deploy.targets.invalid' }));
  });
});
