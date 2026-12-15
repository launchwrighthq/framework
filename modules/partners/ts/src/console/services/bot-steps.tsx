/** @jsxImportSource react */
// The activation of a partner bot as the operator reads it: the seven steps of the lease, a track
// of seven dots for the grid, a step list for the sheet with Telegram's answer on a failed step, and
// the state line that names where the bot stands.
import { StatusBadge, type StatusTone } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

/** The steps of the activation, in the order the lease runs them. */
export const ACTIVATION_STEPS = ['token', 'webhook', 'profile', 'commands', 'menu', 'link', 'activate'] as const;

const STEP_LABELS: Record<string, string> = { token: 'Token', webhook: 'Webhook', profile: 'Profile', commands: 'Commands', menu: 'Menu', link: 'Link', activate: 'Active' };

export interface LeaseWire {
  state: string;
  creatingBy: string | null;
  botId: string | null;
  steps: { done: string[]; failed: { step: string; message: string } | null; photo?: { message: string } | null | undefined };
}

export interface PoolBotRow {
  id: string;
  name: string;
  state: string;
  reason: string | null;
  suggestedUsername: string;
  username: string | null;
  lease: LeaseWire | null;
}

type StepState = 'done' | 'failed' | 'todo';

const stepState = (lease: LeaseWire | null, step: string): StepState => {
  if (lease?.steps.failed?.step === step) return 'failed';
  return lease?.steps.done.includes(step) === true ? 'done' : 'todo';
};

/** Where a bot stands, in a few words, with its tone. */
export function standing(row: Pick<PoolBotRow, 'state' | 'lease'>): { label: string; tone: StatusTone } {
  const lease = row.lease;
  if (row.state === 'requested') return { label: 'New request', tone: 'warning' };
  if (row.state === 'active') return { label: 'Live', tone: 'success' };
  if (row.state === 'suspended') return { label: 'Suspended', tone: 'error' };
  if (row.state === 'rejected') return { label: 'Rejected', tone: 'error' };
  if (row.state === 'withdrawn' || row.state === 'deleted') return { label: row.state === 'deleted' ? 'Deleted' : 'Withdrawn', tone: 'neutral' };
  if (lease?.steps.failed != null) return { label: `${STEP_LABELS[lease.steps.failed.step] ?? lease.steps.failed.step} failed`, tone: 'error' };
  if (lease === null || lease.botId === null) return { label: lease?.state === 'creating' ? 'Creating in Telegram' : 'Waiting for Telegram', tone: 'warning' };
  return { label: `Setting up ${Math.min(lease.steps.done.length + 1, ACTIVATION_STEPS.length)} of ${ACTIVATION_STEPS.length}`, tone: 'info' };
}

export function Standing({ row }: { row: Pick<PoolBotRow, 'state' | 'lease' | 'reason'> }): ReactNode {
  const s = standing(row);
  return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
}

/** Seven dots, one per step: done, failed or still to do. */
export function StepTrack({ name, lease }: { name: string; lease: LeaseWire | null }): ReactNode {
  const done = lease?.steps.done.length ?? 0;
  return (
    <ol className="lw-partners-step-track" aria-label={`Activation of ${name}: ${done} of ${ACTIVATION_STEPS.length} steps`}>
      {ACTIVATION_STEPS.map((step) => (
        <li key={step} data-state={stepState(lease, step)} title={STEP_LABELS[step]} />
      ))}
    </ol>
  );
}

/** The note of a profile step whose photo Telegram did not take. The bot is live without the photo. */
const photoNote = (lease: LeaseWire | null, step: string): { note: string } | Record<string, never> =>
  step === 'profile' && lease?.steps.photo != null ? { note: `Photo not set: ${lease.steps.photo.message}` } : {};

/** The step list of the sheet: approval, creation in Telegram, then the seven steps. */
export function StepList({ state, lease }: { state: string; lease: LeaseWire | null }): ReactNode {
  const rows: Array<{ key: string; label: string; state: StepState; message?: string; note?: string }> = [
    { key: 'approved', label: 'Approved', state: state === 'requested' ? 'todo' : 'done' },
    { key: 'created', label: 'Created in Telegram', state: lease?.botId != null ? 'done' : 'todo' },
    ...ACTIVATION_STEPS.map((step) => {
      const s = stepState(lease, step);
      return { key: step, label: STEP_LABELS[step] ?? step, state: s, ...(s === 'failed' && lease?.steps.failed != null ? { message: lease.steps.failed.message } : {}), ...photoNote(lease, step) };
    }),
  ];
  return (
    <ol className="lw-partners-step-list" aria-label="Activation">
      {rows.map((r) => (
        <li key={r.key} data-state={r.state}>
          <span>{r.label}</span>
          {r.message !== undefined ? <small role="alert">{r.message}</small> : null}
          {r.note !== undefined ? <small>{r.note}</small> : null}
        </li>
      ))}
    </ol>
  );
}
