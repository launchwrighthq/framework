// The tests of a project, in code.
// A test has groups (the first is the control, served while the test is off), action names and
// goals. Its split is the `config` key `abtests.<name>`, so an operator changes it without a deploy.
import { type ConfigRegistry, defineConfigRegistry } from '@launchwrighthq/config';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { SQL } from 'drizzle-orm';

/** The SQL names that a query goal reads, correlated on the first exposure of one person. */
export interface GoalScope {
  tenantId: SQL;
  /** The user id, or NULL for a visitor. */
  userId: SQL;
  /** The visitor id, or NULL for a user. */
  visitorId: SQL;
  /** The time of the first exposure. */
  firstAt: SQL;
  /** The end of the goal window: `firstAt` plus `windowMs`. */
  until: SQL;
}

/**
 * A goal. An action goal counts the people who did the action under the test. A query goal is a
 * product predicate (an EXISTS over a product table) inside `windowMs` after the first exposure.
 */
export type AbtestGoal = { name: string; action: string } | { name: string; windowMs: number; reached: (scope: GoalScope) => SQL };

export interface AbtestSpec<G extends string = string, A extends string = string> {
  /** At least two. The first is the control. */
  groups: readonly [G, G, ...G[]];
  actions?: readonly A[];
  goals?: readonly AbtestGoal[];
  /** One line for the console. */
  summary: string;
}

export interface AbtestDef<G extends string = string, A extends string = string> extends AbtestSpec<G, A> {
  readonly name: string;
  /** The config key of the split: `abtests.<name>`. */
  readonly key: string;
}

/** The split of one test: on or off, and one integer weight per group that add up to 100. */
export interface Split {
  enabled: boolean;
  weights: Record<string, number>;
}

const NAME = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const GROUP = /^[a-z][a-z0-9_-]{0,31}$/;

function bad(name: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('abtests.test.invalid', `Test "${name}": ${reason}.`, { context: { test: name } });
}

/** Weights that split 100 between the groups as evenly as integers allow, the first groups first. */
export function evenWeights(groups: readonly string[]): Record<string, number> {
  const base = Math.floor(100 / groups.length);
  const extra = 100 - base * groups.length;
  return Object.fromEntries(groups.map((g, i) => [g, base + (i < extra ? 1 : 0)]));
}

/** The zod schema of a split of `groups`: a weight for each group, integers from 0 to 100 that add up to 100. */
export function splitSchema(groups: readonly string[]): z.ZodType<Split> {
  return z
    .object({ enabled: z.boolean(), weights: z.record(z.string(), z.number().int().min(0).max(100)) })
    .refine((v) => Object.keys(v.weights).length === groups.length && groups.every((g) => Object.hasOwn(v.weights, g)), {
      message: `the weights name exactly the groups ${groups.join(', ')}`,
    })
    .refine((v) => Object.values(v.weights).reduce((s, w) => s + w, 0) === 100, { message: 'the weights add up to 100' });
}

/** Declares one test. Throws `abtests.test.invalid` for a bad name, group, action or goal. */
export function defineAbtest<const G extends string, const A extends string = never>(name: string, spec: AbtestSpec<G, A>): AbtestDef<G, A> {
  if (!NAME.test(name) || name.length > 100) throw bad(name, 'the name is lower case words of letters, digits and "_", joined by "."');
  if (spec.groups.length < 2) throw bad(name, 'it needs at least two groups');
  if (new Set(spec.groups).size !== spec.groups.length) throw bad(name, 'a group is listed twice');
  for (const g of spec.groups) if (!GROUP.test(g)) throw bad(name, `group "${g}" is not lower case letters, digits, "_" and "-"`);
  const actions = spec.actions ?? [];
  if (new Set(actions).size !== actions.length) throw bad(name, 'an action is listed twice');
  for (const a of actions) if (!GROUP.test(a)) throw bad(name, `action "${a}" is not lower case letters, digits, "_" and "-"`);
  for (const goal of spec.goals ?? []) {
    if ('action' in goal && !actions.includes(goal.action as A)) throw bad(name, `goal "${goal.name}" names action "${goal.action}", which the test does not list`);
    if ('windowMs' in goal && (!Number.isInteger(goal.windowMs) || goal.windowMs < 1)) throw bad(name, `goal "${goal.name}" needs a positive integer windowMs`);
  }
  if (new Set((spec.goals ?? []).map((g) => g.name)).size !== (spec.goals ?? []).length) throw bad(name, 'a goal is listed twice');
  if (spec.summary.trim() === '') throw bad(name, 'it needs a summary');
  return { ...spec, name, key: `abtests.${name}` };
}

type Tree = Map<string, Tree | AbtestDef>;

/** The tests of the app. Bind it as `ABTEST_CATALOG` and merge its `registry` into `CONFIG_REGISTRY`. */
export class AbtestCatalog {
  private readonly byName = new Map<string, AbtestDef>();
  /** The config keys `abtests.<name>`, each default off with even weights. A tenant row can override the global row. */
  readonly registry: ConfigRegistry;

  constructor(defs: readonly AbtestDef[]) {
    const root: Tree = new Map();
    for (const def of defs) {
      if (this.byName.has(def.name)) throw bad(def.name, 'it is defined twice');
      this.byName.set(def.name, def);
      const parts = def.name.split('.');
      const leaf = parts.pop() as string;
      let node = root;
      for (const part of parts) {
        const next = node.get(part) ?? new Map();
        if (!(next instanceof Map)) throw bad(def.name, `its name is inside test "${next.name}"`);
        node.set(part, next);
        node = next;
      }
      if (node.has(leaf)) throw bad(def.name, 'another test name starts with it');
      node.set(leaf, def);
    }
    const toZod = (tree: Tree): { schema: z.ZodObject; defaults: Record<string, unknown> } => {
      const shape: Record<string, z.ZodType> = {};
      const defaults: Record<string, unknown> = {};
      for (const [part, node] of tree) {
        if (node instanceof Map) {
          const sub = toZod(node);
          shape[part] = sub.schema;
          defaults[part] = sub.defaults;
        } else {
          shape[part] = splitSchema(node.groups).describe(`A/B test ${node.name}: ${node.summary}`).meta({ leaf: true, scope: 'tenant' });
          defaults[part] = { enabled: false, weights: evenWeights(node.groups) };
        }
      }
      return { schema: z.object(shape), defaults };
    };
    const { schema, defaults } = toZod(root);
    this.registry = defineConfigRegistry(defs.length === 0 ? z.object({}) : z.object({ abtests: schema }), defs.length === 0 ? {} : { abtests: defaults });
  }

  list(): AbtestDef[] {
    return [...this.byName.values()];
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  /** The test of `name`. Throws `abtests.test.unknown`. */
  get(name: string): AbtestDef {
    const def = this.byName.get(name);
    if (def === undefined) throw new LaunchwrightError('abtests.test.unknown', `No A/B test "${name}".`, { context: { test: name } });
    return def;
  }
}

/** The catalog of `defs`. */
export function defineAbtests(...defs: AbtestDef<string, string>[]): AbtestCatalog {
  return new AbtestCatalog(defs);
}
