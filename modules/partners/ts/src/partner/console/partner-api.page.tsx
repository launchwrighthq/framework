/** @jsxImportSource react */
// The API and apps tab of the Integrations page: the API switch, the base address and the header,
// the keys (a new or rotated key shows once), the MCP address with the setup steps of the common
// clients, and the apps that people of the partner connected through OAuth. The tab shows with the
// switch off, so a person can still revoke a key or an app.
import { consolePage, DataGrid, PrimaryAction, type RowAction, shortId, TimeCell, useConfirm, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, Card, CopyButton, Dialog, Input, Toggle, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { McpSteps } from './mcp-steps.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { SecretDialog } from './secret-dialog.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/integrations/api',
  permission: 'integrations.read',
  kinds: ['partner'],
  title: 'Integrations',
  nav: partnerNav('integrations', { label: 'API and apps', index: 2 }),
});

/** The answer of `GET /api-access`. */
interface Access {
  enabled: boolean;
  baseUrl: string;
  header: string;
  mcpUrl: string | null;
  limits: Record<string, number>;
  keys: { live: number; max: number };
}

/** A row of `GET /api-keys`: never the key itself. */
interface KeyRow {
  id: string;
  name: string;
  access: 'read' | 'write';
  prefix: string;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  rotatable: boolean;
}

/** A row of `GET /apps`. */
interface AppRow {
  id: string;
  clientId: string;
  clientName: string;
  access: 'read' | 'write';
  personId: string;
  personName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

const KEY_REFUSALS: Record<string, string> = {
  'partners.api.key.cap': 'The partner has the most keys it may have. Revoke one first.',
  'partners.api.key.name': 'A key name has 1 to 40 characters.',
  'partners.api.key.not_yours': 'Only the person who made this key rotates it.',
  'partners.twin.read_only': 'A key acts as a person of the partner: an operator cannot make or rotate one.',
};

const accessLabel = (a: string): string => (a === 'write' ? 'Read and write' : 'Read');
const AccessBadge = ({ access }: { access: string }): ReactNode => <Badge tone={access === 'write' ? 'primary' : 'neutral'}>{accessLabel(access)}</Badge>;
const lastUsed = (at: string | null): ReactNode => (at === null ? 'Never' : <TimeCell at={at} />);

function Address({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="lw-partners-address-row">
      <span>{label}</span>
      <span className="lw-partners-address">
        <code className="lw-partners-mono">{value}</code>
        <CopyButton text={value} label={`Copy ${label.toLowerCase()}`} />
      </span>
    </div>
  );
}

function NewKeyDialog({ onClose, onMade }: { onClose: () => void; onMade: (made: { key: string; row: KeyRow }) => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [name, setName] = useState('');
  const [access, setAccess] = useState('read');
  const make = useWrite(() => client.post<{ key: string; row: KeyRow }>(scope.path('/api-keys'), { name: name.trim(), access }), { done: false, refusals: KEY_REFUSALS, onDone: onMade });
  return (
    <Dialog open onClose={onClose} title="New API key" description="The key acts as you, with your permissions.">
      <Input label="Name" maxLength={40} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      <ToggleGroup label="Access" value={access} onChange={setAccess} items={[{ value: 'read', label: 'Read' }, { value: 'write', label: 'Read and write' }]} />
      <div className="lw-console-actions">
        <Button onClick={() => void make.run()} disabled={make.busy || name.trim() === ''}>
          Create key
        </Button>
      </div>
    </Dialog>
  );
}

/** The switch: a person with `integrations.write` or an operator flips it; anybody else sees its state. */
function ApiSwitch({ access, onChanged }: { access: Access; onChanged: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const confirm = useConfirm();
  const flip = useWrite((on: boolean) => client.put(scope.path('/api-access'), { enabled: on }), { done: false, onDone: onChanged });
  if (!scope.canWrite('integrations.write')) return <Badge tone={access.enabled ? 'success' : 'neutral'}>{access.enabled ? 'On' : 'Off'}</Badge>;
  const change = async (on: boolean): Promise<void> => {
    if (!on && !(await confirm({ title: 'Turn the API off?', body: 'Every key and every connected app stops at once. Nothing is deleted.', confirmLabel: 'Turn off', danger: true }))) return;
    await flip.run(on);
  };
  return <Toggle label="API" checked={access.enabled} disabled={flip.busy} onChange={(on) => void change(on)} />;
}

const LIMIT_CLASSES = [
  ['light', 'Light reads'],
  ['heavy', 'Heavy reads'],
  ['write', 'Writes'],
] as const;

/** The hourly limits per cost class. The operator sets them; an empty field goes back to the default. */
function LimitsCard({ access, onChanged }: { access: Access; onChanged: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(LIMIT_CLASSES.map(([c]) => [c, String(access.limits[c] ?? '')])));
  const body = Object.fromEntries(LIMIT_CLASSES.map(([c]) => [`${c}PerHour`, (values[c] ?? '').trim() === '' ? null : Number(values[c])]));
  const save = useWrite(() => client.put(scope.path('/api-access'), body), { done: 'The limits are saved.', onDone: onChanged });
  const valid = Object.values(body).every((v) => v === null || (Number.isInteger(v) && v > 0));
  return (
    <Card title="Limits per hour" description="Each cost class counts in its own hourly bucket. An empty field goes back to the default.">
      {LIMIT_CLASSES.map(([c, label]) => (
        <Input key={c} label={label} inputMode="numeric" value={values[c] ?? ''} onChange={(e) => setValues({ ...values, [c]: e.currentTarget.value })} />
      ))}
      <Button variant="secondary" disabled={save.busy || !valid || !scope.canWrite('integrations.write')} onClick={() => void save.run()}>
        Save limits
      </Button>
    </Card>
  );
}

function KeysCard({ access, onChanged }: { access: Access; onChanged: () => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const keys = usePoll((signal) => client.get<{ rows: KeyRow[]; max: number }>(scope.path('/api-keys'), undefined, signal), null, { key: scope.path('') });
  const [making, setMaking] = useState(false);
  const [shown, setShown] = useState<{ key: string; row: KeyRow } | null>(null);
  const done = (): void => {
    keys.refresh();
    onChanged();
  };
  const rotate = useWrite((k: KeyRow) => client.post<{ key: string; row: KeyRow }>(scope.path(`/api-keys/${k.id}/rotate`)), { done: false, refusals: KEY_REFUSALS, onDone: (made) => { setShown(made); done(); } });
  const revoke = useWrite((k: KeyRow) => client.request('DELETE', scope.path(`/api-keys/${k.id}`)), { done: 'The key is revoked.', refusals: KEY_REFUSALS, onDone: done });
  const write = scope.canWrite('integrations.write');
  const rows = keys.data?.rows;
  const actions = (k: KeyRow): RowAction[] => [
    ...(k.rotatable && write ? [{ id: 'rotate', label: 'Rotate', confirm: { title: `Rotate ${k.name}?`, body: 'The old key stops at once.', danger: true }, run: async () => void (await rotate.run(k)) }] : []),
    ...(write ? [{ id: 'revoke', label: 'Revoke', danger: true, confirm: { title: `Revoke ${k.name}?`, body: 'The key stops at once. The other keys keep working.', danger: true }, run: async () => void (await revoke.run(k)) }] : []),
  ];
  const canMake = write && !scope.operator && access.enabled && (rows?.length ?? access.keys.live) < access.keys.max;
  return (
    <Card title="Keys" status={<Badge>{`${rows?.length ?? access.keys.live} of ${access.keys.max}`}</Badge>} actions={canMake ? <PrimaryAction label="Create key" onClick={() => setMaking(true)} /> : null}>
      <DataGrid<KeyRow>
        id="partner-api-keys"
        label="Keys"
        plain
        rows={rows}
        error={keys.error}
        onRetry={keys.refresh}
        rowKey={(k) => k.id}
        emptyText="No keys yet."
        rowActions={actions}
        columns={[
          { key: 'name', label: 'Name', grow: true },
          { key: 'access', label: 'Access', render: (k) => <AccessBadge access={k.access} /> },
          { key: 'createdByName', label: 'Created by', render: (k) => k.createdByName ?? shortId(k.createdBy) },
          { key: 'createdAt', label: 'Created', render: (k) => <TimeCell at={k.createdAt} /> },
          { key: 'lastUsedAt', label: 'Last used', render: (k) => lastUsed(k.lastUsedAt) },
        ]}
      />
      {making ? (
        <NewKeyDialog
          onClose={() => setMaking(false)}
          onMade={(made) => {
            setMaking(false);
            setShown(made);
            done();
          }}
        />
      ) : null}
      {shown !== null ? (
        <SecretDialog
          title="Your API key"
          value={shown.key}
          facts={[
            ['Name', shown.row.name],
            ['Access', accessLabel(shown.row.access)],
            ['Acts as', `${shown.row.createdByName ?? 'You'}, with these permissions`],
          ]}
          onClose={() => setShown(null)}
        />
      ) : null}
    </Card>
  );
}

function AppsCard(): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const apps = usePoll((signal) => client.get<{ rows: AppRow[] }>(scope.path('/apps'), undefined, signal), null, { key: scope.path('') });
  const revoke = useWrite((a: AppRow) => client.request('DELETE', scope.path(`/apps/${a.id}`)), { done: 'The app is disconnected.', onDone: apps.refresh });
  const actions = (a: AppRow): RowAction[] => [{ id: 'revoke', label: 'Revoke', danger: true, confirm: { title: `Revoke ${a.clientName}?`, body: 'Its tokens stop at once.', danger: true }, run: async () => void (await revoke.run(a)) }];
  return (
    <Card title="Connected apps">
      <DataGrid<AppRow>
        id="partner-api-apps"
        label="Connected apps"
        plain
        rows={apps.data?.rows}
        error={apps.error}
        onRetry={apps.refresh}
        rowKey={(a) => a.id}
        emptyText="No app is connected."
        rowActions={actions}
        columns={[
          { key: 'clientName', label: 'App', grow: true },
          { key: 'access', label: 'Access', render: (a) => <AccessBadge access={a.access} /> },
          { key: 'personName', label: 'Connected by', render: (a) => a.personName ?? shortId(a.personId) },
          { key: 'createdAt', label: 'Connected', render: (a) => <TimeCell at={a.createdAt} /> },
          { key: 'lastUsedAt', label: 'Last used', render: (a) => lastUsed(a.lastUsedAt) },
        ]}
      />
    </Card>
  );
}

/** The API and apps panel, for the partner console and the Integrations tab of the operator. */
export function ApiPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const read = usePoll((signal) => client.get<Access>(scope.path('/api-access'), undefined, signal), null, { key: scope.path('') });
  const access = read.data;
  return (
    <>
      <PanelHead level={level} title="API and apps" />
      {access !== undefined ? (
        <>
          <Card title="API access" actions={<ApiSwitch access={access} onChanged={read.refresh} />}>
            {access.enabled ? null : <Alert tone="info">The API is off. Keys and the MCP server answer no call. You can still revoke a key or an app.</Alert>}
            <Address label="Base address" value={access.baseUrl} />
            <Address label="Header" value={access.header} />
          </Card>
          <KeysCard access={access} onChanged={read.refresh} />
          {scope.operator ? <LimitsCard access={access} onChanged={read.refresh} /> : null}
          <Card title="MCP server" description="An AI assistant reads the data of this partner after a person approves it once.">
            {access.mcpUrl === null ? <p className="lw-partners-muted">The partner console has no address here. Set config partners.host.</p> : <McpSteps url={access.mcpUrl} />}
          </Card>
        </>
      ) : read.error !== null ? (
        <p className="lw-console-form-error">{read.error.message}</p>
      ) : null}
      <AppsCard />
    </>
  );
}

export default function PartnerApi(): ReactNode {
  return <ApiPanel />;
}
