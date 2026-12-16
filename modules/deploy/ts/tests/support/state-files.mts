// Terraform state bodies, an in-memory HCP Terraform API and a file search for the state mirror tests.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { HcpStateVersion, HcpWorkspace } from '../../src/services/hcp-api.mts';
import type { HcpMirrorApi } from '../../src/services/state-mirror-hcp.mts';

export interface StateInput {
  lineage?: string;
  serial?: number;
  /** The number of resources. */
  resources?: number;
  /** A value that only the body holds, to prove that it never leaks. */
  secret?: string;
}

/** The bytes of a Terraform state of format 4. */
export function makeState(input: StateInput = {}): Uint8Array {
  const resources = Array.from({ length: input.resources ?? 1 }, (_, i) => ({ mode: 'managed', type: 'null_resource', name: `r${i}`, instances: [] }));
  const doc = {
    version: 4,
    terraform_version: '1.10.0',
    serial: input.serial ?? 1,
    lineage: input.lineage ?? 'lineage-a',
    outputs: input.secret === undefined ? {} : { password: { value: input.secret, type: 'string', sensitive: true } },
    resources,
  };
  return new TextEncoder().encode(JSON.stringify(doc));
}

/** Every file under `dir` that holds `needle`, past the folders of `skip`. */
export function filesHolding(dir: string, needle: string, skip: readonly string[]): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (skip.includes(path)) continue;
    if (entry.isDirectory()) found.push(...filesHolding(path, needle, skip));
    else if (entry.isFile() && readFileSync(path).includes(needle)) found.push(path);
  }
  return found;
}

/** One call of the fake HCP API, by method name and workspace id. */
export type HcpCall = [string, string];

/**
 * HCP Terraform in memory: workspaces by name, and the state versions of each one. `failCreate`
 * makes each `createStateVersion` throw, as HCP does on a refused upload. Each new version of a
 * workspace gets a created-at time one minute after the one before.
 */
export class FakeHcpApi implements HcpMirrorApi {
  readonly calls: HcpCall[] = [];
  readonly workspaces = new Map<string, HcpWorkspace>();
  readonly versionsById = new Map<string, Array<HcpStateVersion & { bytes: Uint8Array; md5: string; lineage: string }>>();
  failCreate = false;

  addWorkspace(name: string): HcpWorkspace {
    const ws = { id: `ws-${this.workspaces.size + 1}`, name, executionMode: 'local' };
    this.workspaces.set(name, ws);
    this.versionsById.set(ws.id, []);
    return ws;
  }

  async workspace(_org: string, name: string): Promise<HcpWorkspace | null> {
    return this.workspaces.get(name) ?? null;
  }

  async currentStateVersion(workspaceId: string): Promise<HcpStateVersion | null> {
    return this.versionsById.get(workspaceId)?.at(-1) ?? null;
  }

  async stateVersions(_org: string, workspace: string): Promise<HcpStateVersion[]> {
    const ws = this.workspaces.get(workspace);
    return ws === undefined ? [] : [...(this.versionsById.get(ws.id) ?? [])];
  }

  async download(url: string): Promise<Uint8Array> {
    for (const versions of this.versionsById.values()) {
      const found = versions.find((v) => v.downloadUrl === url);
      if (found !== undefined) return found.bytes;
    }
    throw new LaunchwrightError('deploy.state.request', `no state version at ${url}`);
  }

  async lock(workspaceId: string): Promise<void> {
    this.calls.push(['lock', workspaceId]);
  }

  async unlock(workspaceId: string): Promise<void> {
    this.calls.push(['unlock', workspaceId]);
  }

  async createStateVersion(workspaceId: string, v: { serial: number; md5: string; lineage: string; state: Uint8Array }): Promise<void> {
    this.calls.push(['create', workspaceId]);
    if (this.failCreate) throw new LaunchwrightError('deploy.state.request', 'HCP refused the state version');
    const versions = this.versionsById.get(workspaceId) ?? [];
    const id = `sv-${workspaceId}-${versions.length + 1}`;
    const createdAt = new Date(Date.UTC(2026, 11, 15, 8, versions.length)).toISOString();
    versions.push({ id, serial: v.serial, downloadUrl: `https://archivist.invalid/${id}`, createdAt, bytes: v.state, md5: v.md5, lineage: v.lineage });
  }
}
