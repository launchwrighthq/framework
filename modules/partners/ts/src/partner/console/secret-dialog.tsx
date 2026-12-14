/** @jsxImportSource react */
// The dialog of a secret that the server gives once: a new API key, a rotated key, or the signing
// secret of a postbacks integration. The page keeps the value only while the dialog is open.
import { Button, CopyButton, Dialog } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export interface SecretDialogProps {
  title: string;
  value: string;
  /** Rows under the value, such as the name and the access of a key. */
  facts?: ReadonlyArray<[string, string]>;
  onClose: () => void;
}

export function SecretDialog({ title, value, facts = [], onClose }: SecretDialogProps): ReactNode {
  return (
    <Dialog open onClose={onClose} title={title} description="Shown once. Store it now: it cannot be read again.">
      <span className="lw-partners-address lw-partners-secret">
        <code className="lw-partners-mono" data-testid="secret-value">
          {value}
        </code>
        <CopyButton text={value} label="Copy" />
      </span>
      {facts.length > 0 ? (
        <dl className="lw-partners-facts">
          {facts.map(([label, text]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="lw-console-actions">
        <Button onClick={onClose}>Done</Button>
      </div>
    </Dialog>
  );
}
