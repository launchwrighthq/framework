// The experiment routes: the list, one experiment with what its view needs, and the Pick and Drop
// buttons of the header. Pick and Drop call the same status service as `lw lab pick` and `drop`.
import { join } from 'node:path';
import { z } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { experimentDir, namesIn, readMetaFile } from '../services/folder.mts';
import { PLATFORMS } from '../services/meta.mts';
import { bodyOf, json, type LabContext, type Route } from './route.mts';

const pickBody = z.strictObject({ variants: z.array(z.string()).min(1), note: z.string().max(2000).optional() });
const dropBody = z.strictObject({ reason: z.string().min(1).max(2000) });

async function detail(ctx: LabContext, slug: string): Promise<Record<string, unknown>> {
  const experiment = await ctx.services.readExperiment(ctx.root, slug);
  const dir = experimentDir(ctx.root, slug);
  const { meta } = await readMetaFile(dir);
  const runs = await ctx.services.listRuns(ctx.root, slug);
  const shots = (await namesIn(join(dir, 'shots'), 'file'))
    .filter((name) => name.endsWith('.webp'))
    .sort()
    .map((name) => `/lab/files/lab/${slug}/shots/${name}`);
  const extendFile = join(dir, 'extend.tsx');
  const hasExtend = meta?.extend !== undefined && (await pathKind(extendFile)) === 'file';
  return {
    experiment,
    meta,
    runs,
    shots,
    devices: ctx.devices,
    platforms: [...PLATFORMS],
    locales: ctx.locales,
    ...(hasExtend ? { extendUrl: `/lab/@fs${extendFile.split('\\').join('/')}` } : {}),
    ...(meta?.custom ? { customUrl: `/lab/files/lab/${slug}/${meta.custom.page}` } : {}),
  };
}

export const experimentRoutes: Route[] = [
  {
    method: 'GET',
    path: ['api', 'experiments'],
    handle: async (ctx) => json({ experiments: await ctx.services.listExperiments(ctx.root) }),
  },
  {
    method: 'GET',
    path: ['api', 'experiments', ':slug'],
    handle: async (ctx, _req, { slug = '' }) => json(await detail(ctx, slug)),
  },
  {
    method: 'POST',
    path: ['api', 'experiments', ':slug', 'pick'],
    async handle(ctx, req, { slug = '' }) {
      const body = await bodyOf(req, pickBody);
      const experiment = await ctx.services.readExperiment(ctx.root, slug);
      const shots = experiment.type === 'ui' && experiment.custom === undefined ? { takeShots: (s: string) => ctx.services.takeShots(s) } : {};
      await ctx.services.pick(ctx.root, slug, body.variants, { ...(body.note !== undefined ? { note: body.note } : {}), ...shots });
      return json({ experiment: await ctx.services.readExperiment(ctx.root, slug) });
    },
  },
  {
    method: 'POST',
    path: ['api', 'experiments', ':slug', 'drop'],
    async handle(ctx, req, { slug = '' }) {
      const body = await bodyOf(req, dropBody);
      await ctx.services.drop(ctx.root, slug, body.reason);
      return json({ experiment: await ctx.services.readExperiment(ctx.root, slug) });
    },
  },
];
