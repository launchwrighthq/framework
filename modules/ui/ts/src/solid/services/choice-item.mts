import type { JSX } from 'solid-js';

export interface ChoiceItem {
  value: string;
  label: JSX.Element;
  disabled?: boolean;
}
