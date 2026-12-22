/** @jsxImportSource react */
// The ListGroup cases. The other kit has the same names.
import type { ReactNode } from 'react';
import { ListGroup, ListGroupItem } from '../../../src/react/index.mts';

export const cases: Record<string, () => ReactNode> = {
  listGroup: () => <ListGroup label="Goals"><ListGroupItem start="Sign-ups" end="240" selected /></ListGroup>,
};
