import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { FakeLogDriver } from '@launchwrighthq/observe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERRORS_READ_LIMIT, ERRORS_TOP, errorReport, errorsWindow, type LogRead, statusTables, TELEGRAM_TEXT_LIMIT } from '../../../../src/status/index.mts';
import { command, OWNER, replies, type StatusBotRig, statusBotRig } from '../../../support/status-bot.mts';

let db: Db;
let rig: StatusBotRig;
let logs: FakeLogDriver;
beforeEach(async () => {
  db = await createTestDb(statusTables);
  // The fake log driver matches a text in the message, so an empty query reads every line.
  rig = statusBotRig(db, { owners: [OWNER.id], errorsQuery: '' });
  logs = new FakeLogDriver();
  rig.logs.current = { name: logs.name, query: (q) => logs.query(q) };
});
afterEach(async () => {
  await db.close();
});

/** Writes `count` lines at `minutesAgo` before the rig clock. */
async function write(count: number, line: { level: 'error' | 'warn'; msg: string; service?: string }, minutesAgo = 1): Promise<void> {
  const time = new Date(rig.clock.date().getTime() - minutesAgo * 60_000);
  for (let i = 0; i < count; i += 1) {
    await logs.write({ level: line.level, msg: line.msg, time, ...(line.service ? { fields: { service: line.service } } : {}) });
  }
}

const errors = async (args = '') => {
  await rig.runtime.process(rig.bot, command(args ? `/errors ${args}` : '/errors', OWNER));
  return replies(rig).at(-1);
};

describe('status bot /errors on the fake log driver', () => {
  it('posts the error counts per service in the default window of 15 minutes', async () => {
    await write(3, { level: 'error', msg: 'db timeout', service: 'api' });
    await write(1, { level: 'error', msg: 'webhook 500', service: 'api' });
    await write(2, { level: 'error', msg: 'job failed', service: 'worker' });
    await write(5, { level: 'warn', msg: 'slow query', service: 'api' });
    await write(4, { level: 'error', msg: 'db timeout', service: 'api' }, 20);
    expect(await errors()).toBe(['<b>Errors in the last 15m: 6 lines</b>', '', '<b>api</b>: 4 errors', '3 x db timeout', '1 x webhook 500', '', '<b>worker</b>: 2 errors', '2 x job failed'].join('\n'));
    expect((await errors('30m'))?.split('\n')[0]).toBe('<b>Errors in the last 30m: 10 lines</b>');
  });

  it('keeps the 10 most frequent messages of a service', async () => {
    for (let i = 0; i < ERRORS_TOP + 2; i += 1) await write(i + 1, { level: 'error', msg: `failure ${i}`, service: 'api' });
    const lines = (await errors())?.split('\n') ?? [];
    expect(lines.slice(3)).toHaveLength(ERRORS_TOP);
    expect(lines[3]).toBe(`${ERRORS_TOP + 2} x failure ${ERRORS_TOP + 1}`);
  });

  it('says so when the window holds no error line', async () => {
    await write(2, { level: 'warn', msg: 'slow query', service: 'api' });
    expect(await errors('1h')).toBe('No error lines in the last 1h.');
  });

  it.each(['25h', '2d', 'soon', '0m'])('answers the usage to a window of %s', async (window) => {
    expect(await errors(window)).toMatch(/^Usage: \/errors \[window\]/);
  });

  it('reads the LogsQL error lines of the window by default', async () => {
    rig = statusBotRig(db);
    const reads: LogRead[] = [];
    rig.logs.current = {
      name: 'victorialogs',
      query: async (q) => {
        reads.push(q);
        return [];
      },
    };
    await errors('2h');
    const until = rig.clock.date();
    expect(reads).toEqual([{ text: 'level:error', since: new Date(until.getTime() - 7_200_000), until, limit: ERRORS_READ_LIMIT }]);
  });

  it('answers the one line of a missing log query', async () => {
    rig.logs.current = 'The observe module is not in this app, so /errors cannot read the logs.';
    expect(await errors()).toBe(rig.logs.current);
  });
});

describe('errorReport', () => {
  it('escapes the service names and the messages of the report', () => {
    const text = errorReport([{ time: '', level: 'error', msg: 'bad <input> & "x"', fields: { service: 'a<b>' } }], '15m');
    expect(text.split('\n').slice(2)).toEqual(['<b>a&lt;b&gt;</b>: 1 errors', '1 x bad &lt;input&gt; &amp; &quot;x&quot;']);
  });

  it('cuts a long report at the Telegram limit', () => {
    const lines = Array.from({ length: 400 }, (_, i) => ({ time: '', level: 'error', msg: `${'x'.repeat(150)} ${i}`, fields: { service: `svc${i % 40}` } }));
    const text = errorReport(lines, '15m');
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_LIMIT);
    expect(text).toMatch(/\n\.\.\. \d+ more lines$/);
  });

  it('reads a window up to 24 hours', () => {
    expect(errorsWindow('')).toEqual({ text: '15m', ms: 900_000 });
    expect(errorsWindow('24h')).toEqual({ text: '24h', ms: 86_400_000 });
    expect(errorsWindow('1d')).toEqual({ text: '1d', ms: 86_400_000 });
  });
});
