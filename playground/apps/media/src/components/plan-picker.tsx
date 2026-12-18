/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';

export interface Plan {
  id: string;
  name: string;
  /** The price in cents. */
  cents: number;
  /** The length in days. */
  days: number;
}

/** Cents as US dollars, such as $14.99. */
export function money(cents: number): string {
  return new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

/** The price of one week of `plan`. */
export function weekly(plan: Plan): number {
  return Math.round((plan.cents / plan.days) * 7);
}

/** The saving of `plan` against `base` per week, in whole percent. */
export function saving(plan: Plan, base: Plan): number {
  return Math.round((1 - weekly(plan) / weekly(base)) * 100);
}

export interface PlanPickerProps {
  plans: readonly Plan[];
  value: string;
  onChange: (id: string) => void;
}

/** The plans as one radio group: name, price per week, price and the saving against the first plan. */
export function PlanPicker(props: PlanPickerProps) {
  const base = () => props.plans[0] as Plan;
  return (
    <div class="media-plans" role="radiogroup" aria-label="Plan">
      <For each={props.plans}>
        {(plan) => (
          <button type="button" role="radio" class="media-plan" aria-checked={props.value === plan.id} onClick={() => props.onChange(plan.id)}>
            <span class="media-plan__dot" aria-hidden="true" />
            <span class="media-plan__name">
              <strong>{plan.name}</strong>
              <span>{money(weekly(plan))} / week</span>
            </span>
            <span class="media-plan__price">
              <Show when={saving(plan, base()) > 0}>
                <span class="media-plan__saving">-{saving(plan, base())}%</span>
              </Show>
              <strong>{money(plan.cents)}</strong>
            </span>
          </button>
        )}
      </For>
    </div>
  );
}
