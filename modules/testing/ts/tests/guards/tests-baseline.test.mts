import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { baselineRoot } from '../../src/eslint/services/baseline.mts';

/**
 * The files of `directTime` on 2026-11-12, after the files that joined it after the spec left it.
 * A file leaves the baseline and never joins it. A path may leave this list; none joins it.
 */
const CEILING = new Set([
  'modules/api/ts/src/services/endpoint.mts',
  'modules/api/ts/src/services/idempotency.mts',
  'modules/api/ts/src/services/keys.mts',
  'modules/api/ts/src/services/oauth.mts',
  'modules/approvals/ts/src/services/approvals.mts',
  'modules/audit/py/src/launchwright/audit/services/record.py',
  'modules/cache/py/src/launchwright/cache/drivers/cache/memory.py',
  'modules/cache/py/src/launchwright/cache/services/guard.py',
  'modules/cache/py/src/launchwright/cache/testing/contract.py',
  'modules/cache/ts/src/testing/contract.mts',
  'modules/ci/ts/src/services/gate.mts',
  'modules/ci/ts/src/services/github.mts',
  'modules/ci/ts/src/services/process.mts',
  'modules/ci/ts/src/services/runner.mts',
  'modules/client/ts/src/react/services/renderer.mts',
  'modules/config/py/src/launchwright/config/services/reader.py',
  'modules/console/ts/src/services/preferences.mts',
  'modules/db/ts/src/services/columns.mts',
  'modules/deploy/ts/src/drivers/server/contabo.mts',
  'modules/deploy/ts/src/drivers/target/aws.mts',
  'modules/deploy/ts/src/services/releases.mts',
  'modules/deploy/ts/src/services/rollout.mts',
  'modules/deploy/ts/src/services/tenants.mts',
  'modules/dev/ts/src/services/ports.mts',
  'modules/dev/ts/src/services/tunnels.mts',
  'modules/edge/ts/src/drivers/objectStore/fastly.mts',
  'modules/edge/ts/src/drivers/signedUrl/bunny.mts',
  'modules/edge/ts/src/services/signed-url.mts',
  'modules/gpu/py/src/launchwright/gpu/cost/services/cost.py',
  'modules/gpu/py/src/launchwright/gpu/placement/services/loads.py',
  'modules/http/ts/src/services/limits.mts',
  'modules/kernel/ts/src/services/logger.mts',
  'modules/llm/py/src/launchwright/llm/services/errors.py',
  'modules/llm/py/src/launchwright/llm/services/manager.py',
  'modules/llm/py/src/launchwright/llm/services/prices.py',
  'modules/llm/py/src/launchwright/llm/services/prompt_store.py',
  'modules/lora/py/src/launchwright/lora/services/catalog.py',
  'modules/lora/ts/src/services/catalog.mts',
  'modules/mail/ts/src/services/inbound.mts',
  'modules/notify/ts/src/services/http.mts',
  'modules/notify/ts/src/services/inbox.mts',
  'modules/notify/ts/src/services/notify.mts',
  'modules/notify/ts/src/services/preferences.mts',
  'modules/observe/py/src/launchwright/observe/drivers/errors/sentry.py',
  'modules/observe/py/src/launchwright/observe/drivers/log/contract.py',
  'modules/observe/py/src/launchwright/observe/services/aggregate.py',
  'modules/observe/py/src/launchwright/observe/services/batch.py',
  'modules/observe/py/src/launchwright/observe/services/exception.py',
  'modules/observe/ts/src/drivers/errors/sentry.mts',
  'modules/observe/ts/src/services/aggregate.mts',
  'modules/observe/ts/src/services/batch.mts',
  'modules/observe/ts/src/services/budget.mts',
  'modules/observe/ts/src/services/exception.mts',
  'modules/observe/ts/src/services/logger.mts',
  'modules/observe/ts/src/services/records.mts',
  'modules/ops/ts/src/drivers/cost/gpu.mts',
  'modules/ops/ts/src/drivers/status/aws.mts',
  'modules/ops/ts/src/services/http.mts',
  'modules/ops/ts/src/services/relay.mts',
  'modules/ops/ts/src/services/report.mts',
  'modules/ops/ts/src/status/services/app.mts',
  'modules/ops/ts/src/status/services/store.mts',
  'modules/ops/ts/src/status/services/telegram.mts',
  'modules/proxy/py/src/launchwright/proxy/drivers/proxy/webshare.py',
  'modules/proxy/ts/src/drivers/proxy/webshare.mts',
  'modules/proxy/ts/src/services/leases.mts',
  'modules/queue/py/src/launchwright/queue/drivers/queue/postgres.py',
  'modules/queue/py/src/launchwright/queue/testing/contract.py',
  'modules/queue/ts/src/drivers/queue/bullmq.mts',
  'modules/queue/ts/src/drivers/queue/rabbitmq.mts',
  'modules/queue/ts/src/jobs/retention.job.mts',
  'modules/queue/ts/src/services/outbox.mts',
  'modules/queue/ts/src/services/schedule.mts',
  'modules/renderer/ts/src/services/process.mts',
  'modules/secrets/ts/src/drivers/store/infisical.mts',
  'modules/secrets/ts/src/services/instance-credentials.mts',
  'modules/storage/ts/src/drivers/storage/fake.mts',
  'modules/storage/ts/src/drivers/storage/local.mts',
  'modules/storage/ts/src/drivers/storage/s3.mts',
  'modules/telegram/ts/src/bots/drivers/vault/sealed.mts',
  'modules/tenancy/ts/src/services/domains.mts',
  'modules/tunnel/ts/src/services/process.mts',
  'modules/webhooks/ts/src/provider.mts',
  'modules/webhooks/ts/src/services/attempt.mts',
  'modules/webhooks/ts/src/services/inbound.mts',
]);

const ROOT = baselineRoot(import.meta.dirname) as string;
const listed = (JSON.parse(readFileSync(join(ROOT, 'tests-baseline.json'), 'utf8')) as { directTime: string[] }).directTime;

describe('tests-baseline.json directTime', () => {
  it('lists no file that the ceiling of spec 2.9.4 does not hold', () => {
    expect(listed.filter((path) => !CEILING.has(path))).toEqual([]);
  });

  it('lists only TS files that still read time directly', async () => {
    const ts = listed.filter((path) => !path.endsWith('.py'));
    const present = ts.filter((path) => existsSync(join(ROOT, path)));
    const eslint = new ESLint({
      cwd: ROOT,
      ruleFilter: ({ ruleId }) => ruleId === 'lw/no-direct-time',
      overrideConfig: [{ files: ['**/*.{mts,ts,tsx}'], rules: { 'lw/no-direct-time': ['error', { ignoreBaseline: true }] } }],
    });
    const results = present.length === 0 ? [] : await eslint.lintFiles(present.map((path) => join(ROOT, path)));
    const direct = new Set(results.filter((r) => r.messages.some((m) => m.ruleId === 'lw/no-direct-time')).map((r) => r.filePath.slice(ROOT.length + 1)));
    expect(ts.filter((path) => !direct.has(path))).toEqual([]);
  });
});
