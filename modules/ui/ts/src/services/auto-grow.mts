// The height of a text area that grows with its text. It measures `scrollHeight`, because the
// web views of some host apps do not know `field-sizing: content`.
import { watchWidth } from './width-watch.mts';

/** The most lines a text area grows to before it scrolls. */
export const GROW_MAX_ROWS = 6;

export interface GrowRows {
  min: number;
  max: number;
}

const px = (value: string): number => parseFloat(value) || 0;

/** Sets the height of `field` to its text, from `min` to `max` lines. A longer text scrolls inside. */
export function growField(field: HTMLTextAreaElement, { min, max }: GrowRows): void {
  const style = getComputedStyle(field);
  const line = parseFloat(style.lineHeight) || px(style.fontSize) * 1.4;
  const padding = px(style.paddingTop) + px(style.paddingBottom);
  const border = px(style.borderTopWidth) + px(style.borderBottomWidth);
  const parent = field.parentElement;
  const held = parent?.style.minHeight ?? '';
  // The parent keeps its height while the field is short, so the page does not scroll.
  if (parent) parent.style.minHeight = `${parent.offsetHeight}px`;
  field.style.height = '0';
  const text = field.scrollHeight - padding;
  // A field that is not laid out has no text height. Its first width calls this again.
  field.style.height = '';
  if (text > 0) {
    const least = min * line;
    const most = Math.max(min, max) * line;
    field.style.height = `${Math.ceil(Math.min(most, Math.max(least, text)) + padding + border)}px`;
    // One px of rounding is not a line that needs a scroll bar.
    field.style.overflowY = text > most + 1 ? 'auto' : 'hidden';
  }
  if (parent) parent.style.minHeight = held;
}

/** Grows `field` now, on each new width and after each font load. Returns the stop call, which gives the height back to the stylesheet. */
export function watchGrow(field: HTMLTextAreaElement, rows: () => GrowRows): () => void {
  const grow = (): void => growField(field, rows());
  grow();
  const stop = watchWidth(field, grow);
  return () => {
    stop();
    field.style.height = '';
    field.style.overflowY = '';
  };
}
