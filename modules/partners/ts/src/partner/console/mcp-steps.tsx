/** @jsxImportSource react */
// The setup steps of the partner MCP server for the common clients. A client with OAuth asks the
// person to approve it on the consent page; a client without OAuth sends an API key as a header.
import { CodePanel, CopyButton, ToggleGroup } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';

interface ClientSteps {
  id: string;
  label: string;
  steps: (url: string) => Array<{ text: string; code?: string }>;
}

/** The name of the server in a client config. */
const SERVER = 'partners';

export const MCP_CLIENTS: readonly ClientSteps[] = [
  {
    id: 'claude',
    label: 'Claude',
    steps: (url) => [
      { text: 'In Claude, open Settings, then Connectors, and add a custom connector with this address:', code: url },
      { text: 'Choose Connect, then approve on the page that opens.' },
    ],
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    steps: (url) => [
      { text: 'Run this in a terminal:', code: `claude mcp add --transport http ${SERVER} ${url}` },
      { text: 'In Claude Code, run /mcp and choose Authenticate.' },
      { text: 'Approve on the page that opens in your browser.' },
    ],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    steps: (url) => [
      { text: 'Add the server to .cursor/mcp.json:', code: JSON.stringify({ mcpServers: { [SERVER]: { url } } }, null, 2) },
      { text: 'Open the MCP settings of Cursor, choose the server, and approve on the page that opens.' },
    ],
  },
  {
    id: 'other',
    label: 'Other',
    steps: (url) => [
      { text: 'Add the address as a streamable HTTP server. A client with OAuth opens the approval page by itself.', code: url },
      { text: 'A client without OAuth sends an API key of the API access card in each request:', code: 'Authorization: Bearer <key>' },
    ],
  },
];

export function McpSteps({ url }: { url: string }): ReactNode {
  const [client, setClient] = useState('claude-code');
  const chosen = MCP_CLIENTS.find((c) => c.id === client) ?? MCP_CLIENTS[0];
  return (
    <>
      <div className="lw-partners-address-row">
        <span>Address</span>
        <span className="lw-partners-address">
          <code className="lw-partners-mono">{url}</code>
          <CopyButton text={url} label="Copy address" />
        </span>
      </div>
      <ToggleGroup label="Connect from" value={client} onChange={setClient} items={MCP_CLIENTS.map((c) => ({ value: c.id, label: c.label }))} />
      <ol className="lw-partners-steps" aria-label={`Steps for ${chosen?.label ?? ''}`}>
        {(chosen?.steps(url) ?? []).map((s, i) => (
          <li key={i}>
            <span>{s.text}</span>
            {s.code !== undefined ? <CodePanel label="text" code={s.code} /> : null}
          </li>
        ))}
      </ol>
    </>
  );
}
