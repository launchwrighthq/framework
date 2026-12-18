import { consolePage, EndpointGrid, FormField, type GridPage, PageHeader, refreshAll, useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, Dialog, useKitClass } from '@launchwrighthq/ui/react';
import { type ReactNode, type SubmitEvent, useState } from 'react';

export const meta = consolePage({
  path: '/notes',
  permission: 'notes.read',
  nav: { group: 'engage', parent: 'content', label: 'Notes', icon: 'layers', order: 10 },
});

/** One note of `GET /v1/console/notes` (`apps/api/src/http/notes-console.mts`). */
interface Note {
  id: string;
  title: string;
}

/** The most characters of a title, as `POST /notes` takes it. */
const TITLE_MAX = 200;

/** The answer `{ items }` as a grid page. The endpoint gives at most config `notes.page_size` notes. */
function notesPage(answer: unknown): GridPage<Note> {
  const items = (answer as { items: Note[] }).items;
  return { rows: items, total: items.length };
}

/** The title field in a dialog. Create stays off until the title is given. */
function NewNoteDialog({ onClose }: { onClose: () => void }): ReactNode {
  const { client, t } = useConsole();
  const k = useKitClass('input');
  const [title, setTitle] = useState('');
  const ready = title.trim() !== '' && title.length <= TITLE_MAX;
  const write = useWrite(() => client.post<Note>('/notes', { title: title.trim() }), {
    onDone: () => {
      refreshAll();
      onClose();
    },
  });
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (ready) void write.run();
  };
  return (
    <Dialog open onClose={onClose} title="New note" className="lw-console-form-dialog">
      <form className="lw-console-form lw-console-overlay-form" onSubmit={submit} noValidate>
        <FormField label="Title" count={{ length: title.length, max: TITLE_MAX }}>
          {(control) => <input {...control} className={k('field')} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />}
        </FormField>
        <div className="lw-console-actions lw-console-overlay-actions">
          <Button variant="secondary" onClick={onClose}>
            {t('console.form.cancel')}
          </Button>
          <Button type="submit" loading={write.busy} disabled={!ready}>
            Create note
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A product console page: in the sidebar only for an operator who holds `notes.read`. */
export default function Notes(): ReactNode {
  const { can } = useConsole();
  const [open, setOpen] = useState(false);
  const writer = can('notes.write');
  return (
    <>
      <PageHeader primary={{ label: 'New note', onClick: () => setOpen(true), disabled: !writer }} />
      <EndpointGrid<Note>
        id="notes"
        label="Notes"
        module="notes"
        path="/notes"
        read={notesPage}
        rowKey={(n) => n.id}
        emptyText="The tenant has no note yet."
        columns={[
          { key: 'title', label: 'Title', grow: true },
          { key: 'id', label: 'Id', kind: 'id' },
        ]}
      />
      {open && writer ? <NewNoteDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
