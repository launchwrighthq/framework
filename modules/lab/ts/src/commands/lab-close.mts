// `lw lab pick`, `ship`, `drop` and `unblind`. They call the same status service as the Pick and
// Drop buttons of the Lab app.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { unblind } from '../services/blind.mts';
import { loadMeta } from '../services/folder.mts';
import { drop, pick, ship } from '../services/status.mts';
import { type LabCommandOptions, labCtx } from './lab-context.mts';
import { hasFrames, shootExperiment } from './lab-serve.mts';

export async function runPick(args: string[], opts: LabCommandOptions): Promise<number> {
  const { values, switches, positionals } = parseCommandArgs({ values: ['note'], switches: ['no-shots'] }, args);
  const [slug, ...variants] = positionals;
  if (slug === undefined || variants.length === 0) throw new UsageError('lw lab pick takes a slug and one variant or more');
  const ctx = labCtx(opts);
  const shots = !switches.has('no-shots') && (await hasFrames(ctx.root, slug));
  const takeShots = async (s: string): Promise<void> => {
    const files = await shootExperiment(ctx, s);
    opts.out(`wrote ${files.length} shots in lab/${s}/shots/`);
  };
  const meta = await pick(ctx.root, slug, variants, { ...(values.note === undefined ? {} : { note: values.note }), ...(shots ? { takeShots } : {}) });
  opts.out(`lab/${slug} is picked: ${(meta.picked ?? []).join(', ')}`);
  return 0;
}

export async function runShip(args: string[], opts: LabCommandOptions): Promise<number> {
  const { values, positionals } = parseCommandArgs({ values: ['ref'] }, args);
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) throw new UsageError('lw lab ship takes one slug');
  if (values.ref === undefined) throw new UsageError('lw lab ship needs --ref <commit or version>');
  const meta = await ship(labCtx(opts).root, slug, values.ref);
  opts.out(`lab/${slug} is shipped at ${meta.ref ?? values.ref}`);
  return 0;
}

export async function runDrop(args: string[], opts: LabCommandOptions): Promise<number> {
  const { values, positionals } = parseCommandArgs({ values: ['reason'] }, args);
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) throw new UsageError('lw lab drop takes one slug');
  if (values.reason === undefined) throw new UsageError('lw lab drop needs --reason <text>');
  await drop(labCtx(opts).root, slug, values.reason);
  opts.out(`lab/${slug} is dropped`);
  return 0;
}

export async function runUnblind(args: string[], opts: LabCommandOptions): Promise<number> {
  const { positionals } = parseCommandArgs({}, args);
  const [slug] = positionals;
  if (slug === undefined || positionals.length > 1) throw new UsageError('lw lab unblind takes one slug');
  const root = labCtx(opts).root;
  const { meta } = await loadMeta(root, slug);
  if (meta.ask?.blind !== true) throw new LaunchwrightError('lab.unblind.open', `lab/${slug} asks no blind question, so its results show already`, { context: { slug } });
  await unblind(root, slug);
  opts.out(`lab/${slug}: the results show to everyone now`);
  return 0;
}
