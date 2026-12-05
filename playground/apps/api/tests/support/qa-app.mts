// The `qaApp` of the QA pass test (config `qa.app`): the playground QA app with the Solid page
// renderer, so the account pages render on the QA API, and a fixed HTTP sizing, so it reads no
// cgroup file of the host. Its log lines stay in memory.
import { jsonLogger } from '@launchwrighthq/kernel';
import { sizingProvider } from '../../../../tests/support/playground.mts';
import { playgroundQaApp } from '../../src/main.mts';
import { clientRenderer } from '../../../../tests/support/client-renderer.mts';

/** The log lines of every QA app that this entry made. */
export const qaLogs: string[] = [];

export const qaApp = playgroundQaApp({ renderer: () => clientRenderer(), logger: jsonLogger({ write: (line: string) => void qaLogs.push(line) }), extra: [sizingProvider] });
