/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { headingTag, type SectionHeadLevel } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { InfoTooltip } from './overlays.tsx';
import '../../services/kit-css/section-head.css';

export interface SectionHeadProps {
  title: ReactNode;
  /** 1 gives an `h1` (28 px, a page), 2 an `h2` (20 px, a card), 3 an `h3` (16 px, a widget or a form section). Default 2. */
  level?: SectionHeadLevel | undefined;
  /** One muted line under the title. */
  description?: ReactNode;
  /** The text of an (i) tooltip after the title. */
  hint?: string | undefined;
  /** A badge after the title. */
  status?: ReactNode;
  /** Buttons at the right end, centred on the title line. */
  actions?: ReactNode;
  /** The id of the heading, for the `aria-labelledby` of the section that the head opens. */
  titleId?: string | undefined;
  /** Extra classes of the parts, after the kit classes. */
  classes?: { title?: string; description?: string; actions?: string };
  className?: string;
}

/**
 * The head of a page, a card or a widget. The title line and the actions share the first grid
 * row, so the actions centre on the title line and not on the title and the description together.
 */
export function SectionHead({ title, level, description, hint, status, actions, titleId, classes, className }: SectionHeadProps): ReactNode {
  const k = useKitClass('section-head');
  const Heading = headingTag(level);
  return (
    <div className={cx(k('root'), className)}>
      <div className={k('layout')}>
        <div className={k('line')}>
          <Heading id={titleId} className={cx(k('title', Heading), classes?.title)}>
            {title}
          </Heading>
          {hint ? <InfoTooltip text={hint} /> : null}
          {status ? <span className={k('status')}>{status}</span> : null}
        </div>
        {description ? <div className={cx(k('description'), classes?.description)}>{description}</div> : null}
        {actions ? <div className={cx(k('actions'), classes?.actions)}>{actions}</div> : null}
      </div>
    </div>
  );
}
