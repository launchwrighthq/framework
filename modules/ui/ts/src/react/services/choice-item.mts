import type { ReactNode } from 'react';

export interface ChoiceItem {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}
