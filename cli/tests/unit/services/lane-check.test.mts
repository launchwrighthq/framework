import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkProject } from '../../../src/commands/check.mts';
import { checkQueueLanes } from '../../../src/services/lane-check.mts';

async function project(queue: string, top = ''): Promise<string> {
  const root = await tmpDir();
  await writeFile(join(root, 'launchwright.config.ts'), `export default { name: 'lanes', modules: { queue: ${queue} },${top} };\n`);
  return root;
}

const clash = "lanes: { media: ['media.*'], heavy: ['*.video'] }";

describe('checkQueueLanes', () => {
  it('reports two patterns of equal length in two lanes that match one kind', async () => {
    const root = await project("{ lanes: { media: ['media.*'], heavy: ['*.video'] } }");
    expect(await checkQueueLanes(root)).toEqual([
      { file: 'launchwright.config.ts', rule: 'queue.lanes', message: 'queue.lanes: pattern media.* of lane media and pattern *.video of lane heavy have equal length and match one kind' },
    ]);
  });

  it('accepts overlapping patterns of different lengths', async () => {
    const root = await project("{ lanes: { media: ['media.*'], heavy: ['media.video.*'] } }");
    expect(await checkQueueLanes(root)).toEqual([]);
  });

  it('gives no finding for a config without queue lanes', async () => {
    expect(await checkQueueLanes(await project('{}'))).toEqual([]);
  });

  it('reports a lanes value that is not a map of pattern lists', async () => {
    const root = await project("{ lanes: { media: 'media.*' } }");
    expect(await checkQueueLanes(root)).toEqual([{ file: 'launchwright.config.ts', rule: 'queue.lanes', message: 'queue.lanes maps each lane name to a list of kind patterns' }]);
  });

  it('reads only the lanes, so the other queue keys may hold code', async () => {
    const root = await project('{}', ` queue: { url: process.env.RABBITMQ_URL, worker: { leaseMs: 60_000 }, ${clash} }`);
    expect((await checkQueueLanes(root)).map((f) => f.rule)).toEqual(['queue.lanes']);
    expect((await checkProject(root)).filter((f) => f.rule === 'queue.lanes')).toHaveLength(1);
  });

  it('takes the top-level queue lanes before the lanes of modules.queue', async () => {
    const root = await project(`{ ${clash} }`, " queue: { lanes: { media: ['media.*'] } }");
    expect(await checkQueueLanes(root)).toEqual([]);
  });

  it('reads modules.queue lanes when the top-level queue section has none', async () => {
    const root = await project(`{ ${clash} }`, ' queue: { url: process.env.RABBITMQ_URL }');
    expect((await checkQueueLanes(root)).map((f) => f.rule)).toEqual(['queue.lanes']);
  });

  it('refuses a lanes value that is not a literal and names queue.lanes', async () => {
    const root = await project('{ url: process.env.RABBITMQ_URL, lanes: makeLanes() }');
    await expect(checkQueueLanes(root)).rejects.toThrow('launchwright.config.ts: queue.lanes must be a literal');
  });

  it('makes lw check report the clash of the project config', async () => {
    const root = await project("{ lanes: { media: ['media.*'], heavy: ['*.video'] } }");
    expect((await checkProject(root)).filter((f) => f.rule === 'queue.lanes').map((f) => f.file)).toEqual(['launchwright.config.ts']);
  });
});
