// The dialog of an entity widget: which client, site or campaign the widget shows, before it goes
// on the board.
import { Button, Dialog, DialogBody, DialogFooter } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { itemKey } from './board-layout.mts';
import { useT } from './chart-frame.tsx';
import type { WidgetDef } from './widgets.tsx';
import './css/board.css';

export interface EntityDialogProps {
  widget: WidgetDef;
  /** The keys on the board. An entity that has the widget already cannot be added again. */
  placed: ReadonlySet<string>;
  onAdd: (entity: string) => void;
  onClose: () => void;
}

/** Asks for the entity of `widget`. It draws nothing for a widget with no `entity`. */
export function EntityDialog({ widget, placed, onAdd, onClose }: EntityDialogProps): ReactNode {
  const t = useT();
  const [picked, setPicked] = useState<string | null>(null);
  if (widget.entity === undefined) return null;
  const { Picker, description } = widget.entity;
  const already = picked !== null && placed.has(itemKey({ id: widget.id, entity: picked }));
  return (
    <Dialog open size="lg" title={widget.title} description={description ?? t('console.board.pick')} onClose={onClose}>
      <DialogBody>
        <Picker value={picked} onChange={setPicked} />
        {already ? (
          <p className="lw-console-board-already" role="alert">
            {t('console.board.already')}
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {t('console.form.cancel')}
        </Button>
        <Button disabled={picked === null || picked === '' || already} onClick={() => picked !== null && onAdd(picked)}>
          {t('console.board.addShort')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
