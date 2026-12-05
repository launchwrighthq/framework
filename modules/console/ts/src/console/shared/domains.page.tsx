import type { DomainCheckView, DomainView } from '../../services/wire.mts';
import { Badge, Button, Card, Input } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { Form, useZodForm } from '../../react/services/form.tsx';
import { consolePage } from '../../react/services/page.mts';

export const meta = consolePage({
  path: '/domains',
  permission: 'tenancy.domains',
  nav: { group: 'settings', label: 'console.nav.domains', icon: 'globe', order: 30 },
});

const TONE = { pending: 'warning', verified: 'success', failed: 'error' } as const;
const addSchema = z.object({ hostname: z.string().trim().min(3, 'Give a hostname such as app.example.com') });
type Add = z.infer<typeof addSchema>;

/** The custom domains of the tenant: the TXT record to create, the check and the removal. */
export default function Domains(): ReactNode {
  const { client } = useConsole();
  const confirm = useConfirm();
  const poll = usePoll((signal) => client.get<DomainView[]>('/domains', undefined, signal), null);
  const form = useZodForm<Add>(addSchema, { hostname: '' });
  const add = useWrite((v: Add) => client.post<DomainView>('/domains', v), {
    onDone: () => {
      form.reset({ hostname: '' });
      poll.refresh();
    },
    refusals: { 'tenancy.domain.exists': 'This domain is in the list.', 'tenancy.domain.reserved': 'This domain is reserved.' },
  });
  const verify = useWrite((id: string) => client.post<DomainCheckView>(`/domains/${id}/verify`), { done: false, onDone: poll.refresh });
  const remove = useWrite((id: string) => client.post<{ id: string }>(`/domains/${id}/remove`), { onDone: poll.refresh });
  return (
    <>
      {(poll.data ?? []).map((d) => (
        <Card key={d.id} title={d.hostname}>
          <p>
            <Badge tone={TONE[d.state]}>{d.state}</Badge> {d.checkedAt ? `checked ${d.checkedAt}` : 'not checked yet'}
          </p>
          <p>Create this DNS record at your DNS provider:</p>
          <pre className="lw-console-json">{`${d.record.type} ${d.record.name} "${d.record.value}"`}</pre>
          <div className="lw-console-actions">
            <Button
              variant="danger"
              size="sm"
              onClick={async () => {
                if (await confirm({ title: `Remove ${d.hostname}?`, danger: true })) await remove.run(d.id);
              }}
            >
              Remove
            </Button>
            <Button variant="secondary" size="sm" loading={verify.busy} onClick={() => void verify.run(d.id)}>
              Check now
            </Button>
          </div>
        </Card>
      ))}
      <Card title="Add a domain">
        <Form form={form} busy={add.busy} submitLabel="Add domain" onSubmit={(v) => add.run(v)}>
          <Input label="Hostname" value={form.values.hostname} error={form.errors.hostname} onChange={(e) => form.set('hostname', e.target.value)} />
        </Form>
      </Card>
    </>
  );
}
