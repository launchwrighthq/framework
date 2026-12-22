// The state machine of the accordion: the open items and the keys between the headers.
import { rovingIndex } from '../keys.mts';
import { KitMachine } from './machine.mts';

export interface AccordionMachineProps {
  items: ReadonlyArray<{ id: string; disabled?: boolean | undefined }>;
  /** The open items when the parent owns them. */
  open?: readonly string[] | undefined;
  multiple?: boolean | undefined;
  onOpenChange?: ((open: string[]) => void) | undefined;
}

export class AccordionMachine extends KitMachine<{ own: readonly string[] }> {
  constructor(
    private readonly props: () => AccordionMachineProps,
    defaultOpen: readonly string[] | undefined,
  ) {
    super({ own: defaultOpen ?? [] });
  }

  isOpen(id: string): boolean {
    return this.open().includes(id);
  }

  /** Opens or folds one item. Without `multiple` an item that opens folds the others. */
  toggle(id: string): void {
    const open = this.open();
    const others = this.props().multiple ? open.filter((entry) => entry !== id) : [];
    const next = open.includes(id) ? open.filter((entry) => entry !== id) : [...others, id];
    this.set({ own: next });
    this.props().onOpenChange?.(next);
  }

  /** The header that takes the focus after `key` on the header at `index`, or null for another key. */
  step(key: string, index: number): number | null {
    const { items } = this.props();
    return rovingIndex(key, index, items.length, (i) => items[i]?.disabled === true, 'vertical');
  }

  private open(): readonly string[] {
    return this.props().open ?? this.state().own;
  }
}
