/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { Button } from '../button.tsx';

export function actionButton(label: string): JSX.Element {
  return label ? (
    <Button variant="secondary" size="sm">
      {label}
    </Button>
  ) : undefined;
}
