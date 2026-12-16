import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { ProviderFetch } from '@launchwrighthq/kernel/fetch';
import { HcpApi } from '../../services/hcp-api.mts';
import { hcpTokenKey, parseSettings, readSecretKeys, type StateDriverOptions } from '../../services/tfstate-settings.mts';
import { type BackendBlock, type StateLock, type StateRef, TFSTATE_SPEC_VERSION, type TfStateDriver } from './contract.mts';

export const hcpStateSettings = z.strictObject({
  organization: z.string().min(1),
  hostname: z.string().regex(/^[a-z0-9.-]+$/, 'must be a host name such as app.terraform.io').default('app.terraform.io'),
  /** Default `<project>-<environment>-<root>`. With two or more roots, a set name gets `-<root>`. */
  workspace: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
});

/**
 * HCP Terraform: a `cloud` block for one workspace per root. The plan and the apply run on the
 * deploy machine, so the workspace must run in `local` execution mode. Terraform reads the token
 * from the child env as `TF_TOKEN_<host>`, so the driver gives no secret backend setting.
 */
export class HcpStateDriver extends BaseDriver implements TfStateDriver {
  private readonly cfg: z.infer<typeof hcpStateSettings>;
  private readonly request: ProviderFetch<string> | undefined;
  private readonly rootCount: number;

  constructor(settings: Record<string, unknown>, opts: StateDriverOptions = {}) {
    super('hcp', TFSTATE_SPEC_VERSION, []);
    this.cfg = parseSettings(hcpStateSettings, 'hcp', settings);
    this.request = opts.request;
    this.rootCount = opts.rootCount ?? 1;
  }

  workspace(ref: StateRef): string {
    if (this.cfg.workspace === undefined) return `${this.cfg.project ?? ref.project}-${ref.environment}-${ref.root}`;
    return this.rootCount < 2 ? this.cfg.workspace : `${this.cfg.workspace}-${ref.root}`;
  }

  block(ref: StateRef): BackendBlock {
    return { kind: 'cloud', settings: { organization: this.cfg.organization, hostname: this.cfg.hostname, workspaces: { name: this.workspace(ref) } } };
  }

  secretSettings(): Record<string, string> {
    return {};
  }

  requires(): string[] {
    return [hcpTokenKey(this.cfg.hostname)];
  }

  lock(): StateLock {
    return 'service';
  }

  warnings(): string[] {
    return [];
  }

  /** The `cloud` block came with Terraform 1.1. */
  minTerraform(): string | undefined {
    return '1.1.0';
  }

  /** Reads the workspace. Throws `deploy.state.hcp-workspace` when it is missing and `deploy.state.hcp-mode` when it does not run locally. */
  async preflight(ref: StateRef, env: Readonly<Record<string, string>>): Promise<void> {
    const key = hcpTokenKey(this.cfg.hostname);
    const { token } = readSecretKeys('hcp', env, { token: key });
    const api = new HcpApi({ hostname: this.cfg.hostname, token: token as string, ...(this.request ? { fetch: this.request } : {}) });
    const name = this.workspace(ref);
    const context = { driver: 'hcp', organization: this.cfg.organization, workspace: name, root: ref.root };
    const ws = await api.workspace(this.cfg.organization, name);
    if (ws === null) {
      throw new LaunchwrightError(
        'deploy.state.hcp-workspace',
        `state ${ref.root}: HCP Terraform workspace ${name} of organization ${this.cfg.organization} does not exist. Create it with execution mode Local.`,
        { context },
      );
    }
    if (ws.executionMode !== 'local') {
      throw new LaunchwrightError(
        'deploy.state.hcp-mode',
        `state ${ref.root}: HCP Terraform workspace ${name} runs in ${ws.executionMode} execution mode. Set Settings, General, Execution Mode to Local, so the plan runs on the deploy machine.`,
        { context: { ...context, executionMode: ws.executionMode } },
      );
    }
  }
}
