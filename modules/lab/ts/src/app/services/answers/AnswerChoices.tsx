import { RadioGroup, ToggleGroup } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { AnswerKind } from '../types.mts';

export interface AnswerOption {
  value: string;
  label: string;
  /** A fact next to the option, such as "2 chose it". */
  detail?: string;
}

const RATINGS = ['1', '2', '3', '4', '5'].map((value) => ({ value, label: value }));

function pairItems(options: readonly AnswerOption[]): Array<{ value: string; label: string }> {
  const [a, b] = options;
  return [
    { value: 'a', label: `${a?.label ?? 'A'} is better` },
    { value: 'tie', label: 'Same' },
    { value: 'b', label: `${b?.label ?? 'B'} is better` },
  ];
}

export interface AnswerChoicesProps {
  kind: AnswerKind;
  options: readonly AnswerOption[];
  value: string;
  onChange(value: string): void;
}

/** The choice of one kind: buttons for `pair` and `rating`, a radio list for `choice` and `label`. */
export function AnswerChoices({ kind, options, value, onChange }: AnswerChoicesProps): ReactNode {
  if (kind === 'pair') return <ToggleGroup label="Which is better" items={pairItems(options)} value={value} onChange={onChange} />;
  if (kind === 'rating') return <ToggleGroup label="Rating from 1 to 5" items={RATINGS} value={value} onChange={onChange} />;
  const items = options.map((o) => ({
    value: o.value,
    label: (
      <span className="lab-option">
        <span>{o.label}</span>
        {o.detail ? <span className="lab-muted">{o.detail}</span> : null}
      </span>
    ),
  }));
  return <RadioGroup legend="Your answer" items={items} value={value} onChange={onChange} />;
}
