/** @jsxImportSource react */
import ChevronDown from 'lucide-react/icons/chevron-down';
import { type ReactNode, useId } from 'react';
import { AccordionMachine } from '../../services/machines/accordion.mts';
import { cx, useKitClass } from './context.tsx';
import { useKitMachine } from './machine.mts';
import '../../services/kit-css/accordion.css';

export interface AccordionItem {
  id: string;
  title: ReactNode;
  content: ReactNode;
  /** At the right end of the header, such as a count. It is part of the button, so it holds no control. */
  end?: ReactNode;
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
  className?: string | undefined;
}

/** More panels than this make too many landmarks, so they are no regions. */
const MAX_REGIONS = 6;

/** A stack of sections that fold. Tab, the up and down arrows, Home and End move between the headers. */
export function Accordion({ items, multiple, open, defaultOpen, onOpenChange, headingLevel = 3, className }: AccordionProps): ReactNode {
  const k = useKitClass('accordion');
  const id = useId();
  const m = useKitMachine({ items, multiple, open, onOpenChange }, (p) => new AccordionMachine(p, defaultOpen));
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={cx(k('root'), className)}>
      {items.map((item, index) => {
        const shown = m.isOpen(item.id);
        return (
          <div key={item.id} className={k('item')}>
            <Heading className={k('heading')}>
              <button
                type="button"
                id={`${id}-${index}-header`}
                className={k('trigger')}
                aria-expanded={shown}
                aria-controls={`${id}-${index}-panel`}
                disabled={item.disabled}
                onClick={() => m.toggle(item.id)}
                onKeyDown={(event) => {
                  const next = m.step(event.key, index);
                  if (next === null) return;
                  event.preventDefault();
                  document.getElementById(`${id}-${next}-header`)?.focus();
                }}
              >
                <span className={k('title')}>{item.title}</span>
                {item.end ? <span className={k('end')}>{item.end}</span> : null}
                <ChevronDown className={k('chevron')} aria-hidden="true" />
              </button>
            </Heading>
            <div id={`${id}-${index}-panel`} role={items.length > MAX_REGIONS ? undefined : 'region'} aria-labelledby={items.length > MAX_REGIONS ? undefined : `${id}-${index}-header`} className={k('panel')} hidden={!shown}>
              <div className={k('body')}>{item.content}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
