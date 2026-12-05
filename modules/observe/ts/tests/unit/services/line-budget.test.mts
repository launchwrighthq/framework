import { DEV_RELEASE, NO_VERSION } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { budgetLine, capStack, StdoutLogDriver } from '../../../src/index.mts';

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');
const stack = (frames: number): string => ['Error: boom', ...Array.from({ length: frames }, (_, i) => `    at f${i} (/app/src/file${i}.mts:${i + 1}:1)`)].join('\n');

describe('capStack', () => {
  it('keeps the first line and the first frames and names the dropped ones', () => {
    expect(capStack(stack(4), 2)).toBe(['Error: boom', '    at f0 (/app/src/file0.mts:1:1)', '    at f1 (/app/src/file1.mts:2:1)', '    ... 2 more frames'].join('\n'));
    expect(capStack(stack(2), 2)).toBe(stack(2));
  });
});

describe('budgetLine', () => {
  it('returns a line within the budget unchanged', () => {
    const line = JSON.stringify({ level: 'info', time: 't', msg: 'ok' });
    expect(budgetLine(line, 512, 5)).toBe(line);
  });

  it('caps the stack first and marks the line as truncated', () => {
    const line = JSON.stringify({ level: 'error', time: 't', msg: 'failed', err: { message: 'boom', stack: stack(60) } });
    const out = JSON.parse(budgetLine(line, 1024, 3)) as Record<string, any>;
    expect(out).toMatchObject({ level: 'error', msg: 'failed', truncated: true, origBytes: bytes(line) });
    expect(out.err.stack.split('\n')).toHaveLength(5);
  });

  it('elides the largest field before it cuts the message', () => {
    const line = JSON.stringify({ level: 'warn', time: 't', msg: 'slow query', sql: 'x'.repeat(3000), route: '/v1/a' });
    const out = budgetLine(line, 512, 3);
    expect(bytes(out)).toBeLessThanOrEqual(512);
    expect(JSON.parse(out)).toEqual({ level: 'warn', time: 't', msg: 'slow query', sql: '<elided 3002B>', route: '/v1/a', truncated: true, origBytes: bytes(line) });
  });

  it('cuts a long message on a character boundary and stays valid JSON', () => {
    const line = JSON.stringify({ level: 'info', time: 't', msg: 'ü'.repeat(2000) });
    const out = budgetLine(line, 300, 3);
    expect(bytes(out)).toBeLessThanOrEqual(300);
    const parsed = JSON.parse(out) as { msg: string; truncated: boolean };
    expect(parsed.msg).toMatch(/^ü+…\[cut \d+B\]$/);
    expect(parsed.truncated).toBe(true);
  });
});

describe('StdoutLogDriver', () => {
  it('applies maxLineBytes to every line it writes', async () => {
    const lines: string[] = [];
    const d = new StdoutLogDriver({ maxLineBytes: 400 }, { write: (l) => lines.push(l) });
    await d.write({ level: 'error', msg: 'export failed', time: new Date(0), fields: { body: 'y'.repeat(5000) } });
    expect(bytes(lines[0]!)).toBeLessThanOrEqual(400);
    expect(JSON.parse(lines[0]!)).toMatchObject({ msg: 'export failed', body: '<elided 5002B>', truncated: true });
  });

  it('writes a long line in full without maxLineBytes', async () => {
    const lines: string[] = [];
    const d = new StdoutLogDriver({}, { write: (l) => lines.push(l) });
    await d.write({ level: 'info', msg: 'm', time: new Date(0), fields: { body: 'y'.repeat(5000) } });
    expect(JSON.parse(lines[0]!)).toEqual({ level: 'info', time: '1970-01-01T00:00:00.000Z', msg: 'm', version: NO_VERSION, release: DEV_RELEASE, body: 'y'.repeat(5000) });
  });
});
