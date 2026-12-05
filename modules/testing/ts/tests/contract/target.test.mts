// The testing.target contract for the targets that start no process here: fake, local (with a
// scripted lw test) and actions (with scripted git and gh). The devbox targets run the same suite
// against the stub client in tests/integration/drivers/target/devbox-client.test.mts.
import { runContract } from '@launchwrighthq/kernel/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe } from 'vitest';
import { ActionsTarget } from '../../src/drivers/target/actions.mts';
import { FakeTarget } from '../../src/drivers/target/fake.mts';
import { LocalTarget } from '../../src/drivers/target/local.mts';
import { fakeClock } from '../../src/services/fake-clock.mts';
import { encodeRecordLine } from '../../src/services/report.mts';
import { scenarioRecord, type TargetScenario, targetSuite } from '../../src/testing/contract.mts';
import { ghRun, logLine } from '../support/gh-run.mts';

const cwd = (): string => '/project';

describe('fake target', () => {
  runContract(
    targetSuite({
      cwd,
      arrange(target, s: TargetScenario) {
        const fake = target as FakeTarget;
        if (s === 'green' || s === 'red') {
          fake.code = s === 'green' ? 0 : 1;
          fake.output = ['lw test: plan'];
          fake.record = scenarioRecord(s);
        } else {
          fake.infra =
            s === 'unreachable'
              ? { code: 'unreachable', message: 'devbox verify: devbox is unreachable.' }
              : { code: 'devbox-64', message: 'devbox verify: DEVBOX_STRICT=1 refuses to run the gate on this machine. Nothing ran.' };
        }
        return fake;
      },
    }),
    () => new FakeTarget(),
  );
});

describe('local target', () => {
  runContract(
    targetSuite({
      cwd,
      arrange(_target, s: TargetScenario) {
        const record = scenarioRecord(s === 'red' ? 'red' : 'green');
        return new LocalTarget({}, {
          local: async (_args, io) => {
            io.out('lw test: report');
            io.out(encodeRecordLine(record));
            return record.exitCode;
          },
        });
      },
    }),
    () => new LocalTarget({}, { local: async () => 0 }),
  );
});

describe('actions target', () => {
  // The target downloads the record artifact into <cwd>/.lw/test-runs/actions/<run id>. The gate
  // also runs this suite with plain Vitest, where tmpDir() in a beforeAll hook throws.
  let root = '';
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lw-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });
  runContract(
    targetSuite({
      cwd: () => root,
      arrange(_target, s: TargetScenario) {
        const deps = { clock: fakeClock() };
        if (s === 'unreachable') return new ActionsTarget({}, { ...deps, exec: ghRun({ dispatch: { code: 1, lines: ['error connecting to api.github.com'] } }) });
        if (s === 'missing') return new ActionsTarget({}, { ...deps, exec: ghRun({ dispatch: { code: 1, lines: ['could not find any workflows named gate.yml'] } }) });
        const log = [logLine('test (1)', 'lw test: report')];
        return new ActionsTarget({}, { ...deps, exec: ghRun({ log, artifact: { 'record.json': JSON.stringify(scenarioRecord(s)) } }) });
      },
    }),
    () => new ActionsTarget({}, { clock: fakeClock(), exec: ghRun({}) }),
  );
});
