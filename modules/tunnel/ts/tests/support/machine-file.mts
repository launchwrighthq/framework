import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readTomlOrNull } from '@launchwrighthq/kernel/fs';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { type MachineConfig, type MachineFacts, readMachineFile } from '../../src/index.mts';

/**
 * Reads machine file text as a command does. The tunnel package has no TOML parser, so the text
 * goes through the file reader of the kernel, and `readMachineFile` gets its table or its fault.
 */
export async function readMachine(text: string | null, facts: MachineFacts): Promise<MachineConfig> {
  let table: unknown;
  let fault: unknown;
  if (text !== null) {
    const file = join(await tmpDir(), 'tailnet.toml');
    await writeFile(file, text);
    try {
      table = await readTomlOrNull(file);
    } catch (err) {
      fault = (err as { cause?: unknown }).cause ?? err;
    }
  }
  return readMachineFile(text, facts, () => {
    if (fault !== undefined) throw fault;
    return table;
  });
}
