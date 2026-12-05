import { describe, expect, it } from 'vitest';
import { FakeLogDriver } from '../../../../src/index.mts';

describe('FakeLogDriver', () => {
  it('counts each flush call and keeps the lines', async () => {
    const driver = new FakeLogDriver();
    await driver.write({ level: 'info', msg: 'job done' });
    expect(driver.flushes).toBe(0);
    await driver.flush();
    await driver.flush();
    expect({ flushes: driver.flushes, lines: driver.lines.map((l) => l.msg) }).toEqual({ flushes: 2, lines: ['job done'] });
  });

  it('throws on the first flushes that flushFailures names', async () => {
    const driver = new FakeLogDriver({ flushFailures: 2 });
    await expect(driver.flush()).rejects.toMatchObject({ code: 'observe.log.send' });
    await expect(driver.flush()).rejects.toMatchObject({ code: 'observe.log.send' });
    await driver.flush();
    expect({ flushes: driver.flushes, flushFailures: driver.flushFailures }).toEqual({ flushes: 3, flushFailures: 0 });
  });
});
