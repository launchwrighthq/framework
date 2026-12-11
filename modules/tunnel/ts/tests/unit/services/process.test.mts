import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { Platform, StopStep } from '../../../src/index.mts';
import { LineTail, TAIL_LINES, targetAddress, targetUrl, ToolProcess } from '../../../src/services/process.mts';

const PID = 4242;

/** A tool process with no real child. It closes when the stop runner gets the step of `closeOn`. */
function fakeTool(platform: Platform, closeOn: 'ask' | 'force'): { tool: ToolProcess; steps: StopStep[] } {
  const child = Object.assign(new EventEmitter(), { pid: PID });
  const steps: StopStep[] = [];
  const tool = new ToolProcess(child, { driver: 'stub', platform, killGraceMs: 1 }, (step) => {
    steps.push(step);
    if (closeOn === 'ask' || steps.length === 2) child.emit('close');
  });
  return { tool, steps };
}

describe('ToolProcess', () => {
  it.each(['linux', 'darwin'] as const)('stops with SIGTERM to the process group on %s', async (platform) => {
    const { tool, steps } = fakeTool(platform, 'ask');
    await tool.stop();
    expect(steps).toEqual([{ kind: 'signal', pid: -PID, signal: 'SIGTERM' }]);
  });

  it.each(['linux', 'darwin'] as const)('sends SIGKILL to the process group on %s after the grace time', async (platform) => {
    const { tool, steps } = fakeTool(platform, 'force');
    await tool.stop();
    expect(steps).toEqual([
      { kind: 'signal', pid: -PID, signal: 'SIGTERM' },
      { kind: 'signal', pid: -PID, signal: 'SIGKILL' },
    ]);
  });

  it('stops the process tree with taskkill on win32, then with /F after the grace time', async () => {
    const { tool, steps } = fakeTool('win32', 'force');
    await tool.stop();
    expect(steps).toEqual([
      { kind: 'run', file: 'taskkill', args: ['/PID', String(PID), '/T'] },
      { kind: 'run', file: 'taskkill', args: ['/PID', String(PID), '/T', '/F'] },
    ]);
  });

  it('runs no step for a tool that already closed', async () => {
    const { tool, steps } = fakeTool('win32', 'ask');
    await tool.stop();
    await tool.stop();
    tool.stopAtExit();
    expect(steps).toHaveLength(1);
  });

  it('takes a process group that is gone as stopped', async () => {
    const child = Object.assign(new EventEmitter(), { pid: PID });
    const tool = new ToolProcess(child, { driver: 'stub', platform: 'linux', killGraceMs: 1 }, () => {
      child.emit('close');
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    });
    await expect(tool.stop()).resolves.toBeUndefined();
  });
});

describe('targetUrl', () => {
  it('puts an IPv6 host in brackets', () => {
    expect(targetUrl('192.0.2.10', 3000)).toBe('http://192.0.2.10:3000');
    expect(targetUrl('::1', 3000)).toBe('http://[::1]:3000');
    expect(targetAddress('localhost', 3000)).toBe('localhost:3000');
  });
});

describe('LineTail', () => {
  it('keeps the last 20 lines', () => {
    const tail = new LineTail([]);
    for (let i = 1; i <= 25; i++) tail.push(`line ${i}`);
    expect(TAIL_LINES).toBe(20);
    expect(tail.lines()).toHaveLength(20);
    expect(tail.lines()[0]).toBe('line 6');
    expect(tail.lines()[19]).toBe('line 25');
  });

  it('drops a blank or a whitespace line', () => {
    const tail = new LineTail([]);
    for (const line of ['', '  ', 'error 501 Not Implemented', '\t']) tail.push(line);
    expect(tail.lines()).toEqual(['error 501 Not Implemented']);
  });

  it('replaces every hidden value with [redacted]', () => {
    const tail = new LineTail(['s3cr3t-value']);
    tail.push('a s3cr3t-value b s3cr3t-value');
    expect(tail.lines()).toEqual(['a [redacted] b [redacted]']);
  });
});
