// The approval kinds and their registry.
import { BootError, LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { LEAF } from '@launchwrighthq/rbac';
import type { ApplyContext, ApprovalKind } from './types.mts';

/** A kind name: lower case words with dots, for example `broadcasts.send`. */
export const KIND = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/;

export interface ApprovalKindDefinition<S extends z.ZodType> {
  kind: string;
  schema: S;
  permission: string;
  apply(payload: z.output<S>, ctx: ApplyContext): Promise<void> | void;
}

/**
 * Declares one kind of request. Throws `BootError('approvals.kind.malformed')` for a name outside
 * `KIND`, and `BootError('approvals.kind.permission')` when `permission` is not `area.verb`.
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
  return Object.freeze({
    kind: def.kind,
    schema: def.schema as z.ZodType<z.output<S>>,
    permission: def.permission,
    apply: def.apply,
  });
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
