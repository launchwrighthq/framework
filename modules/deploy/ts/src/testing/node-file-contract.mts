import { moduleFixture } from '@launchwrighthq/kernel';
import { defineContract, runContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { type DeployTarget, type NodeFileWriter, TARGET_SPEC_VERSION } from '../drivers/target/contract.mts';
import { contentDigest } from '../services/node-files.mts';

/** The file path of the cases. No driver reads it. */
const PATH = '/opt/contract/node.env';
const FIRST = 'MODE=first\n';
const SECOND = 'MODE=second\n';

/** A target that writes node files over SSH, such as `compose-ssh` and `ssh-nodes`. */
export type NodeFileTarget = DeployTarget & NodeFileWriter;

/**
 * The node file contract of a target driver on node `node`: no file before the first write, the
 * sha256 of the content after it, a second write that replaces the content, and a file of an
 * owner that `sudo` reads.
 */
export function nodeFileContract(node: string) {
  return defineContract<NodeFileTarget>(
    'deploy.target.node-file',
    TARGET_SPEC_VERSION,
    [
      {
        name: 'gives no path and no digest before the first write',
        async run(d) {
          expect([await d.pathExists(node, PATH), await d.fileDigest(node, PATH)]).toEqual([false, null]);
        },
      },
      {
        name: 'writes the content and gives its sha256 digest',
        async run(d) {
          await d.writeNodeFile(node, { path: PATH, content: FIRST });
          expect([await d.pathExists(node, PATH), await d.fileDigest(node, PATH)]).toEqual([true, contentDigest(FIRST)]);
        },
      },
      {
        name: 'replaces the content on a second write',
        async run(d) {
          await d.writeNodeFile(node, { path: PATH, content: FIRST });
          await d.writeNodeFile(node, { path: PATH, content: SECOND });
          expect(await d.fileDigest(node, PATH)).toBe(contentDigest(SECOND));
        },
      },
      {
        name: 'reads the file of another owner with sudo',
        async run(d) {
          await d.writeNodeFile(node, { path: PATH, content: FIRST, mode: '0644', owner: 'root:root' });
          expect([await d.pathExists(node, PATH, { sudo: true }), await d.fileDigest(node, PATH, { sudo: true })]).toEqual([true, contentDigest(FIRST)]);
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/target.node-file.cases.json') },
  );
}

/** Registers the node file contract for a target driver. `factory` gives a new target for each case, and `node` names one of its nodes. */
export function runNodeFileContract(factory: () => NodeFileTarget | Promise<NodeFileTarget>, opts: { node: string }): void {
  runContract(nodeFileContract(opts.node), factory);
}
