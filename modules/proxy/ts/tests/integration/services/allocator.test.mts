// The `assign` cases of fixtures/contract/pool.cases.json on the test Postgres. The Python suite runs the same cases.
import { testDb } from '@launchwrighthq/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { proxyAssignments, proxyTables } from '../../../src/schema.mts';
import { ExitStore } from '../../../src/services/exit-store.mts';
import { casesOf, POOL_CASES } from '../../support/pool-cases.mts';
import { insertAssignment, insertBan, insertExit, makePool, sealedBox, standingClock } from '../../support/pool.mts';

interface Step {
  assign?: { holder: string; task: string; country?: string; subject?: string };
  load?: string;
  release?: { holder: string; task: string };
  invalidate?: string[];
  history?: { holder: string; task: string };
}

interface Scenario {
  profiles: Record<string, Record<string, unknown>>;
  tasks: Record<string, unknown>;
  fallback?: string;
  defaultCountry?: string;
  exits?: Array<{ profile: string; id: string; country?: string; ip?: string; host?: string; port?: number; expiresAt?: string }>;
  assignments?: Array<{ exit: string; task: string; holders: string[] }>;
  bans?: Array<{ exit: string; task: string; subject: string }>;
  steps: Step[];
}

const t = await testDb({ driver: 'pg', tables: proxyTables });

async function outcome(run: () => Promise<{ exitId: string; profile: string; exit: { country?: string }; expiresAt?: Date } | null>): Promise<Record<string, unknown>> {
  try {
    const a = await run();
    if (a === null) return { null: true };
    return { exit: a.exitId, profile: a.profile, country: a.exit.country, expires: a.expiresAt !== undefined };
  } catch (err) {
    return { error: (err as { code?: string }).code ?? String(err) };
  }
}

function shapeOf(seen: Record<string, unknown>, want: Record<string, unknown>): Record<string, unknown> {
  if ('notExit' in want) return { profile: seen.profile, country: seen.country, notExit: seen.exit === want.notExit ? seen.exit : want.notExit, expires: seen.expires };
  return Object.fromEntries(Object.keys(want).map((k) => [k, seen[k]]));
}

describe('ProxyPool.assign', () => {
  for (const c of casesOf('assign')) {
    it(`${c.name}`, async () => {
      const s = c.input as unknown as Scenario;
      const want = c.expect as Array<{ step: number } & Record<string, unknown>>;
      const clock = standingClock(POOL_CASES.now);
      const box = sealedBox();
      const now = clock.date();
      const pool = makePool(
        t.db,
        { profiles: s.profiles, tasks: s.tasks, ...(s.fallback ? { fallback: s.fallback } : {}), ...(s.defaultCountry ? { defaultCountry: s.defaultCountry } : {}) },
        { clock, box },
      );
      for (const x of s.exits ?? []) await insertExit(t.db, box, { ...x, driver: String(s.profiles[x.profile]?.driver) }, now);
      for (const a of s.assignments ?? []) for (const holder of a.holders) await insertAssignment(t.db, { exit: a.exit, task: a.task, holder }, now);
      for (const b of s.bans ?? []) await insertBan(t.db, b, now);

      const seen: unknown[] = [];
      for (const [i, step] of s.steps.entries()) {
        if (step.assign) {
          const { holder, task, ...opts } = step.assign;
          const expected = Object.fromEntries(Object.entries(want.find((w) => w.step === i) ?? {}).filter(([k]) => k !== 'step'));
          const got = await outcome(() => pool.assign(holder, task, opts));
          seen.push({ step: i, ...shapeOf(got, expected) });
        } else if (step.load) {
          seen.push({ step: i, load: Object.fromEntries((await pool.load(step.load)).map((r) => [r.exitId, r.live])) });
        } else if (step.release) {
          await pool.release(step.release.holder, step.release.task);
        } else if (step.invalidate) {
          await new ExitStore(t.db).invalidate(step.invalidate, now);
        } else if (step.history) {
          const rows = await t.db
            .select({ reason: proxyAssignments.releaseReason })
            .from(proxyAssignments)
            .where(and(eq(proxyAssignments.task, step.history.task), eq(proxyAssignments.holder, step.history.holder)))
            .orderBy(asc(proxyAssignments.id));
          seen.push({ step: i, history: rows.map((r) => r.reason) });
        }
      }
      expect(seen).toEqual(want);
    });
  }
});
