import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { devTags, foreignItems, MACHINE_DEFAULTS, policyDifference, readMachineFile, tailnetPolicy } from '../../../src/index.mts';

const FACTS = { machineDir: '/home/dev/.config/launchwright', hostName: 'bench', nodeBinary: '/usr/bin/node', platform: 'linux' as const };
const MACHINE = readMachineFile(null, FACTS, parse);
const TAGS = devTags(MACHINE);

/** The default policy of a new tailnet, from the Tailscale page "Allow all (default ACL)". */
const NEW_TAILNET = {
  acls: [{ action: 'accept', src: ['*'], dst: ['*:*'] }],
  ssh: [{ action: 'check', src: ['autogroup:member'], dst: ['autogroup:self'], users: ['autogroup:nonroot', 'root'] }],
};

describe('devTags', () => {
  it('gives the surface, broker and host tags of the machine once each', () => {
    expect(TAGS).toEqual([...MACHINE_DEFAULTS.tags, ...MACHINE_DEFAULTS.fleet.brokerTags, ...MACHINE_DEFAULTS.fleet.hostTags]);
  });
});

describe('foreignItems', () => {
  it('finds nothing foreign in the default policy of a new tailnet', () => {
    expect(foreignItems(NEW_TAILNET, TAGS)).toEqual([]);
  });

  it('finds nothing foreign in the dev policy itself', () => {
    expect(foreignItems(tailnetPolicy(MACHINE, [443]), TAGS)).toEqual([]);
  });

  it('accepts grants and acls rules between members, the dev tags and every device', () => {
    const live = {
      grants: [{ src: ['*'], dst: ['*'], ip: ['*'] }],
      acls: [{ action: 'accept', src: ['autogroup:member'], dst: ['tag:dev:443', 'tag:dev-broker:*'], proto: 'tcp' }],
      tagOwners: { 'tag:dev': ['owner@example.com'] },
    };
    expect(foreignItems(live, TAGS)).toEqual([]);
  });

  it('lists each tag, group, host alias, posture and non-default SSH rule as one item', () => {
    const live = {
      groups: { 'group:ops': ['ops@example.com'] },
      hosts: { db: '192.0.2.40' },
      postures: { 'posture:latest': ['node:tsVersion >= "1.80"'] },
      tagOwners: { 'tag:dev': ['group:ops'], 'tag:prod': ['autogroup:member'] },
      ssh: [{ action: 'accept', src: ['autogroup:member'], dst: ['tag:dev'], users: ['root'] }],
    };
    expect(foreignItems(live, TAGS)).toEqual([
      'groups group:ops: ["ops@example.com"]',
      'hosts db: "192.0.2.40"',
      'postures posture:latest: ["node:tsVersion >= \\"1.80\\""]',
      'tagOwners tag:dev: ["group:ops"]',
      'tagOwners tag:prod: ["autogroup:member"]',
      'ssh {"action":"accept","dst":["tag:dev"],"src":["autogroup:member"],"users":["root"]}',
    ]);
  });

  it('lists a rule that names another source, destination or field', () => {
    const live = {
      grants: [
        { src: ['autogroup:member'], dst: ['192.0.2.0/24'], ip: ['*'] },
        { src: ['autogroup:member'], dst: ['tag:dev'], app: { 'example.com/cap/admin': [{}] } },
      ],
      acls: [{ action: 'accept', src: ['autogroup:admin'], dst: ['tag:dev:*'] }],
    };
    expect(foreignItems(live, TAGS)).toEqual([
      'grants {"dst":["192.0.2.0/24"],"ip":["*"],"src":["autogroup:member"]}',
      'grants {"app":{"example.com/cap/admin":[{}]},"dst":["tag:dev"],"src":["autogroup:member"]}',
      'acls {"action":"accept","dst":["tag:dev:*"],"src":["autogroup:admin"]}',
    ]);
  });

  it('lists a section that the dev policy does not know, and skips an empty one', () => {
    expect(foreignItems({ nodeAttrs: [{ target: ['*'], attr: ['funnel'] }], groups: {}, tests: [] }, TAGS)).toEqual(['nodeAttrs {"attr":["funnel"],"target":["*"]}']);
  });
});

describe('policyDifference', () => {
  it('lists the items that the write removes, then the items that it adds', () => {
    const dev = tailnetPolicy(MACHINE, [443]);
    expect(policyDifference(NEW_TAILNET, dev)).toEqual([
      { change: '-', section: 'acls', text: '{"action":"accept","dst":["*:*"],"src":["*"]}' },
      { change: '-', section: 'ssh', text: '{"action":"check","dst":["autogroup:self"],"src":["autogroup:member"],"users":["autogroup:nonroot","root"]}' },
      ...TAGS.map((tag) => ({ change: '+', section: 'tagOwners', text: `${tag}: ["autogroup:member"]` })),
      { change: '+', section: 'grants', text: '{"dst":["tag:dev","tag:dev-broker"],"ip":["*"],"src":["autogroup:member"]}' },
      { change: '+', section: 'grants', text: '{"dst":["tag:dev-broker"],"ip":["tcp:443"],"src":["tag:dev-gpu"]}' },
    ]);
  });

  it('gives no change for a live policy that equals the dev policy in another key order', () => {
    const dev = tailnetPolicy(MACHINE, [443]);
    const live = { grants: [...(dev.grants as object[])].map((g) => Object.fromEntries(Object.entries(g).reverse())), tagOwners: dev.tagOwners };
    expect(policyDifference(live, dev)).toEqual([]);
  });
});
