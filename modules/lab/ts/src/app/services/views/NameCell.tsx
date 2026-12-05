import { Badge } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { LabLink } from '../shell/LabLink.tsx';
import { ESCAPE_TONE } from '../shell/tones.mts';
import type { ExperimentSummary } from '../types.mts';

/** The title, the badges and the slug of a list row, indented by its round. */
export function NameCell({ e, depth }: { e: ExperimentSummary; depth: number }): ReactNode {
  return (
    <th scope="row" className="lab-name-cell" style={{ paddingInlineStart: `${12 + depth * 22}px` }}>
      <LabLink slug={e.slug} className={e.fault ? 'lab-title-link lab-fault' : 'lab-title-link'}>
        {e.fault ? e.slug : e.title}
      </LabLink>
      {e.custom ? <Badge tone={ESCAPE_TONE}>custom</Badge> : null}
      {e.extend ? <Badge tone={ESCAPE_TONE}>extended</Badge> : null}
      {e.fault ? null : <span className="lab-slug">{e.slug}</span>}
    </th>
  );
}
