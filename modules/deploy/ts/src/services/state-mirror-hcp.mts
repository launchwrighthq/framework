// A state mirror on HCP Terraform: each copy is a state version of one workspace per root.
import { createHash } from 'node:crypto';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { StateMirror, StateRef, StateVersion } from '../drivers/tfstate/contract.mts';
import type { HcpApi, HcpStateVersion, HcpWorkspace } from './hcp-api.mts';
import { copyStatus, parseState } from './state-file.mts';

/** The calls of `HcpApi` that the mirror makes. */
export type HcpMirrorApi = Pick<HcpApi, 'workspace' | 'currentStateVersion' | 'stateVersions' | 'download' | 'lock' | 'unlock' | 'createStateVersion'>;

/** The default workspace of a root. `<project>`, `<environment>` and `<root>` take the values of the root. */
export const DEFAULT_HCP_MIRROR_WORKSPACE = '<project>-<environment>-<root>-mirror';

export interface HcpMirrorOptions {
  name: string;
  required?: boolean;
  api: HcpMirrorApi;
  organization: string;
  /** The workspace name, with `<project>`, `<environment>` and `<root>` filled in per root. */
  workspace?: string;
}

/**
 * State versions in an HCP Terraform workspace. HCP reads each version, so a copy is not sealed,
 * and HCP keeps every version, so no `keep` applies.
 */
export class HcpStateMirror implements StateMirror {
  readonly name: string;
  readonly required: boolean;

  constructor(private readonly opts: HcpMirrorOptions) {
    this.name = opts.name;
    this.required = opts.required ?? false;
  }

  /** The workspace name of a root. */
  workspaceName(ref: StateRef): string {
    return (this.opts.workspace ?? DEFAULT_HCP_MIRROR_WORKSPACE)
      .replaceAll('<project>', ref.project)
      .replaceAll('<environment>', ref.environment)
      .replaceAll('<root>', ref.root);
  }

  /** Every version downloads once to read its lineage and sha256. */
  async versions(ref: StateRef): Promise<StateVersion[]> {
    const out: StateVersion[] = [];
    for (const version of await this.opts.api.stateVersions(this.opts.organization, this.workspaceName(ref))) {
      const facts = parseState(await this.opts.api.download(version.downloadUrl));
      out.push({ lineage: facts.lineage, serial: facts.serial, sha256: facts.sha256, ...(version.createdAt !== undefined ? { time: version.createdAt } : {}) });
    }
    return out;
  }

  async write(ref: StateRef, state: Uint8Array, meta: { run: string }): Promise<'written' | 'present'> {
    const facts = parseState(state);
    const workspace = await this.workspace(ref);
    const current = await this.opts.api.currentStateVersion(workspace.id);
    const held = current === null ? undefined : parseState(await this.opts.api.download(current.downloadUrl));
    const same = held !== undefined && held.serial === facts.serial ? held : undefined;
    if (copyStatus(this.name, ref.root, facts, held, same) === 'present') return 'present';
    await this.opts.api.lock(workspace.id, `lw deploy run ${meta.run}: state mirror ${this.name}`);
    let failure: unknown;
    try {
      const md5 = createHash('md5').update(state).digest('hex');
      await this.opts.api.createStateVersion(workspace.id, { serial: facts.serial, md5, lineage: facts.lineage, state });
    } catch (cause) {
      failure = cause;
    }
    await this.unlock(workspace, failure);
    if (failure !== undefined) throw failure;
    return 'written';
  }

  async read(ref: StateRef, serial?: number): Promise<Uint8Array> {
    const workspace = await this.workspace(ref);
    const version = serial === undefined ? await this.opts.api.currentStateVersion(workspace.id) : await this.version(ref, serial);
    if (version === null) {
      const what = serial === undefined ? 'no state version' : `no state version of serial ${serial}`;
      throw new LaunchwrightError('deploy.state.missing', `Mirror ${this.name} holds ${what} of root ${ref.root} in workspace ${workspace.name}`, {
        context: { mirror: this.name, root: ref.root, workspace: workspace.name, ...(serial !== undefined ? { serial } : {}) },
      });
    }
    return this.opts.api.download(version.downloadUrl);
  }

  private async version(ref: StateRef, serial: number): Promise<HcpStateVersion | null> {
    const versions = await this.opts.api.stateVersions(this.opts.organization, this.workspaceName(ref));
    return versions.findLast((v) => v.serial === serial) ?? null;
  }

  private async workspace(ref: StateRef): Promise<HcpWorkspace> {
    const name = this.workspaceName(ref);
    const workspace = await this.opts.api.workspace(this.opts.organization, name);
    if (workspace === null) {
      throw new LaunchwrightError(
        'deploy.state.hcp-workspace',
        `Mirror ${this.name}: HCP Terraform has no workspace ${name} in organization ${this.opts.organization}. Create it, then run the deploy again.`,
        { context: { mirror: this.name, organization: this.opts.organization, workspace: name } },
      );
    }
    return workspace;
  }

  /** Unlocks after the write, also after a failed one. A failed unlock names the write failure too. */
  private async unlock(workspace: HcpWorkspace, failure: unknown): Promise<void> {
    try {
      await this.opts.api.unlock(workspace.id);
    } catch (cause) {
      const write = failure instanceof LaunchwrightError ? failure.code : failure === undefined ? 'written' : 'failed';
      throw new LaunchwrightError(
        'deploy.state.hcp-unlock',
        `Mirror ${this.name}: the unlock of workspace ${workspace.name} failed. Unlock it in HCP Terraform before the next run.`,
        { cause: failure === undefined ? cause : new AggregateError([failure, cause]), context: { mirror: this.name, workspace: workspace.name, write } },
      );
    }
  }
}
