import { ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { orderExperiments } from '../order.mts';
import type { ExperimentSummary } from '../types.mts';
import { LabLink } from './LabLink.tsx';

const GROUPS = [
  { type: 'ui', label: 'UI' },
  { type: 'data', label: 'Data' },
  { type: 'model', label: 'Model' },
  { type: 'review', label: 'Review' },
] as const;

const FILTERS = [
  { value: 'open', label: 'Open' },
  { value: 'all', label: 'All' },
];

export interface SidebarProps {
  experiments: readonly ExperimentSummary[];
  current: string | null;
}

function groupsOf(list: readonly ExperimentSummary[]): Array<{ label: string; items: ExperimentSummary[] }> {
  const known = new Set<string>(GROUPS.map((g) => g.type));
  const groups: Array<{ label: string; items: ExperimentSummary[] }> = GROUPS.map((g) => ({ label: g.label, items: list.filter((e) => e.type === g.type) }));
  groups.push({ label: 'Other', items: list.filter((e) => !known.has(e.type ?? '')) });
  return groups.filter((g) => g.items.length > 0);
}

/** Every experiment grouped by type, with a status dot, and the Open or All filter. */
export function Sidebar({ experiments, current }: SidebarProps): ReactNode {
  const [filter, setFilter] = useState('all');
  const shown = orderExperiments(experiments).filter((e) => filter === 'all' || e.status === 'open' || e.slug === current);
  return (
    <nav className="lab-sidebar" aria-label="Experiments">
      <LabLink slug={null} className="lab-brand">
        <span className="lab-brand-name">Lab</span>
        <span className="lab-muted">{`${experiments.length} experiments`}</span>
      </LabLink>
      <ToggleGroup label="Show" items={FILTERS} value={filter} onChange={setFilter} />
      {groupsOf(shown).map((group) => (
        <section key={group.label} className="lab-sidebar-group">
          <h2>{group.label}</h2>
          <ul>
            {group.items.map((e) => (
              <li key={e.slug}>
                <LabLink slug={e.slug} current={e.slug === current} className={e.fault ? 'lab-sidebar-item lab-fault' : 'lab-sidebar-item'}>
                  <span className={`lab-dot lab-dot--${e.fault ? 'fault' : (e.status ?? 'fault')}`} aria-hidden="true" />
                  <span>{e.slug}</span>
                  <span className="lab-visually-hidden">{e.fault ? ', broken' : `, ${e.status}`}</span>
                </LabLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className="lab-sidebar-hint">lw lab new &lt;slug&gt; --type ui</p>
    </nav>
  );
}
