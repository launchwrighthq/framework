import { Button, Card, Input, Sheet, Textarea } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { DataGrid } from '../../react/services/data-grid.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { useSearchParams } from '../../react/services/router.tsx';

export const meta = consolePage({
  path: '/llm/prompts',
  permission: 'llm.prompts.read',
  scope: 'platform',
  nav: { group: 'platform', parent: 'llm', label: 'console.nav.llmPrompts', icon: 'file-text', order: 30 },
});

// Local copies of the wire types `PromptFolderView` and `PromptVersionsView` of `@launchwrighthq/llm/console`.
interface PromptFile {
  path: string;
  kind: string;
  name: string | null;
  hash: string | null;
  usedBy: string[];
  version: number;
  onDisk: boolean;
  faults: string[];
}

interface PromptFolder {
  overrides: boolean;
  rows: PromptFile[];
}

interface PromptVersion {
  version: number;
  createdAt: string | null;
  body: string;
  hashes: Record<string, string>;
  current: boolean;
  faults: string[];
}

interface PromptVersions {
  path: string;
  kind: string;
  versions: PromptVersion[];
}

const draftSchema = z.object({
  body: z.string().min(1, 'Give the text of the file'),
  reason: z.string().trim().min(1, 'Give the reason for the change'),
});
type Draft = z.infer<typeof draftSchema>;

const hashList = (hashes: Record<string, string>): string =>
  Object.entries(hashes)
    .map(([name, hash]) => `${name} ${hash}`)
    .join(', ');

function NewVersion({ path, body, enabled, onSaved }: { path: string; body: string; enabled: boolean; onSaved: () => void }): ReactNode {
  const { client } = useConsole();
  const form = useZodForm<Draft>(draftSchema, { body, reason: '' });
  const save = useWrite((d: Draft) => client.post('/llm/prompts/versions', { path, ...d }), {
    onDone: onSaved,
    refusals: {
      'llm.prompts.invalid': 'The text breaks the prompt format. The message names each fault.',
      'llm.prompts.inactive': 'The override layer is off. Set llm.prompts.overrides to true first.',
      'llm.prompts.global': 'The prompt folder is shared by every tenant. Ask for llm.prompts.write in a global role.',
    },
  });
  if (!enabled) return <p>The override layer is off (config llm.prompts.overrides), so the console cannot add a version.</p>;
  return (
    <Card title="New version">
      <Form form={form} busy={save.busy} submitLabel="Save version" onSubmit={(d) => save.run(d)}>
        <Textarea label="Text" rows={14} spellCheck={false} value={form.values.body} error={form.errors.body} onChange={(e) => form.set('body', e.target.value)} />
        <Input label="Reason" value={form.values.reason} error={form.errors.reason} onChange={(e) => form.set('reason', e.target.value)} />
      </Form>
    </Card>
  );
}

function Versions({ path, overrides, onSaved }: { path: string; overrides: boolean; onSaved: () => void }): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<PromptVersions>('/llm/prompts/versions', { path }, signal), null, { key: path });
  const versions = poll.data?.versions ?? [];
  const current = versions.find((v) => v.current);
  return (
    <section aria-label={`Versions of ${path}`} className="lw-console-stack">
      <DataGrid<PromptVersion>
        id="llm-prompt-versions"
        label="Versions"
        plain
        rows={poll.data?.versions}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(v) => String(v.version)}
        columns={[
          { key: 'version', label: 'Version', kind: 'number', render: (v) => (v.version === 0 ? '0 (file)' : v.version) },
          { key: 'createdAt', label: 'Saved', render: (v) => (v.createdAt ? <TimeCell at={v.createdAt} /> : 'From the file') },
          { key: 'hashes', label: 'Hash of each call that reads it', grow: true, render: (v) => hashList(v.hashes) },
          {
            key: 'current',
            label: 'State',
            render: (v) => (
              <>
                {v.current ? <StatePill tone="success">in force</StatePill> : null} {v.faults.length > 0 ? <StatePill tone="error">{v.faults.join('; ')}</StatePill> : null}
              </>
            ),
          },
        ]}
      />
      {current !== undefined && can('llm.prompts.write') ? (
        <NewVersion
          key={`${path}:${current.version}`}
          path={path}
          body={current.body}
          enabled={overrides}
          onSaved={() => {
            poll.refresh();
            onSaved();
          }}
        />
      ) : null}
    </section>
  );
}

/** The prompt folder: each file with its version and the prompt hash of each call. A row opens its versions. */
export default function LlmPrompts(): ReactNode {
  const { client } = useConsole();
  const [params, setParams] = useSearchParams();
  const poll = usePoll((signal) => client.get<PromptFolder>('/llm/prompts', undefined, signal), null);
  const open = params.get('path');
  const show = (path: string): void => {
    const next = new URLSearchParams(params);
    next.set('path', path);
    setParams(next);
  };
  const close = (): void => {
    const next = new URLSearchParams(params);
    next.delete('path');
    setParams(next);
  };
  return (
    <>
      <DataGrid<PromptFile>
        id="llm-prompt-files"
        label="Prompt files"
        plain
        rows={poll.data?.rows}
        error={poll.error}
        onRetry={poll.refresh}
        rowKey={(f) => f.path}
        emptyText="The prompt folder holds no file."
        columns={[
          { key: 'path', label: 'File', grow: true, render: (f) => <code>{f.path}</code> },
          { key: 'kind', label: 'Kind' },
          { key: 'version', label: 'Version', kind: 'number', render: (f) => (f.version === 0 ? 'file' : f.version) },
          { key: 'hash', label: 'Hash', kind: 'id', render: (f) => f.hash ?? '' },
          {
            key: 'usedBy',
            label: 'Read by',
            render: (f) => (
              <>
                {f.usedBy.join(', ')} {f.faults.length > 0 ? <StatePill tone="error">{f.faults.join('; ')}</StatePill> : null}
              </>
            ),
          },
          {
            key: 'open',
            label: 'Versions',
            width: 120,
            render: (f) => (
              <Button variant="ghost" size="sm" onClick={() => show(f.path)}>
                Versions
              </Button>
            ),
          },
        ]}
      />
      <Sheet open={open !== null} onClose={close} title={open ?? ''} description="The versions of the file, the hash of each call that reads it, and a new version." closeLabel="Close" className="lw-console-form-sheet">
        {open !== null ? <Versions path={open} overrides={poll.data?.overrides ?? false} onSaved={poll.refresh} /> : null}
      </Sheet>
    </>
  );
}
