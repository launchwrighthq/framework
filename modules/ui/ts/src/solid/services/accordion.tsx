/** @jsxImportSource solid-js */
import ChevronDown from 'lucide-solid/icons/chevron-down';
import { createUniqueId, For, type JSX, Show } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { AccordionMachine } from '../../services/machines/accordion.mts';
import { cx, useKitClass } from './context.tsx';
import { bindKitMachine } from './machine.mts';
import '../../services/kit-css/accordion.css';

export interface AccordionItem {
  id: string;
  title: JSX.Element;
  content: JSX.Element;
  /** At the right end of the header, such as a count. It is part of the button, so it holds no control. */
  end?: JSX.Element;
  disabled?: boolean | undefined;
}

export interface AccordionProps {
  items: readonly AccordionItem[];
  /** Keeps the other items open when one opens. */
  multiple?: boolean | undefined;
  /** The ids of the open items when the parent owns them. */
  open?: readonly string[] | undefined;
  defaultOpen?: readonly string[] | undefined;
  onOpenChange?: ((open: string[]) => void) | undefined;
  /** The heading level of each header, for the outline of the page. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6 | undefined;
  class?: string | undefined;
}

/** More panels than this make too many landmarks, so they are no regions. */
const MAX_REGIONS = 6;

/** A stack of sections that fold. Tab, the up and down arrows, Home and End move between the headers. */
export function Accordion(props: AccordionProps): JSX.Element {
  const k = useKitClass('accordion');
  const id = createUniqueId();
  const m = new AccordionMachine(() => props, props.defaultOpen);
  const state = bindKitMachine(m);
  const isOpen = (item: AccordionItem): boolean => {
    state();
    return m.isOpen(item.id);
  };
  const region = (): boolean => props.items.length <= MAX_REGIONS;
  const move = (event: KeyboardEvent, index: number): void => {
    const next = m.step(event.key, index);
    if (next === null) return;
    event.preventDefault();
    document.getElementById(`${id}-${next}-header`)?.focus();
  };
  return (
    <div class={cx(k('root'), props.class)}>
      <For each={props.items}>
        {(item, index) => (
          <div class={k('item')}>
            <Dynamic component={`h${props.headingLevel ?? 3}`} class={k('heading')}>
              <button
                type="button"
                id={`${id}-${index()}-header`}
                class={k('trigger')}
                aria-expanded={isOpen(item)}
                aria-controls={`${id}-${index()}-panel`}
                disabled={item.disabled}
                onClick={() => m.toggle(item.id)}
                onKeyDown={(event) => move(event, index())}
              >
                <span class={k('title')}>{item.title}</span>
                <Show when={item.end}>{(end) => <span class={k('end')}>{end()}</span>}</Show>
                <ChevronDown class={k('chevron')} aria-hidden="true" />
              </button>
            </Dynamic>
            <div id={`${id}-${index()}-panel`} role={region() ? 'region' : undefined} aria-labelledby={region() ? `${id}-${index()}-header` : undefined} class={k('panel')} hidden={!isOpen(item)}>
              <div class={k('body')}>{item.content}</div>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}
