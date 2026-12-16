// `lw deploy state restore` on the stub terraform binary in a real child process.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { restoreState } from '../../../src/services/state-commands.mts';
import { CliTerraformRunner } from '../../../src/services/terraform.mts';
import { filesHolding, makeState } from '../../support/state-files.mts';
import { SEAL, stateProject } from '../../support/state-project.mts';

const STUB = join(import.meta.dirname, '..', '..', 'support', 'bin', 'terraform');
/** A value that only the restored state body holds. */
const MARK = 'restore-body-mark-4e81d2';

describe('restoreState (stub terraform)', () => {
  it('keeps every byte of the restored state out of the log, the result, the argv and the temp files', async () => {
    const p = await stateProject({ copies: [{ serial: 4, secret: MARK }] });
    const stubDir = await tmpDir();
    const binary = join(stubDir, 'terraform');
    copyFileSync(STUB, binary);
    const log = join(stubDir, 'calls.log');
    const primary = join(stubDir, 'primary.tfstate');
    writeFileSync(primary, makeState({ serial: 6 }));
    const lines: string[] = [];
    const result = await restoreState(
      'production',
      { root: 'app', source: { mirror: 'copy' }, force: true, confirm: async () => true },
      {
        root: p.root,
        env: { TFSTATE_SEAL_KEY: SEAL },
        run: 'r-restore',
        log: (line) => lines.push(line),
        awsTarget: async () => undefined,
        terraform: () => new CliTerraformRunner({ binary, env: { TF_STUB_LOG: log, TF_STUB_STATE: primary } }),
        state: { storageFor: () => p.storage },
      },
    );
    // The stub took the body on stdin: the primary file holds the mark, and nothing else does.
    expect([readFileSync(primary, 'utf8').includes(MARK), readFileSync(`${log}.push`, 'utf8').trim(), result.serial]).toEqual([true, 'force', 7]);
    expect(JSON.stringify({ lines, result })).not.toContain(MARK);
    expect(readFileSync(log, 'utf8')).not.toContain(MARK);
    expect([...p.storage.objects.values()].filter((o) => Buffer.from(o.bytes).includes(MARK))).toEqual([]);
    expect(filesHolding(tmpdir(), MARK, [stubDir])).toEqual([]);
  });

  it('keeps the lineage of the source when it restores into an empty primary', async () => {
    const p = await stateProject({ copies: [{ serial: 4 }] });
    const stubDir = await tmpDir();
    const binary = join(stubDir, 'terraform');
    copyFileSync(STUB, binary);
    const log = join(stubDir, 'calls.log');
    const primary = join(stubDir, 'primary.tfstate');
    const result = await restoreState(
      'production',
      { root: 'app', source: { mirror: 'copy' }, force: false, confirm: async () => true },
      {
        root: p.root,
        env: { TFSTATE_SEAL_KEY: SEAL },
        run: 'r-restore',
        log: () => undefined,
        awsTarget: async () => undefined,
        terraform: () => new CliTerraformRunner({ binary, env: { TF_STUB_LOG: log, TF_STUB_STATE: primary, TF_STUB_PUSH: 'terraform' } }),
        state: { storageFor: () => p.storage },
      },
    );
    const held = JSON.parse(readFileSync(primary, 'utf8')) as { lineage: string; serial: number };
    // Terraform gives the first push into an empty store a new lineage; the second, forced push puts the source lineage back.
    expect([held.lineage, held.serial, result.serial, readFileSync(`${log}.push`, 'utf8').trim().split('\n')]).toEqual(['lineage-a', 6, 6, ['no-force', 'force']]);
    expect(result.writes.map((w) => `${w.mirror} ${w.status} ${w.serial}`)).toEqual(['copy written 6']);
  });
});
