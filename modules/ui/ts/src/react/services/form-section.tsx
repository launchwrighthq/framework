/** @jsxImportSource react */
import { type ReactNode, useId } from 'react';
import { headingTag, type SectionHeadLevel } from '../../services/kit-rules.mts';
import { cx, useKitClass } from './context.tsx';
import { InfoTooltip } from './tooltip.tsx';
import '../../services/kit-css/form-section.css';

export interface FormSectionProps {
  title: ReactNode;
  /** After the title. A string is the text of an (i) tooltip, and a node, such as a warning, shows as it is. */
  info?: ReactNode;
  /** At the end of the head, such as a small button or a count. */
  action?: ReactNode;
  /** `frame` (default) puts the title over a thin frame. `card` puts the title in the head of a card. */
  variant?: 'frame' | 'card' | undefined;
  /** One or two columns of fields. Two fall back to one when a column gets under 220 px. A child with `data-wide="true"` takes the row. Default 1. */
  columns?: 1 | 2 | undefined;
  /** The heading level of the title. Default 3. */
  level?: SectionHeadLevel | undefined;
  children?: ReactNode;
  className?: string | undefined;
}

/** A group of related fields in a form, with a title. */
export function FormSection({ title, info, action, variant, columns, level, children, className }: FormSectionProps): ReactNode {
  const k = useKitClass('form-section');
  const id = useId();
  const Heading = headingTag(level ?? 3);
  return (
    <section aria-labelledby={`${id}-title`} className={cx(k('root', variant === 'card' && 'card'), className)}>
      <div className={k('head')}>
        <Heading id={`${id}-title`} className={k('title')}>
          {title}
        </Heading>
        {typeof info === 'string' && info !== '' ? <InfoTooltip text={info} /> : info}
        {action ? <div className={k('action')}>{action}</div> : null}
      </div>
      <div className={k('body')} data-columns={columns ?? 1}>
        {children}
      </div>
    </section>
  );
}
