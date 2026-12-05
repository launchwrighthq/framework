// `lw edge plan` and `lw edge apply`: the diff of each capability of a stack against the provider,
// and the writes that remove it. Apply refuses the whole stack before any write when one capability
// names a provider that does not support it.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { supportNote } from './capabilities.mts';
import type { DesiredEntry, DesiredStack } from './desired.mts';
import type { EdgeDriver } from './driver.mts';
import type { EdgeManager } from './manager.mts';
import { desiredState } from './specs.mts';
import { diffState, type EdgeChange, showValue } from './state.mts';

export type PlanItem =
  | { capability: string; provider: string; status: 'unsupported'; message: string; supportedBy: string[] }
  | { capability: string; provider: string; status: 'error'; message: string }
  | { capability: string; provider: string; status: 'ok'; changes: EdgeChange[]; note?: string };

export interface StackPlan {
  stack: DesiredStack;
  items: PlanItem[];
}

export interface PlanSummary {
  changes: number;
  unsupported: number;
  errors: number;
}

function driverFor(manager: EdgeManager, e: DesiredEntry): EdgeDriver<unknown> {
  return manager.capability(e.capability, e.provider, e.options) as unknown as EdgeDriver<unknown>;
}

/** Reads the provider state of every capability of the stack and diffs it with the desired state. */
export async function planStack(manager: EdgeManager, stack: DesiredStack): Promise<StackPlan> {
  const items: PlanItem[] = [];
  for (const e of stack.entries) {
    if (!manager.supports(e.capability, e.provider)) {
      const err = manager.unsupported(e.capability, e.provider);
      items.push({ capability: e.capability, provider: e.provider, status: 'unsupported', message: err.message, supportedBy: err.context.supportedBy as string[] });
      continue;
    }
    try {
      const driver = driverFor(manager, e);
      const changes = diffState(desiredState(e.capability, e.settings), await driver.read(e.settings));
      const note = supportNote(e.capability, e.provider);
      items.push({ capability: e.capability, provider: e.provider, status: 'ok', changes, ...(note ? { note } : {}) });
    } catch (err) {
      items.push({ capability: e.capability, provider: e.provider, status: 'error', message: messageOf(err) });
    }
  }
  return { stack, items };
}

export function summarize(plan: StackPlan): PlanSummary {
  let changes = 0;
  let unsupported = 0;
  let errors = 0;
  for (const i of plan.items) {
    if (i.status === 'ok') changes += i.changes.length;
    else if (i.status === 'unsupported') unsupported += 1;
    else errors += 1;
  }
  return { changes, unsupported, errors };
}

/** The lines that `lw edge plan` prints. A value is shown as JSON; a secret never reaches the state. */
export function formatPlan(plan: StackPlan): string[] {
  const lines = [`plan ${plan.stack.name} (${plan.stack.file})`];
  for (const i of plan.items) {
    const head = `  ${i.capability} via ${i.provider}`;
    if (i.status === 'unsupported') {
      lines.push(`${head}: NOT SUPPORTED. ${i.message}`);
    } else if (i.status === 'error') {
      lines.push(`${head}: ERROR ${i.message}`);
    } else {
      const note = i.note && /^framework code/.test(i.note) ? ` (${i.note})` : '';
      lines.push(`${head}: ${i.changes.length === 0 ? 'no change' : `${i.changes.length} change${i.changes.length === 1 ? '' : 's'}`}${note}`);
      for (const c of i.changes) {
        lines.push(c.action === 'create' ? `    + ${c.key}: ${showValue(c.to)}` : `    ~ ${c.key}: ${showValue(c.from)} -> ${showValue(c.to)}`);
      }
    }
  }
  const s = summarize(plan);
  lines.push(`  summary: ${s.changes} to change, ${s.unsupported} not supported, ${s.errors} failed`);
  return lines;
}

export interface ApplyResult {
  plan: StackPlan;
  /** The number of changes written. */
  written: number;
}

/**
 * Plans and writes the stack. Throws `edge.apply.unsupported` before any read or write when a
 * capability names a provider without that capability; the message names the providers that have it.
 * Throws `edge.apply.failed` at the first failed read or write; the capabilities before it stay written.
 */
export async function applyStack(manager: EdgeManager, stack: DesiredStack, onLine: (line: string) => void = () => undefined): Promise<ApplyResult> {
  const refused = stack.entries.filter((e) => !manager.supports(e.capability, e.provider));
  if (refused.length > 0) {
    const reasons = refused.map((e) => manager.unsupported(e.capability, e.provider).message);
    throw new LaunchwrightError('edge.apply.unsupported', `${stack.file}: apply refused, nothing was written. ${reasons.join(' ')}`, {
      context: { file: stack.file, capabilities: refused.map((e) => `${e.capability}:${e.provider}`) },
    });
  }
  // Build every driver first, so a missing config key stops the apply before the first write.
  const drivers = stack.entries.map((e) => ({ e, driver: driverFor(manager, e) }));
  const items: PlanItem[] = [];
  let written = 0;
  for (const { e, driver } of drivers) {
    try {
      const changes = diffState(desiredState(e.capability, e.settings), await driver.read(e.settings));
      if (changes.length > 0) await driver.apply(e.settings, changes);
      written += changes.length;
      items.push({ capability: e.capability, provider: e.provider, status: 'ok', changes });
      onLine(`  ${e.capability} via ${e.provider}: ${changes.length === 0 ? 'no change' : `wrote ${changes.length}`}`);
    } catch (err) {
      throw new LaunchwrightError('edge.apply.failed', `${stack.file}: ${e.capability} via ${e.provider} failed: ${messageOf(err)}`, {
        cause: err,
        context: { file: stack.file, capability: e.capability, provider: e.provider, written },
      });
    }
  }
  return { plan: { stack, items }, written };
}
