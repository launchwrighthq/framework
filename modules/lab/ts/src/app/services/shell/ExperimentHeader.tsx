import { Badge, Button } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { ExperimentDetail } from '../types.mts';
import { HeaderFacts } from './HeaderFacts.tsx';
import { LabLink } from './LabLink.tsx';
import { ESCAPE_TONE, statusTone, TYPE_TONE } from './tones.mts';

export interface ExperimentHeaderProps {
  detail: ExperimentDetail;
  onPick(): void;
  onDrop(): void;
}

/** The title, the type and status pills, the question with its facts, and the Pick and Drop buttons. */
export function ExperimentHeader({ detail, onPick, onDrop }: ExperimentHeaderProps): ReactNode {
  const e = detail.experiment;
  return (
    <header className="lab-header">
      <div className="lab-header-main">
        <div className="lab-header-title">
          <h1>{e.title}</h1>
          <Badge tone={TYPE_TONE}>{e.type}</Badge>
          <Badge tone={statusTone(e.status)}>{e.status}</Badge>
          {e.custom ? <Badge tone={ESCAPE_TONE}>custom</Badge> : null}
          {e.extend ? <Badge tone={ESCAPE_TONE}>extended</Badge> : null}
        </div>
        <p className="lab-header-question">
          <span>{e.question}</span>
          <HeaderFacts detail={detail} />
          {e.follows ? (
            <span>
              {'Follows '}
              <LabLink slug={e.follows}>{e.follows}</LabLink>
            </span>
          ) : null}
        </p>
      </div>
      <div className="lab-header-actions">
        {e.status === 'picked' ? <span className="lab-muted">{`Ship with lw lab ship ${e.slug} --ref <commit>`}</span> : null}
        {e.status === 'open' ? <Button onClick={onPick}>Pick</Button> : null}
        {e.status === 'open' || e.status === 'picked' ? (
          <Button variant="secondary" onClick={onDrop}>
            Drop
          </Button>
        ) : null}
      </div>
    </header>
  );
}
