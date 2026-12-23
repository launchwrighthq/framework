// The framework fact kinds. A goal fact `goal.<number>` is a kind of its own for each goal, so the
// registry does not hold it. A product adds a kind to `FACT_KINDS`.
import type { FactKind } from './registries.mts';

export const FRAMEWORK_FACT_KINDS: readonly FactKind[] = [
  { name: 'link.clicked', label: 'Link opened' },
  { name: 'bot.started', label: 'Bot started' },
  { name: 'user.registered', label: 'Registered', once: true },
  { name: 'user.returning', label: 'Returned', once: true },
  { name: 'checkout.started', label: 'Pressed buy' },
  { name: 'user.paid_first', label: 'First payment', once: true },
  { name: 'user.paid', label: 'Payment' },
  { name: 'user.refunded', label: 'Refund' },
  { name: 'content.started_first', label: 'Started content', once: true },
  { name: 'content.completed', label: 'Completed content' },
];

const GOAL_KIND = /^goal\.([1-9][0-9]{0,4})$/;

/** The fact kind of goal `number`. */
export const goalKind = (number: number): string => `goal.${number}`;

/** The goal number of a fact kind, or null for a kind that is not a goal. */
export function goalNumberOf(kind: string): number | null {
  const m = GOAL_KIND.exec(kind);
  return m?.[1] === undefined ? null : Number(m[1]);
}

/** The item of a content fact as `<kind>:<key>`, or null. The first start names it in the payload only: its subject is empty. */
export function contentOf(fact: { kind: string; subject: string; payload: Record<string, unknown> }): string | null {
  if (!fact.kind.startsWith('content.')) return null;
  const target = fact.payload.target as { kind?: unknown; key?: unknown } | undefined;
  if (typeof target?.kind === 'string' && typeof target.key === 'string') return `${target.kind}:${target.key}`;
  return fact.subject === '' ? null : fact.subject;
}
