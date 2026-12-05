import type { BadgeTone } from '@launchwrighthq/ui/react';
import type { Status } from '../types.mts';

const STATUS_TONES: Record<Status, BadgeTone> = { open: 'info', picked: 'success', shipped: 'primary', dropped: 'neutral' };

export function statusTone(status: Status | null): BadgeTone {
  return status === null ? 'error' : STATUS_TONES[status];
}

export const TYPE_TONE: BadgeTone = 'secondary';
export const ESCAPE_TONE: BadgeTone = 'warning';
