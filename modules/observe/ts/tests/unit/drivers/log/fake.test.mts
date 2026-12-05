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
});
