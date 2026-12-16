import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { labMeta } from '../../../src/services/meta.mts';
import { newExperiment, nextFreeSlug } from '../../../src/services/starters.mts';
import { walkFiles } from '../../../src/services/walk.mts';
import { labProject, makeMeta, readJson } from '../../support/lab-project.mts';

describe('newExperiment', () => {
  it('refuses a dated slug and names the slug rule', async () => {
    const root = await labProject();
    await expect(newExperiment(root, '2026-11-24-x', { type: 'ui' })).rejects.toThrow(/breaks the slug rule.*no date/);
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses an existing slug and proposes the next round', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta(), 'lab/pricing-2/meta.json': makeMeta() });
    await expect(newExperiment(root, 'pricing', { type: 'ui' })).rejects.toMatchObject({ code: 'lab.slug.taken', context: { proposal: 'pricing-3' } });
  });

  it('refuses the slug kit, which holds the project stories of the Kit section', async () => {
    const root = await labProject();
    await expect(newExperiment(root, 'kit', { type: 'ui' })).rejects.toMatchObject({ code: 'lab.slug.reserved' });
  });

  it('writes the ui starter with current and a variants', async () => {
    const root = await labProject();
    const out = await newExperiment(root, 'pricing', { type: 'ui' });
    expect(await walkFiles(join(root, 'lab/pricing'))).toEqual(['meta.json', 'variants/a.tsx', 'variants/current.tsx']);
    expect(out.files).toEqual(['lab/pricing/meta.json', 'lab/pricing/variants/current.tsx', 'lab/pricing/variants/a.tsx']);
    expect(await readJson(root, 'lab/pricing/meta.json')).toEqual({ title: 'Pricing', type: 'ui', status: 'open', question: 'Which screen design do we build?' });
  });

  it('writes the data starter with input and a transform variant', async () => {
    const root = await labProject();
    await newExperiment(root, 'feed-ranking', { type: 'data' });
    expect(await walkFiles(join(root, 'lab/feed-ranking'))).toEqual(['input/.gitkeep', 'meta.json', 'variants/current.mts']);
  });

  it('writes the model starter with cases, variants and a rubric', async () => {
    const root = await labProject();
    const { meta } = await newExperiment(root, 'support-reply', { type: 'model' });
    expect(await walkFiles(join(root, 'lab/support-reply'))).toEqual(['cases.jsonl', 'meta.json', 'rubric.md', 'variants.json']);
    expect(meta.scorer).toBe('judge');
  });

  it('writes the review starter with a blind pair question', async () => {
    const root = await labProject();
    const { meta } = await newExperiment(root, 'voice-review', { type: 'review' });
    expect(await walkFiles(join(root, 'lab/voice-review'))).toEqual(['items/.gitkeep', 'meta.json']);
    expect(meta.ask).toMatchObject({ kind: 'pair', blind: true });
  });

  it('writes a meta.json that the schema accepts for every type', async () => {
    const root = await labProject();
    for (const type of ['ui', 'data', 'model', 'review'] as const) {
      await newExperiment(root, `x-${type}`, { type });
      expect(labMeta.safeParse(await readJson(root, `lab/x-${type}/meta.json`)).success).toBe(true);
    }
  });

  it('keeps spec and follows when both exist', async () => {
    const root = await labProject({ 'docs/specs/pricing.md': '# Pricing\n', 'lab/pricing/meta.json': makeMeta() });
    const { meta } = await newExperiment(root, 'pricing-2', { type: 'ui', spec: 'docs/specs/pricing.md', follows: 'pricing' });
    expect(meta).toMatchObject({ spec: 'docs/specs/pricing.md', follows: 'pricing' });
  });

  it('refuses a spec that does not exist', async () => {
    const root = await labProject();
    await expect(newExperiment(root, 'pricing', { type: 'ui', spec: 'docs/specs/none.md' })).rejects.toMatchObject({ code: 'lab.spec.missing' });
  });

  it('refuses a spec outside the spec folders of harness.toml', async () => {
    const root = await labProject({ '.agents/harness.toml': '[specs]\ndirs = ["design"]\n', 'docs/specs/pricing.md': '# P\n' });
    await expect(newExperiment(root, 'pricing', { type: 'ui', spec: 'docs/specs/pricing.md' })).rejects.toThrow(/not in a spec folder \(design\/\)/);
  });

  it('refuses follows that names no experiment', async () => {
    const root = await labProject();
    await expect(newExperiment(root, 'pricing-2', { type: 'ui', follows: 'pricing' })).rejects.toMatchObject({ code: 'lab.follows.missing' });
  });
});

describe('nextFreeSlug', () => {
  it('proposes the slug with -2 when no round exists', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta() });
    expect(await nextFreeSlug(root, 'pricing')).toBe('pricing-2');
  });
});
