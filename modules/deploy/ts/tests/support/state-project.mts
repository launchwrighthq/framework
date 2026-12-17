// A project with one infra step that keeps the state of root `app` on the fake state driver, with
// one fake storage mirror, for the tests of `lw deploy state`.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SealedBox } from '@launchwrighthq/secrets';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { ObjectStateMirror } from '../../src/services/state-mirror-store.mts';
import { FakeTerraform } from '../../src/testing/fakes.mts';
import { makeState, type StateInput } from './state-files.mts';

export const SEAL = Buffer.alloc(32, 7).toString('base64');
export const REF = { project: 'acme', environment: 'production', root: 'app' };
/** The time that the fake mirror store gives each object it holds. */
export const STORED_AT = new Date('2026-12-15T10:00:00.000Z');

const ENVIRONMENTS = (required: boolean, extra: string): string => `
[environments.production]

[[environments.production.steps]]
kind = "infra"
roots = ["infra/app"]

[environments.production.steps.state]
driver = "fake"
dir = "state"
project = "acme"
${extra}
[[environments.production.steps.state.mirrors]]
name = "copy"
driver = "fake"
required = ${required}
`;

export interface StateProject {
  root: string;
  tf: FakeTerraform;
  storage: FakeStorageDriver;
  /** The mirror `copy` on the same storage, to put copies there before a command runs. */
  mirror: ObjectStateMirror;
}

/**
 * The project folder, a primary that holds `primary` and a mirror that holds the copies of
 * `copies`. `stateSettings` adds lines to the state table of the primary, such as `seed = true`.
 */
export async function stateProject(opts: { required?: boolean; primary?: StateInput | null; copies?: StateInput[]; stateSettings?: string } = {}): Promise<StateProject> {
  const root = await tmpDir();
  await mkdir(join(root, 'deploy'), { recursive: true });
  await mkdir(join(root, 'infra', 'app'), { recursive: true });
  await writeFile(join(root, 'deploy', 'environments.toml'), ENVIRONMENTS(opts.required ?? true, opts.stateSettings ?? ''));
  await writeFile(join(root, 'deploy', 'targets.toml'), 'project = "acme"\n\n[targets.web]\ndriver = "fake"\n');
  const tf = new FakeTerraform();
  tf.state = opts.primary === null ? null : makeState(opts.primary ?? { serial: 5 });
  const storage = new FakeStorageDriver({}, { clock: () => STORED_AT });
  const mirror = new ObjectStateMirror({ name: 'copy', storage, box: new SealedBox({ key: SEAL }), prefix: 'acme/production' });
  for (const copy of opts.copies ?? []) await mirror.write(REF, makeState(copy), { run: 'r-setup' });
  return { root, tf, storage, mirror };
}
