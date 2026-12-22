/** @jsxImportSource react */
// The Avatar cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { Avatar } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  image: () => <Avatar name="Ada Lovelace" src="https://images.example.com/ada.png" size="xs" referrerPolicy="no-referrer" />,
};
