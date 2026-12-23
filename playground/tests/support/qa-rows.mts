// Runs the rows of one plan on the playground QA stack and writes the report beside the plan.
// `qa-rows-main.mts` loads this file through Vite.
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { systemClock } from '@launchwrighthq/kernel';
import { buildClient, type ClientBuild } from './client-build.mts';
import { PLAYGROUND } from './playground.mts';
import { type QaReportText, qaReportText } from './qa-report.mts';
import { openQaStack, qaPlaywright, type QaStack, serveQaStack } from './qa-stack.mts';

export interface RowsOptions {
  /** The absolute path of `<slug>.shots.json`, a copy that the run narrows. The report and the evidence go to its folder. */
  plan: string;
  /** Row ids, comma separated. */
  only?: string | undefined;
  /** Leg names, comma separated. */
  legs?: string | undefined;
  /** The client build to serve, which the caller removes. Without it, the run makes its own build. */
  build?: ClientBuild | undefined;
  out: (line: string) => void;
}

/** The fields of a plan that the report text needs. `lw qa session check` validates the whole plan. */
interface Plan {
  title: string;
  spec?: string;
  range?: string;
  issues?: string[];
  shots: Array<{ id: string; legs: string[]; expect: string | { text: string } }>;
}

function sourceOf(plan: Plan): QaReportText['source'] {
  if (plan.spec !== undefined) return { field: 'Spec', value: plan.spec };
  if (plan.issues !== undefined && plan.issues.length > 0) return { field: 'Issues', value: plan.issues.join(', ') };
  return { field: 'Range', value: plan.range ?? 'HEAD' };
}

const listOf = (value: string | undefined): string[] | undefined => value?.split(',').map((part) => part.trim());

/** The exit code of a run that a wrong row, leg or plan stops before the first row. */
const REFUSED = 2;

/** The plan with only the rows and legs that the options name, or one line that says why it has none. */
function narrowPlan(plan: Plan, opts: Pick<RowsOptions, 'only' | 'legs'>): Plan | string {
  const only = listOf(opts.only);
  const legs = listOf(opts.legs);
  const ids = plan.shots.map((s) => s.id);
  const planned = [...new Set(plan.shots.flatMap((s) => s.legs))];
  const row = only?.find((id) => !ids.includes(id));
  if (row !== undefined) return `the plan has no row "${row}". Its rows are ${ids.join(', ')}`;
  const leg = legs?.find((name) => !planned.includes(name));
  if (leg !== undefined) return `the plan has no leg "${leg}". Its legs are ${planned.join(', ')}`;
  const shots = plan.shots
    .filter((s) => only === undefined || only.includes(s.id))
    .map((s) => ({ ...s, legs: s.legs.filter((name) => legs === undefined || legs.includes(name)) }))
    .filter((s) => s.legs.length > 0);
  return shots.length === 0 ? `no row of "${opts.only}" runs on "${opts.legs}"` : { ...plan, shots };
}

/** The plan that this run executes, or one line that says what is wrong with the plan or the filter. */
async function readPlan(stack: QaStack, opts: RowsOptions): Promise<{ plan: Plan; narrowed: Plan } | string> {
  const checked = await stack.run(['session', 'check', relative(PLAYGROUND, opts.plan)]);
  if (checked.code !== 0) return checked.err.map((line) => line.trim()).join('; ');
  const plan = JSON.parse(await readFile(opts.plan, 'utf8')) as Plan;
  const narrowed = narrowPlan(plan, opts);
  return typeof narrowed === 'string' ? narrowed : { plan, narrowed };
}

function reportOf(plan: Plan, narrowed: Plan): string {
  const pairs = (p: Plan): string[] => p.shots.flatMap((s) => s.legs.map((leg) => `${s.id} on ${leg}`));
  const ran = pairs(narrowed);
  const left = pairs(plan).filter((pair) => !ran.includes(pair));
  return qaReportText({
    title: plan.title,
    date: systemClock.date().toISOString().slice(0, 10),
    source: sourceOf(plan),
    covered: [...ran.map((pair) => `- ${pair}`), ...(left.length > 0 ? ['', `Not asked for in this run: ${left.join(', ')}.`] : [])],
    claims: narrowed.shots.map((s) => `- ${s.id}: ${typeof s.expect === 'string' ? s.expect : s.expect.text}`),
    retest: ['Run `pnpm lw-qa` again with the same plan and the same rows.'],
  });
}

/** The status that `lw qa report update` wrote. `partial` means that a planned pair did not run. */
export function reportStatus(text: string): string {
  return /^Status: (.+)$/m.exec(text)?.[1] ?? 'missing';
}

/**
 * Runs the rows of the plan file and updates the report. The working folder is `root`, the root of
 * the client build. The world lives there too: `lw qa world reset` keeps one seed stamp per root,
 * so a world in the playground root would unseed the world of another run.
 */
async function runPass(stack: QaStack, opts: RowsOptions, root: string, report: string): Promise<number> {
  const print = { out: opts.out, err: opts.out };
  const reset = await stack.run(['world', 'reset'], { ...print, cwd: root });
  if (reset.code !== 0) return reset.code;
  const servers = await serveQaStack(stack, root);
  try {
    // Each need of a row stays inside this stack: a seeded database, fake tokens and loopback servers.
    const pass = await stack.run(['session', 'run', opts.plan, '--allow-all'], { ...print, targets: { playwright: qaPlaywright() } });
    const update = await stack.run(['report', 'update', report], print);
    if (pass.code !== 0) return pass.code;
    if (update.code !== 0) return update.code;
    // `session run` exits 0 when one pair passed and another pair had no target or never ran.
    const status = reportStatus(await readFile(report, 'utf8'));
    if (status === 'passed') return 0;
    opts.out(`lw-qa: the report status is ${status}, so not every row passed`);
    return 1;
  } finally {
    await servers.close();
  }
}

/**
 * Seeds the QA world, runs the rows on the built client and updates the report. Gives 0 only when
 * every row passed on every leg, or 2 for a wrong row, leg or plan.
 */
export async function runRows(opts: RowsOptions): Promise<number> {
  const slug = basename(opts.plan, '.shots.json');
  const dir = dirname(opts.plan);
  const report = join(dir, `${slug}.md`);
  const stack = await openQaStack({ database: 'playground_qa_rows', reportDir: relative(PLAYGROUND, dir), app: 'apps/api/tests/support/qa-app-built.mts' });
  try {
    const read = await readPlan(stack, opts);
    if (typeof read === 'string') {
      opts.out(`lw-qa: ${read}`);
      return REFUSED;
    }
    const { plan, narrowed } = read;
    // The report counts every row of its plan, so the plan beside it holds only the rows of this run.
    await writeFile(opts.plan, `${JSON.stringify(narrowed, null, 2)}\n`);
    await writeFile(report, reportOf(plan, narrowed));
    const build = opts.build ?? (await buildClient());
    const cwd = process.cwd();
    try {
      // The client provider finds the bundles from the working folder, as a deployed app does.
      process.chdir(build.root);
      return await runPass(stack, opts, build.root, report);
    } finally {
      process.chdir(cwd);
      if (opts.build === undefined) await build.remove();
    }
  } finally {
    await stack.fake.close();
  }
}
