import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import type { StateVersion } from '../../../src/drivers/tfstate/contract.mts';
import { awsTargetConfig } from '../../../src/services/aws-target-config.mts';
import { compareCopies, type StateRestoreInput, restoreState, type StateCommandOptions, stateStatus } from '../../../src/services/state-commands.mts';
import { parseState, withSerial } from '../../../src/services/state-file.mts';
import { syncMirrors } from '../../../src/services/state-mirrors.mts';
import { makeState } from '../../support/state-files.mts';
import { REF, SEAL, STORED_AT, type StateProject, stateProject } from '../../support/state-project.mts';

function options(p: StateProject, lines: string[] = [], extra: Partial<StateCommandOptions> = {}): StateCommandOptions {
  return {
    root: p.root,
    env: { TFSTATE_SEAL_KEY: SEAL },
    run: 'r-test',
    log: (line) => lines.push(line),
    awsTarget: async () => undefined,
    terraform: () => p.tf,
    state: { storageFor: () => p.storage },
    ...extra,
  };
}

function restore(input: Partial<StateRestoreInput> & Pick<StateRestoreInput, 'source'>): StateRestoreInput & { asked: number } {
  const out = { root: 'app', force: false, asked: 0, ...input, confirm: async () => true };
  out.confirm = async () => {
    out.asked += 1;
    return input.confirm === undefined ? true : input.confirm();
  };
  return out;
}

const PRIMARY = { lineage: 'l-a', serial: 5, sha256: 'aa' };
const v = (serial: number, sha256 = 'aa', lineage = 'l-a'): StateVersion => ({ lineage, serial, sha256 });

describe('compareCopies', () => {
  it.each([
    ['ok', PRIMARY, [v(4, 'bb'), v(5)]],
    ['behind', PRIMARY, [v(3, 'cc'), v(4, 'bb')]],
    ['diverged', PRIMARY, [v(5, 'bb')]],
    ['diverged', PRIMARY, [v(6, 'dd')]],
    ['lineage', PRIMARY, [v(5, 'aa', 'l-b')]],
    ['missing', PRIMARY, []],
    ['ok', null, []],
    ['diverged', null, [v(2)]],
  ] as const)('gives %s for a mirror against the primary', (status, primary, versions) => {
    expect(compareCopies(primary, versions)).toBe(status);
  });
});

describe('stateStatus', () => {
  it('reports a required mirror one serial back as behind and not ok', async () => {
    const p = await stateProject({ primary: { serial: 5 }, copies: [{ serial: 4 }] });
    const r = await stateStatus('production', options(p));
    expect(r).toEqual({
      ok: false,
      rows: [
        { root: 'app', store: 'primary', role: 'primary', required: true, lineage: 'lineage-a', serial: 5, status: 'ok' },
        { root: 'app', store: 'copy', role: 'mirror', required: true, lineage: 'lineage-a', serial: 4, time: STORED_AT.toISOString(), status: 'behind' },
      ],
    });
  });

  it('stays ok when only an optional mirror is behind', async () => {
    const p = await stateProject({ required: false, primary: { serial: 5 }, copies: [{ serial: 4 }] });
    expect((await stateStatus('production', options(p))).ok).toBe(true);
  });

  it('inits and pulls the primary and writes nothing to a store', async () => {
    const p = await stateProject({ primary: { serial: 5 }, copies: [{ serial: 4 }] });
    const keys = [...p.storage.objects.keys()];
    await stateStatus('production', options(p));
    expect([p.tf.calls.map((c) => c.verb), [...p.storage.objects.keys()]]).toEqual([['init', 'state-pull'], keys]);
  });

  it('reports the aws target of the name with its mode as the root', async () => {
    const p = await stateProject({ primary: { serial: 2 }, copies: [] });
    const source = join(p.root, 'tf');
    await mkdir(join(source, 'fargate'), { recursive: true });
    await writeFile(join(source, 'fargate', 'main.tf'), 'terraform {}\n');
    const cfg = awsTargetConfig.parse({ region: 'eu-central-1', target: 'web', project: 'acme', root: p.root, terraformSource: source, state: { driver: 'fake', dir: 'state' } });
    const r = await stateStatus('web', options(p, [], { awsTarget: async (name) => (name === 'web' ? cfg : undefined) }));
    expect(r.rows).toEqual([{ root: 'fargate', store: 'primary', role: 'primary', required: true, lineage: 'lineage-a', serial: 2, status: 'ok' }]);
  });

  it('refuses a name that is no environment and no aws target', async () => {
    const p = await stateProject();
    await expect(stateStatus('nowhere', options(p))).rejects.toMatchObject({ code: 'deploy.state.unknown' });
  });
});

describe('restoreState', () => {
  it('pushes the opened mirror copy without force as the next serial and prints both lineages and serials', async () => {
    const p = await stateProject({ primary: { serial: 3, resources: 0 }, copies: [{ serial: 4, resources: 2 }] });
    const lines: string[] = [];
    const input = restore({ source: { mirror: 'copy' } });
    const r = await restoreState('production', input, options(p, lines));
    // Serial 5 is one above the newest copy (4), the highest serial of the stores.
    expect([r, input.asked, p.tf.calls.filter((c) => c.verb === 'state-push').map((c) => c.force), sha256(p.tf.state as Uint8Array)]).toEqual([
      { status: 'pushed', root: 'app', serial: 5, writes: [{ mirror: 'copy', root: 'app', serial: 5, status: 'written' }] },
      1,
      [false],
      sha256(withSerial(makeState({ serial: 4, resources: 2 }), 5)),
    ]);
    expect(lines.slice(0, 4)).toEqual(['root app', 'source mirror copy: lineage lineage-a, serial 4', 'primary: lineage lineage-a, serial 3', 'the restored state gets serial 5 or above']);
  });

  it('pushes a lower serial with -force only when force is set, as the serial above the primary', async () => {
    const p = await stateProject({ primary: { serial: 9 }, copies: [{ serial: 4 }, { serial: 6 }] });
    const refused = restore({ source: { mirror: 'copy', serial: 4 } });
    await expect(restoreState('production', refused, options(p))).rejects.toMatchObject({ code: 'deploy.state.restore' });
    const forced = restore({ source: { mirror: 'copy', serial: 4 }, force: true });
    await restoreState('production', forced, options(p));
    expect([refused.asked, forced.asked, p.tf.calls.filter((c) => c.verb === 'state-push').map((c) => c.force), sha256(p.tf.state as Uint8Array)]).toEqual([
      0,
      1,
      [true],
      sha256(withSerial(makeState({ serial: 4 }), 10)),
    ]);
  });

  it('leaves every mirror ok after a forced restore of an older copy, and a later sync writes nothing', async () => {
    const p = await stateProject({ primary: { serial: 9 }, copies: [{ serial: 4 }, { serial: 9 }] });
    await restoreState('production', restore({ source: { mirror: 'copy', serial: 4 }, force: true }), options(p));
    const keys = [...p.storage.objects.keys()];
    const status = await stateStatus('production', options(p));
    const writes = await syncMirrors([p.mirror], REF, p.tf.state as Uint8Array, 'r-next');
    expect([status.ok, status.rows.map((row) => [row.store, row.serial, row.status]), writes.map((w) => w.status), [...p.storage.objects.keys()]]).toEqual([
      true,
      [
        ['primary', 10, 'ok'],
        ['copy', 10, 'ok'],
      ],
      ['present'],
      keys,
    ]);
  });

  it('refuses without force a copy of the primary serial with other content', async () => {
    const p = await stateProject({ primary: { serial: 4, resources: 1 }, copies: [{ serial: 4, resources: 3 }] });
    await expect(restoreState('production', restore({ source: { mirror: 'copy' } }), options(p))).rejects.toMatchObject({ code: 'deploy.state.restore', context: { serial: 4, primarySerial: 4 } });
  });

  it('pushes a state file and writes it to each mirror', async () => {
    const p = await stateProject({ primary: null, copies: [] });
    const file = join(await tmpDir(), 'terraform.tfstate');
    await writeFile(file, makeState({ serial: 7 }));
    const r = await restoreState('production', restore({ source: { file } }), options(p));
    expect([r.writes, (await p.mirror.versions(REF)).map((x) => x.serial)]).toEqual([[{ mirror: 'copy', root: 'app', serial: 7, status: 'written' }], [7]]);
  });

  it('seeds an empty primary through its store with the source lineage, and pushes nothing', async () => {
    const p = await stateProject({ primary: null, copies: [{ serial: 4, lineage: 'l-src' }], stateSettings: 'seed = true\nfixedLineage = true' });
    const r = await restoreState('production', restore({ source: { mirror: 'copy' } }), options(p));
    const seeded = parseState(readFileSync(join(p.root, 'state', 'production', 'app.tfstate')));
    expect([r.status, p.tf.calls.some((c) => c.verb === 'state-push'), seeded.lineage, seeded.serial, r.writes.map((w) => `${w.mirror} ${w.status} ${w.serial}`)]).toEqual([
      'pushed',
      false,
      'l-src',
      5,
      ['copy written 5'],
    ]);
  });

  it('refuses a forced restore of another lineage into a primary that keeps its lineage, before any push', async () => {
    const p = await stateProject({ primary: { serial: 3, lineage: 'l-held' }, copies: [{ serial: 4, lineage: 'l-src' }], stateSettings: 'fixedLineage = true' });
    const r = restoreState('production', restore({ source: { mirror: 'copy' }, force: true }), options(p));
    await expect(r).rejects.toMatchObject({ code: 'deploy.state.restore', context: { lineage: 'l-src', primaryLineage: 'l-held' } });
    expect(p.tf.calls.some((c) => c.verb === 'state-push')).toBe(false);
  });

  it('pushes a confirmed forced restore only when the primary holds the confirmed lineage', async () => {
    const p = await stateProject({ primary: { serial: 3, lineage: 'l-held' }, copies: [{ serial: 4, lineage: 'l-src' }] });
    const wrong = restoreState('production', restore({ source: { mirror: 'copy' }, force: true, expectPrimary: 'none' }), options(p));
    await expect(wrong).rejects.toMatchObject({ code: 'deploy.state.restore', context: { held: 'l-held', confirmed: 'none' } });
    const r = await restoreState('production', restore({ source: { mirror: 'copy' }, force: true, expectPrimary: 'l-held' }), options(p));
    expect([r.status, p.tf.calls.filter((c) => c.verb === 'state-push').length]).toEqual(['pushed', 1]);
  });

  it('pushes nothing when the operator does not confirm', async () => {
    const p = await stateProject({ primary: { serial: 3 }, copies: [{ serial: 4 }] });
    const r = await restoreState('production', restore({ source: { mirror: 'copy' }, confirm: async () => false }), options(p));
    expect([r.status, p.tf.calls.some((c) => c.verb === 'state-push'), sha256(p.tf.state as Uint8Array)]).toEqual(['cancelled', false, sha256(makeState({ serial: 3 }))]);
  });

  it('refuses an unknown mirror and an unknown root', async () => {
    const p = await stateProject({ copies: [{ serial: 4 }] });
    await expect(restoreState('production', restore({ source: { mirror: 'other' } }), options(p))).rejects.toMatchObject({ code: 'deploy.state.unknown-mirror' });
    await expect(restoreState('production', restore({ root: 'data', source: { mirror: 'copy' } }), options(p))).rejects.toMatchObject({ code: 'deploy.state.root' });
  });
});
