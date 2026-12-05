// One hook per module, run in order: the shape of the account fold hooks and the user data hooks.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface ModuleHook {
  module: string;
  /** Lower runs first. */
  order: number;
}

export class ModuleHookRegistry<H extends ModuleHook> {
  private readonly hooks = new Map<string, H>();

  /** `duplicate` is the error code of a second hook of one module, `what` names the hook in its message. */
  constructor(
    private readonly duplicate: string,
    private readonly what: string,
  ) {}

  /** Adds the hook of a module. A second hook of one module throws the `duplicate` code. */
  register(hook: H): this {
    if (this.hooks.has(hook.module)) {
      throw new LaunchwrightError(this.duplicate, `Module "${hook.module}" has a ${this.what} already. A module registers one hook.`, { context: { module: hook.module } });
    }
    this.hooks.set(hook.module, hook);
    return this;
  }

  /** The hooks in run order: `order`, then the module name. */
  list(): H[] {
    return [...this.hooks.values()].sort((a, b) => a.order - b.order || a.module.localeCompare(b.module));
  }
}
