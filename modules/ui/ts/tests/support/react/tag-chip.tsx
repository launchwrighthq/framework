/** @jsxImportSource react */
// The TagChip cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { TagChip, TagChipAdd } from '../../../src/react/index.mts';

/** The calls of the `buttons` case, in order. */
export const tagCalls: string[] = [];

export const cases: Record<string, () => ReactNode> = {
  tagChip: () => <TagChip value="retainer" onRemove={() => undefined} />,
  buttons: () => (
    <div onClick={() => tagCalls.push('parent')}>
      <TagChip value="vip" label="VIP" onClick={() => tagCalls.push('pick')} onRemove={() => tagCalls.push('remove')} />
      <TagChipAdd onClick={() => tagCalls.push('add')} />
    </div>
  ),
};
