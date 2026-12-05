import { Badge, Button, Card, Input } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { LoadFailure } from '../../react/services/load-failure.tsx';
import { consolePage } from '../../react/services/page.mts';
import { useSearchParams } from '../../react/services/router.tsx';

export const meta = consolePage({
  path: '/llm/prompts',
  permission: 'llm.prompts.read',
  scope: 'platform',
  nav: { group: 'operations', label: 'console.nav.llmPrompts', icon: 'list', order: 32 },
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
        <label className="lw-console-textarea">
          Text
          <textarea rows={14} value={form.values.body} onChange={(e) => form.set('body', e.target.value)} aria-invalid={form.errors.body ? 'true' : undefined} />
          {form.errors.body ? <span className="lw-console-form-error">{form.errors.body}</span> : null}
        </label>
        <Input label="Reason" value={form.values.reason} error={form.errors.reason} onChange={(e) => form.set('reason', e.target.value)} />
      </Form>
    </Card>
  );
}

function Versions({ path, overrides, onSaved }: { path: string; overrides: boolean; onSaved: () => void }): ReactNode {
  const { client, can, t } = useConsole();
  const poll = usePoll((signal) => client.get<PromptVersions>('/llm/prompts/versions', { path }, signal), null, { key: path });
  const versions = poll.data?.versions ?? [];
  const current = versions.find((v) => v.current);
  return (
    <section aria-label={`Versions of ${path}`} className="lw-console-page">
      <h2>{path}</h2>
      {poll.error ? <LoadFailure error={poll.error} onRetry={poll.refresh} t={t} /> : null}
      <table className="lw-console-table" aria-label="Versions">
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Saved</th>
            <th scope="col">Hash of each call that reads it</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {versions.map((v) => (
            <tr key={v.version}>
              <td>{v.version === 0 ? '0 (file)' : v.version}</td>
              <td>{v.createdAt ?? ''}</td>
              <td>{hashList(v.hashes)}</td>
              <td>
                {v.current ? <Badge tone="primary">in force</Badge> : null} {v.faults.length > 0 ? <Badge tone="error">{v.faults.join('; ')}</Badge> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
  const { client, t } = useConsole();
  const [params, setParams] = useSearchParams();
  const poll = usePoll((signal) => client.get<PromptFolder>('/llm/prompts', undefined, signal), null);
  const open = params.get('path');
  const show = (path: string): void => {
    const next = new URLSearchParams(params);
    next.set('path', path);
    setParams(next);
  };
  const rows = poll.data?.rows ?? [];
  return (
    <>
      {poll.error ? <LoadFailure error={poll.error} onRetry={poll.refresh} t={t} /> : null}
      <table className="lw-console-table" aria-label="Prompt files">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">Kind</th>
            <th scope="col">Version</th>
            <th scope="col">Hash</th>
            <th scope="col">Read by</th>
            <th scope="col" />
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.path}>
              <td>{f.path}</td>
              <td>{f.kind}</td>
              <td>{f.version === 0 ? 'file' : f.version}</td>
              <td>{f.hash ?? ''}</td>
              <td>
                {f.usedBy.join(', ')} {f.faults.length > 0 ? <Badge tone="error">{f.faults.join('; ')}</Badge> : null}
              </td>
              <td>
                <Button variant="ghost" size="sm" onClick={() => show(f.path)}>
                  Versions
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {poll.data !== undefined && rows.length === 0 ? <p className="lw-console-empty">The prompt folder holds no file.</p> : null}
      {open !== null ? <Versions path={open} overrides={poll.data?.overrides ?? false} onSaved={poll.refresh} /> : null}
    </>
  );
}
