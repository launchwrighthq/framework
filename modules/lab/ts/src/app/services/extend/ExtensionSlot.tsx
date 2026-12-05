import type { ReactNode } from 'react';
import { SlotBoundary } from './SlotBoundary.tsx';
import { SlotError } from './SlotError.tsx';
import type { LabExtensionApi, LabExtensionSlot } from './types.mts';
import type { ExtensionState } from './use-extension.mts';

export interface ExtensionSlotProps {
  slot: LabExtensionSlot;
  extension: ExtensionState;
  lab: LabExtensionApi;
}

/** Mounts one slot of `extend.tsx`. A load or render failure shows in the slot with its error. */
export function ExtensionSlot({ slot, extension, lab }: ExtensionSlotProps): ReactNode {
  if (extension.error) return <SlotError slot={slot} message={extension.error.message} />;
  const Slot = extension.module?.[slot];
  if (!Slot) return null;
  return (
    <div className={`lab-slot lab-slot--${slot}`}>
      <SlotBoundary slot={slot}>
        <Slot lab={lab} />
      </SlotBoundary>
    </div>
  );
}
