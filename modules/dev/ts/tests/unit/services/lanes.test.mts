import { resolveApps } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { parseDevConfig, projectSurfaces } from '../../../src/index.mts';
import { laneWarning, unconsumedLanes } from '../../../src/services/lanes.mts';
import type { ModuleProcess } from '../../../src/services/module-processes.mts';

const APPS = resolveApps({
  modules: {},
  apps: { reports: { runtime: 'python', path: 'apps/reports', modules: [], processes: { worker: { command: 'w', lanes: ['task'] }, control: { command: 'c' } } } },
});
const QUEUE = { modules: { queue: { lanes: { task: ['task.*'], mail: ['mail.*'], video: ['video.*'] } } } };

function mailer(worker: boolean, lanes?: string[]): ModuleProcess {
  return {
    module: 'mail',
    name: 'worker',
    surface: 'mail.worker',
    config: { runtime: 'node', command: 'm', port: false, tunnel: 'never', when: 'always', optional: false, worker, ...(lanes ? { lanes } : {}) },
    tunnel: 'never',
    requires: [],
  };
}

describe('unconsumedLanes', () => {
  it('gives each lane that no surface of the run lists', () => {
    const s = projectSurfaces(parseDevConfig({}), APPS, [mailer(false, ['mail'])]);
    expect(unconsumedLanes(QUEUE, ['reports.worker', 'reports.control', 'mail.worker'], s)).toEqual(['video']);
    expect(unconsumedLanes(QUEUE, ['reports.control'], s)).toEqual(['task', 'mail', 'video']);
  });

  it('counts a worker with no lanes as a consumer of every lane or of queue.worker.lanes', () => {
    const s = projectSurfaces(parseDevConfig({}), APPS, [mailer(true)]);
    expect(unconsumedLanes(QUEUE, ['mail.worker'], s)).toEqual([]);
    const fallback = { modules: { queue: { ...QUEUE.modules.queue, worker: { lanes: ['mail'] } } } };
    expect(unconsumedLanes(fallback, ['mail.worker'], s)).toEqual(['task', 'video']);
  });

  it('gives no lane without queue.lanes', () => {
    expect(unconsumedLanes({}, [], projectSurfaces(parseDevConfig({}), APPS))).toEqual([]);
  });
});

describe('laneWarning', () => {
  it('names the lane in the warning code', () => {
    expect(laneWarning('video')).toBe('dev.lane.unconsumed: lane video has no consumer in this run');
  });
});
