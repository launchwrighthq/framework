// Empties a text field as the user does, so the handlers of the caller run.

/** Clears `field`, fires `input` and gives it the focus. */
export function clearField(field: HTMLInputElement): void {
  // React keeps its own copy of the value on the element. The setter of the prototype goes past it,
  // so React sees a change.
  const prototype = Object.getPrototypeOf(field) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, '');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
}
