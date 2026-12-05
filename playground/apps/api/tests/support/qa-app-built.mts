// The `qaApp` of the parity test (config `qa.app`): the playground QA app with no page renderer of
// its own, so the client boot binds the built bundles of `lw build client`, and a fixed HTTP
// sizing, so it reads no cgroup file of the host. Its log lines stay in memory.
import { jsonLogger } from '@launchwrighthq/kernel';
import { sizingProvider } from '../../../../tests/support/playground.mts';
import { playgroundQaApp } from '../../src/main.mts';

/** The log lines of every QA app that this entry made. */
export const qaLogs: string[] = [];

export const qaApp = playgroundQaApp({ logger: jsonLogger({ write: (line: string) => void qaLogs.push(line) }), extra: [sizingProvider] });
