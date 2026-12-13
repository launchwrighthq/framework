/** @jsxImportSource react */
// The permission grid of the member dialogs: one box per page group with its leaves. Every leaf
// shows, so the granter sees what an owner can add; a leaf that the granter does not hold is
// greyed and cannot be ticked.
import { Checkbox } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export const NOT_HELD = 'You do not hold this permission.';

/** The leaves by group, in the order of the first leaf of each group. */
export function leafGroups(leaves: readonly string[]): Array<{ group: string; leaves: string[] }> {
  const out: Array<{ group: string; leaves: string[] }> = [];
  for (const leaf of leaves) {
    const group = leaf.slice(0, leaf.indexOf('.'));
    const found = out.find((g) => g.group === group);
    if (found) found.leaves.push(leaf);
    else out.push({ group, leaves: [leaf] });
  }
  return out;
}

const title = (group: string): string => group.charAt(0).toUpperCase() + group.slice(1);

export interface LeafGridProps {
  leaves: readonly string[];
  /** The leaves that the granter may tick. */
  grantable: ReadonlySet<string>;
  value: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}

export function LeafGrid({ leaves, grantable, value, onChange }: LeafGridProps): ReactNode {
  const toggle = (picked: readonly string[], on: boolean): void => {
    const next = new Set(value);
    for (const leaf of picked) if (on) next.add(leaf);
    else next.delete(leaf);
    onChange(next);
  };
  return (
    <div className="lw-partners-leaf-grid" role="group" aria-label="Permissions">
      {leafGroups(leaves).map(({ group, leaves: own }) => {
        const free = own.filter((l) => grantable.has(l));
        const ticked = own.filter((l) => value.has(l)).length;
        return (
          <fieldset key={group} className="lw-partners-leaf-group">
            <Checkbox
              label={title(group)}
              aria-label={`All of ${group}`}
              checked={ticked === own.length}
              disabled={free.length === 0}
              onChange={(e) => toggle(free, e.currentTarget.checked)}
            />
            {own.map((leaf) => (
              <span key={leaf} title={grantable.has(leaf) ? undefined : NOT_HELD}>
                <Checkbox label={leaf.slice(group.length + 1)} aria-label={leaf} checked={value.has(leaf)} disabled={!grantable.has(leaf)} onChange={(e) => toggle([leaf], e.currentTarget.checked)} />
              </span>
            ))}
          </fieldset>
        );
      })}
    </div>
  );
}
