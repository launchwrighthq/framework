// Planted source of the error-types guard: two plain throws, one coded throw and a generated line.
import { LaunchwrightError } from '@launchwrighthq/kernel';

export function parse(text: string): number {
  if (text === '') throw new Error('empty');
  if (Number.isNaN(Number(text))) throw new TypeError('not a number');
  if (text.length > 9) throw new LaunchwrightError('demo.parse.long', 'too long');
  return Number(text);
}

export const GENERATED = 'if (!ok) throw new Error("generated code is text");';
