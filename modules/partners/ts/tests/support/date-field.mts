// Types a day into the kit date field of a console form. The day is a UTC `YYYY-MM-DD`, which the
// field reads in every locale.
import { fireEvent, within } from '@testing-library/react';

const fieldOf = (scope: HTMLElement, label: string): HTMLInputElement => within(scope).getByRole('textbox', { name: label }) as HTMLInputElement;

export function pickDate(scope: HTMLElement, label: string, day: string): void {
  fireEvent.change(fieldOf(scope, label), { target: { value: day } });
  fireEvent.blur(fieldOf(scope, label));
}

/** The text of the date field of `label`: the medium date, or an empty text. */
export const dateText = (scope: HTMLElement, label: string): string => fieldOf(scope, label).value;
