// The text of a DataGrid cell on one line. A cut value ends with an ellipsis, and a hover of
// `CUT_TOOLTIP_MS` shows the full value in the kit tooltip. A value that fits shows no tooltip.
import { cx, Tooltip } from '@launchwrighthq/ui/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';

/** The hover time before the tooltip of a cut cell shows, in milliseconds. */
export const CUT_TOOLTIP_MS = 500;

export interface CutTextProps {
  /** The full value, for the tooltip. */
  text: string;
  /** What the line shows. Default: `text`. */
  children?: ReactNode;
  className?: string;
}

/** One line that cuts with an ellipsis and shows the full value after a hover when it is cut. */
export function CutText({ text, children, className }: CutTextProps): ReactNode {
  const line = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shown, setShown] = useState(false);
  const cut = (): boolean => {
    const el = line.current;
    return el !== null && el.scrollWidth > el.clientWidth;
  };
  const stop = (): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  return (
    <Tooltip content={shown ? text : ''} when={cut} className={cx('lw-console-cut', className)}>
      {(trigger) => (
        <span
          ref={line}
          className="lw-console-cut-text"
          {...(shown ? { 'aria-describedby': trigger['aria-describedby'] } : {})}
          onMouseEnter={() => {
            stop();
            timer.current = setTimeout(() => {
              timer.current = null;
              if (!cut()) return;
              setShown(true);
              trigger.onMouseEnter();
            }, CUT_TOOLTIP_MS);
          }}
          onMouseLeave={() => {
            stop();
            setShown(false);
            trigger.onMouseLeave();
          }}
        >
          {children ?? text}
        </span>
      )}
    </Tooltip>
  );
}

/** A cell of two or more lines, for example a name over an email. Each line cuts on its own. */
export function CellLines({ lines }: { lines: ReadonlyArray<string | null | undefined> }): ReactNode {
  const shown = lines.filter((l): l is string => l !== null && l !== undefined && l !== '');
  return (
    <span className="lw-console-lines">
      {shown.map((text, i) => (
        <CutText key={`${i}:${text}`} text={text} />
      ))}
    </span>
  );
}
