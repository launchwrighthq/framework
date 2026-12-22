// ShareFigure: a share beside a value, such as `33%`, that says what it is a share of.
import { Tooltip } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import './css/chart.css';

export interface ShareFigureProps {
  /** The share as text, such as `33%`. */
  share: string;
  /** The share as a sentence, such as `33% of Registered`: its tooltip and its accessible name. */
  hint?: string | undefined;
}

/** A share after a value: plain, or with its sentence as a tooltip on hover, focus and tap. */
export function ShareFigure({ share, hint }: ShareFigureProps): ReactNode {
  if (hint === undefined) return <span className="lw-console-share">{share}</span>;
  return (
    <Tooltip content={hint}>
      {(trigger) => (
        <button type="button" className="lw-console-share" data-hint="true" {...trigger} aria-label={hint} onClick={trigger.onFocus}>
          {share}
        </button>
      )}
    </Tooltip>
  );
}
