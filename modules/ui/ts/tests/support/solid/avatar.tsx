/** @jsxImportSource solid-js */
// The Avatar cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { Avatar } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  image: () => <Avatar name="Ada Lovelace" src="https://images.example.com/ada.png" size="xs" referrerPolicy="no-referrer" />,
};
