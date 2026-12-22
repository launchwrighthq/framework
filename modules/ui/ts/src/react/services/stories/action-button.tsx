/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { Button } from '../button.tsx';

export function actionButton(label: string): ReactNode {
  return label ? (
    <Button variant="secondary" size="sm">
      {label}
    </Button>
  ) : undefined;
}
