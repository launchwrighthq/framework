// The words that the kit components show when a prop gives none. `KitProvider` with `text`
// replaces any of them, such as for an app in another language.
import { DATE_WORDS, type DateWords } from './date-words.mts';

/** The default words of the kit components. */
export interface KitText extends DateWords {
  /** The cancel button of a confirm dialog. */
  cancel: string;
  /** The close button of a dialog and of a sheet. */
  close: string;
  /** The confirm button of a `useConfirm` request that names none. */
  confirm: string;
  /** The one button of an alert dialog. */
  ok: string;
  /** The label of the phrase field of a confirm dialog. */
  typeToConfirm: (phrase: string) => string;
  /** The placeholder and the name of the search field of a select. */
  search: string;
  /** What an empty multi-select shows. */
  any: string;
  /** Takes every value out of a multi-select. */
  clear: string;
  /** The result of a search that finds no option. */
  noMatch: string;
  /** The last row of a list while the next page loads. */
  loadingMore: string;
  /** The row of a list whose options did not load. */
  loadFailed: string;
  /** The name of the button that takes one value out. */
  remove: (label: string) => string;
  /** The count of the chosen values of a multi-select. */
  selected: (count: number) => string;
}

/** The English words of the kit. */
export const DEFAULT_KIT_TEXT: Readonly<KitText> = Object.freeze({
  cancel: 'Cancel',
  close: 'Close',
  confirm: 'Confirm',
  ok: 'OK',
  typeToConfirm: (phrase: string) => `Type ${phrase} to confirm`,
  search: 'Search',
  any: 'Any',
  clear: 'Clear',
  noMatch: 'No match',
  loadingMore: 'Loading more',
  loadFailed: 'The options did not load.',
  remove: (label: string) => `Remove ${label}`,
  selected: (count: number) => `${count} selected`,
  ...DATE_WORDS,
});

/** The kit words with `text` over the defaults. */
export function kitText(text: Partial<KitText> | undefined): KitText {
  return { ...DEFAULT_KIT_TEXT, ...text };
}
