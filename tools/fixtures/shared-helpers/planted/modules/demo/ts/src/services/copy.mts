// Planted copies of kernel helpers. The shared-helpers guard must find each one.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export function messageOf(err: unknown): string {
  return String(err);
}

export const kebab = (name: string): string => name.toLowerCase();

export const compareVersions: (a: string, b: string) => number = (a, b) => a.localeCompare(b);

export class UsageError extends LaunchwrightError {}

export function describeFailure(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
