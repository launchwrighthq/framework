// A planted file with no finding: a type import of a Node module leaves no import at run time,
// and the `./text` entry of the base package loads no Node module.
import type { Stats } from 'node:fs';
import { upper } from '@launchwrighthq/base/text';

export const clean = (stats?: Stats): string => upper(String(stats?.size ?? 0));
