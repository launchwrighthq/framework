// The profiles of the llm service, the driver factories by driver name, and the built driver of each profile.
import { DeferredAnthropicChatDriver } from './anthropic-deferred.mts';
import type { ChatDriver } from '../drivers/chat/contract.mts';
import { FakeChatDriver } from '../drivers/chat/fake.mts';
import { GeminiChatDriver } from '../drivers/chat/gemini.mts';
import { OpenAiChatDriver } from '../drivers/chat/openai.mts';
import { OpenAiCompatibleChatDriver } from '../drivers/chat/openai-compatible.mts';
import type { Drivers } from './attempt-types.mts';
import { LlmError } from './errors.mts';
import type { DriverFactories, Profile } from './profiles.mts';
import type { RouteLink } from './routing.mts';

/** Reads an API key by its reference. */
export type KeyReader = (ref: string) => Promise<string | undefined>;

/** A link that can run: its profile, model and driver. */
export interface PreparedLink<D> {
  profile: Profile;
  model: string;
  driver: D;
}

/** A link that cannot run, with the reason. */
export interface FailedLink {
  profile: Profile | undefined;
  model: string;
  err: LlmError;
}

export class ProfileDrivers {
  /** The built-in drivers. `extend()` adds or replaces one. */
  private readonly drivers: Readonly<Record<string, DriverFactories>> = {
    anthropic: { chat: (p) => new DeferredAnthropicChatDriver(p) },
    openai: { chat: (p) => new OpenAiChatDriver(p) },
    'openai-compatible': { chat: (p) => new OpenAiCompatibleChatDriver(p) },
    gemini: { chat: (p) => new GeminiChatDriver(p) },
    fake: { chat: () => new FakeChatDriver() },
  };
  private readonly factories = new Map<string, DriverFactories>(Object.entries(this.drivers));
  private readonly built = new Map<string, Drivers>();

  constructor(
    readonly profiles: Map<string, Profile>,
    private readonly keys: KeyReader | undefined,
  ) {}

  /** Adds or replaces a driver. Profiles that name it build it at their next call. */
  extend(driver: string, factories: DriverFactories): void {
    this.factories.set(driver, factories);
    for (const [name, p] of this.profiles) if (p.driver === driver) this.built.delete(name);
  }

  /** True when a factory of `driver` exists. */
  knows(driver: string): boolean {
    return this.factories.has(driver);
  }

  /** The names of every known driver. */
  known(): string[] {
    return [...this.factories.keys()];
  }

  /** The drivers of a profile, built once. Throws `config` for a driver that is not known. */
  driversOf(p: Profile): Drivers {
    const hit = this.built.get(p.name);
    if (hit) return hit;
    const f = this.factories.get(p.driver);
    if (!f) throw new LlmError({ kind: 'config', profile: p.name, driver: p.driver }, `Profile "${p.name}" names driver "${p.driver}", which is not known.`);
    const d: Drivers = f.chat ? { chat: f.chat(p) } : {};
    this.built.set(p.name, d);
    return d;
  }

  /** The chat driver of a profile. */
  chatDriver(profile: string): ChatDriver | undefined {
    const p = this.profiles.get(profile);
    return p ? this.driversOf(p).chat : undefined;
  }

  /** The API key of a profile, read now from the key store. Undefined for a profile without keyRef. */
  async apiKeyOf(p: Profile): Promise<string | undefined> {
    if (!p.keyRef) return undefined;
    if (this.keys === undefined) {
      throw new LlmError(
        { kind: 'config', profile: p.name, driver: p.driver },
        `Profile "${p.name}" names key reference "${p.keyRef}", but the service has no key reader. Pass \`keys\` to LlmManager, for example the secrets store or envKeys(env).`,
        { code: 'llm.keys.missing' },
      );
    }
    const key = await this.keys(p.keyRef);
    if (!key) throw new LlmError({ kind: 'config', profile: p.name, driver: p.driver }, `The key store has no value for key reference "${p.keyRef}" of profile "${p.name}".`);
    return key;
  }

  /** The profile, model and driver of one link, or the reason the link cannot run. */
  prepare<D>(link: RouteLink, pick: (d: Drivers) => D | undefined): PreparedLink<D> | FailedLink {
    const profile = this.profiles.get(link.profile);
    if (!profile) return { profile, model: link.model ?? '', err: new LlmError({ kind: 'config', profile: link.profile }, `Profile "${link.profile}" is not configured.`) };
    const model = link.model || profile.defaultModel;
    const driver = pick(this.driversOf(profile));
    if (!driver) return { profile, model: model ?? '', err: new LlmError({ kind: 'unsupported', profile: profile.name, driver: profile.driver }, `Driver "${profile.driver}" has no chat support.`) };
    if (!model) return { profile, model: '', err: new LlmError({ kind: 'config', profile: profile.name, driver: profile.driver }, `Profile "${profile.name}" has no chat model.`) };
    return { profile, model, driver };
  }
}
