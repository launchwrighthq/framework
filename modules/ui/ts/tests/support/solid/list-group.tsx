/** @jsxImportSource solid-js */
// The ListGroup cases. The other kit has the same names.
import type { JSX } from 'solid-js';
import { ListGroup, ListGroupItem } from '../../../src/solid/index.mts';

export const cases: Record<string, () => JSX.Element> = {
  listGroup: () => <ListGroup label="Goals"><ListGroupItem start="Sign-ups" end="240" selected /></ListGroup>,
};
