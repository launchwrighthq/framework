// The controls and the sample data that the kit stories of several components share.
import { action, boolean, text } from './controls.mts';

export const STATUS_TONES = ['neutral', 'info', 'success', 'warning', 'error'];
export const LOCALES = ['en', 'de', 'fr', 'ja'];

/** The text of a `long text` preset. */
export const LONG = 'The new name shows on every invoice, every reminder and every export of the project. Members see it at once, and old links keep working.';

/** A menu item or a tab as the panel edits it: plain data, no callback and no panel content. */
export interface Entry {
  id: string;
  label: string;
  disabled?: boolean;
  count?: number | null;
}

/** The props that the story wrapper of a dialog and of a sheet takes. */
export interface DialogStoryProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  children: string;
}

/** The controls of `DialogStoryProps`. */
export const DIALOG_CONTROLS = {
  open: boolean(false, { about: 'Starts the overlay open. The trigger button opens it too.' }),
  title: text('Rename project', { about: 'The heading that labels the overlay.' }),
  description: text('The new name shows on every invoice of the project.', { about: 'A line under the heading. It describes the overlay.' }),
  children: text('Type the new name and save.', { about: 'The body of the overlay.', multiline: true }),
  onClose: action('onClose', { about: 'Called on Escape and on a click on the backdrop. The parent sets open to false.' }),
};
