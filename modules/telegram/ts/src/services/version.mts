// The `telegram-version` feature: `/version` tells the admin role which build
// the bot runs. The answer is plain text in English, like the answers of `telegram-roles`.
import type { Stamp } from '@launchwrighthq/kernel';
import { defineFeature, type FeatureDef } from '../engine/services/feature.mts';

export interface VersionFeatureOptions {
  /** Config section `stamp` of the app. */
  stamp: Stamp;
  /** The environment name of the app, for example `production`. Undefined when the app has none. */
  environment: string | undefined;
  /** The role that may run `/version`: `telegram.access.adminRole`. */
  adminRole: string;
}

/** The answer of `/version`: `<version> (<release>)`, the build time and the environment. */
export function versionText(stamp: Stamp, environment: string | undefined): string {
  return [`${stamp.version} (${stamp.release})`, `Built: ${stamp.builtAt}`, `Environment: ${environment ?? 'not set'}`].join('\n');
}

export function versionFeature(opts: VersionFeatureOptions): FeatureDef {
  const text = versionText(opts.stamp, opts.environment);
  return defineFeature({
    name: 'telegram-version',
    access: { roles: [opts.adminRole] },
    commands: {
      async version(ctx) {
        await ctx.reply(text);
      },
    },
    menu: [{ command: 'version', description: 'telegram.menu.version', priority: 900 }],
  });
}
