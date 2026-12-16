// The approval kinds and their registry.
import { BootError, LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { LEAF } from '@launchwrighthq/rbac';
import type { ApplyContext, ApprovalKind, DecisionContext, LoadContext } from './types.mts';

/** A kind name: lower case words with dots, for example `broadcasts.send`. */
export const KIND = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/;

export interface ApprovalKindDefinition<S extends z.ZodType> {
  kind: string;
  schema: S;
  permission: string;
  apply(payload: z.output<S>, ctx: ApplyContext): Promise<void> | void;
  /** The organisation leaf that files and withdraws a request. Needs `org`. */
  orgLeaf?: string;
  org?(payload: z.output<S>): string;
  subject?(payload: z.output<S>): string;
  input?: z.ZodType;
  reject?(payload: z.output<S>, ctx: DecisionContext): Promise<void> | void;
  withdraw?(payload: z.output<S>, ctx: DecisionContext): Promise<void> | void;
  load?(payload: z.output<S>, ctx: LoadContext): Promise<unknown>;
  /** The approval runs `apply` and keeps the request open until `close`. Needs `subject`. */
  keepOpen?: boolean;
}

/** The optional parts of a definition that `defineApprovalKind` keeps. */
const OPTIONAL = ['orgLeaf', 'org', 'subject', 'input', 'reject', 'withdraw', 'load', 'keepOpen'] as const;

/**
 * Declares one kind of request. Throws `BootError('approvals.kind.malformed')` for a name outside
 * `KIND`, `BootError('approvals.kind.permission')` when `permission` is not `area.verb`, and
 * `BootError('approvals.kind.org')` for an `orgLeaf` that is not a leaf or that has no `org`, and
 * `BootError('approvals.kind.keep_open')` for `keepOpen` without `subject`.
 * The module that defines the kind also registers the leaf with `PERMISSIONS`.
 */
export function defineApprovalKind<S extends z.ZodType>(def: ApprovalKindDefinition<S>): ApprovalKind<z.output<S>> {
  if (!KIND.test(def.kind)) {
    throw new BootError('approvals.kind.malformed', `Approval kind "${def.kind}" is malformed. Use lower case words with dots, for example "broadcasts.send".`, {
      context: { kind: def.kind },
    });
  }
  if (!LEAF.test(def.permission)) {
    throw new BootError('approvals.kind.permission', `Approval kind "${def.kind}" has permission "${def.permission}", which is not a leaf "area.verb".`, {
      context: { kind: def.kind, permission: def.permission },
    });
  }
  if (def.orgLeaf !== undefined && (!LEAF.test(def.orgLeaf) || def.org === undefined)) {
    throw new BootError('approvals.kind.org', `Approval kind "${def.kind}" has organisation leaf "${def.orgLeaf}": it must be a leaf "area.verb", and the kind needs org().`, {
      context: { kind: def.kind, orgLeaf: def.orgLeaf },
    });
  }
  if (def.keepOpen === true && def.subject === undefined) {
    throw new BootError('approvals.kind.keep_open', `Approval kind "${def.kind}" keeps a request open: it needs subject(), so close() can find the request.`, { context: { kind: def.kind } });
  }
  const kind: Record<string, unknown> = { kind: def.kind, schema: def.schema, permission: def.permission, apply: def.apply };
  for (const key of OPTIONAL) if (def[key] !== undefined) kind[key] = def[key];
  return Object.freeze(kind) as unknown as ApprovalKind<z.output<S>>;
}

/** The kinds of one app, keyed by name. */
export class KindRegistry {
  protected readonly byName = new Map<string, ApprovalKind>();

  /** Adds a kind. The same object twice is not an error. Another kind with the same name throws `approvals.kind.exists`. */
  register(kind: ApprovalKind<any>): void {
    const known = this.byName.get(kind.kind);
    if (known === kind) return;
    if (known) {
      throw new BootError('approvals.kind.exists', `Approval kind "${kind.kind}" is registered twice with different definitions.`, {
        context: { kind: kind.kind },
      });
    }
    this.byName.set(kind.kind, kind as ApprovalKind);
  }

  all(): ApprovalKind[] {
    return [...this.byName.values()].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  }

  /** The names of the kinds whose review permission `can` admits, sorted. */
  async reviewable(can: (permission: string) => Promise<boolean>): Promise<string[]> {
    const held = new Map<string, boolean>();
    const names: string[] = [];
    for (const kind of this.all()) {
      if (!held.has(kind.permission)) held.set(kind.permission, await can(kind.permission));
      if (held.get(kind.permission)) names.push(kind.kind);
    }
    return names;
  }

  /** The kind with this name. Throws `approvals.kind.unknown`. */
  get(name: string): ApprovalKind {
    const kind = this.byName.get(name);
    if (!kind) {
      throw new LaunchwrightError('approvals.kind.unknown', `Approval kind "${name}" is not registered. Register it with app.get(APPROVALS).register(kind).`, {
        context: { kind: name },
      });
    }
    return kind;
  }
}
