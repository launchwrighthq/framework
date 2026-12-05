// The sweep of contracts/jobs/states.json: ends expired waits and expired leases.
import type { Db } from '@launchwrighthq/db';
import { type SQL, sql } from 'drizzle-orm';
import type { JobState, LeaseLossPolicy, LostLease, Wake } from '../drivers/queue/contract.mts';
import { effects, jobs } from '../schema.mts';
import { rowsOf } from './sql.mts';
import { resumeEnded } from './wait.mts';

interface SweptRow {
  id: string;
  kind: string;
  state: string;
  generation: number;
}

interface LostRow extends SweptRow {
  payload: unknown;
  tenant_id: string | null;
  lease_losses: number;
  lost_owner: string | null;
  notify: string | null;
}

/** The policies as JSON, or null for "every kind by the default policy". */
function policiesJson(policies: ReadonlyMap<string, LeaseLossPolicy> | undefined): string | null {
  if (policies === undefined) return null;
  const out: Record<string, { mode: string; max: number }> = {};
  for (const [kind, p] of policies) out[kind] = { mode: p.mode, max: p.maxLosses };
  return JSON.stringify(out);
}

/**
 * Ends each expired lease by the policy of the job kind. With policies, only the kinds that they
 * name: another worker registers the other kinds and sweeps them by their own policy. An effect in
 * `submitted` becomes `uncertain`. Its job waits for it unless the policy is `idempotent`: that job
 * calls again with the same key, so it follows the lease loss policy. The lease loss gives the
 * attempt back, and the job dies when `lease_losses` reaches the limit of its kind. The Python
 * queue runs the same statement.
 */
function leasesSql(now: SQL, policies: string | null): SQL {
  return sql`with expired as (
      select j.id, j.lease_owner as owner, j.lease_losses + 1 as losses, coalesce(p.value->>'mode', 'retry') as mode,
        coalesce((p.value->>'max')::int, 3) as max_losses
      from ${jobs} j left join jsonb_each(${policies}::jsonb) p on p.key = j.kind
      where j.state = 'running' and j.lease_until < ${now} and (${policies}::jsonb is null or p.key is not null)
      for update of j skip locked
    ), effect as (
      update ${effects} set state = 'uncertain', last_error = 'lease expired',
        next_check_at = case when policy = 'reconcile' then ${now} end
      where state = 'submitted' and job_id in (select id from expired) returning id, job_id, policy
    ), plan as (
      select x.id, x.owner, x.losses, (x.losses >= x.max_losses) as spent,
        (select min(f.id::text) from effect f where f.job_id = x.id and f.policy <> 'idempotent') as effect_id, x.mode
      from expired x
    ), next as (
      select id, owner, losses, spent, effect_id, case when spent then 'dead'
        when effect_id is not null or mode = 'hold' then 'waiting'
        when mode = 'fail' then 'dead' else 'queued' end as state
      from plan
    )
    update ${jobs} j set state = n.state, lease_losses = n.losses,
      attempts = case when n.state = 'dead' then j.attempts else j.attempts - 1 end,
      lease_owner = case when n.state <> 'waiting' then null
        when n.effect_id is not null then 'effect.settled:' || n.effect_id else 'job.held:' || j.id end,
      lease_until = null,
      run_at = case when n.state = 'queued' then ${now} else j.run_at end,
      generation = case when n.state = 'queued' then j.generation + 1 else j.generation end,
      last_error = case when n.spent then 'lease lost ' || n.losses || ' times' else 'lease expired' end,
      updated_at = ${now}
    from next n where j.id = n.id
    returning j.id, j.kind, j.state, j.generation, j.payload, j.tenant_id, j.lease_losses, n.owner as lost_owner, j.notify`;
}

/** Ends the expired waits: a waiting job goes to `queued`, and a paused one resumes to `queued` later. */
function waitsSql(now: SQL): SQL {
  return sql`with paused as (
      update ${jobs} set paused_from = 'queued', lease_owner = null, lease_until = null, updated_at = ${now}
      where state = 'paused' and paused_from = 'waiting' and lease_until < ${now} returning id
    )
    update ${jobs} set state = 'queued', run_at = ${now}, lease_owner = null, lease_until = null,
      generation = generation + 1, updated_at = ${now}
    where state = 'waiting' and lease_until < ${now} returning id, kind, state, generation`;
}

function lostOf(r: LostRow): LostLease {
  return {
    id: String(r.id),
    kind: r.kind,
    payload: r.payload,
    tenantId: r.tenant_id === null ? null : String(r.tenant_id),
    state: r.state as JobState,
    leaseLosses: Number(r.lease_losses),
    owner: r.lost_owner,
  };
}

/**
 * Runs both sweeps. A job that the lease sweep moves to `dead` resumes its `notify` event in the
 * transaction of the move. Returns the changed job count, the wakes of the jobs that became
 * claimable and the jobs whose lease ended.
 */
export async function sweepJobs(db: Db, now: SQL, policies?: ReadonlyMap<string, LeaseLossPolicy>): Promise<{ count: number; wakes: Wake[]; lost: LostLease[] }> {
  const waits = rowsOf<SweptRow>(await db.execute(waitsSql(now)));
  const { leases, resumed } = await db.transaction(async (tx) => {
    const swept = rowsOf<LostRow>(await tx.execute(leasesSql(now, policiesJson(policies))));
    return { leases: swept, resumed: await resumeEnded(tx, swept, now) };
  });
  const wakes = [...waits, ...leases.filter((r) => r.state === 'queued')].map((r) => ({ id: String(r.id), kind: r.kind, generation: Number(r.generation) }));
  return { count: waits.length + leases.length, wakes: [...wakes, ...resumed], lost: leases.map(lostOf) };
}
