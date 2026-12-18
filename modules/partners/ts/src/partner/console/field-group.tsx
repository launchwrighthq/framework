/** @jsxImportSource react */
// A named group of form fields inside a section or a dialog, such as a list of check boxes: a label
// line, then the fields. It takes the place of a bare fieldset.
import { cx } from '@launchwrighthq/ui/react';
import { type ReactNode, useId } from 'react';

export interface FieldGroupProps {
  label: ReactNode;
  /** Controls on the right of the label line. */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function FieldGroup({ label, actions, className, children }: FieldGroupProps): ReactNode {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={cx('lw-partners-field-group', className)}>
      <div className="lw-console-field-head lw-partners-field-group-head">
        <span id={id}>{label}</span>
        {actions}
      </div>
      {children}
    </div>
  );
}
