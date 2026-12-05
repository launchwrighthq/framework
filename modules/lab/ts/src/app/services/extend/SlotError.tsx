import type { ReactNode } from 'react';

/** The failure of one extension slot, shown in place of the slot. */
export function SlotError({ slot, message }: { slot: string; message: string }): ReactNode {
  return (
    <div className="lab-slot-error" role="alert">
      <strong>{`The ${slot} slot of extend.tsx failed.`}</strong> <span>{message}</span>
    </div>
  );
}
