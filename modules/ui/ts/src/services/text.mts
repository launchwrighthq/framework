// The words that the kit components show when a prop gives none. `KitProvider` with `text`
// replaces any of them, such as for an app in another language.

/** The default words of the kit components. */
export interface KitText {
  /** The cancel button of a confirm dialog. */
  cancel: string;
  /** The one button of an alert dialog. */
  ok: string;
  /** The label of the phrase field of a confirm dialog. */
  typeToConfirm: (phrase: string) => string;
}

/** The English words of the kit. */
export const DEFAULT_KIT_TEXT: Readonly<KitText> = Object.freeze({
  cancel: 'Cancel',
  ok: 'OK',
  typeToConfirm: (phrase: string) => `Type ${phrase} to confirm`,
});

/** The kit words with `text` over the defaults. */
export function kitText(text: Partial<KitText> | undefined): KitText {
  return { ...DEFAULT_KIT_TEXT, ...text };
}
