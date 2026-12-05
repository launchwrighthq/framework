import { stringify } from 'yaml';

/**
 * A YAML document with a comment header. Lines never fold, and a repeated object is written out
 * again rather than as an anchor, so each file reads on its own.
 */
export function yamlFile(header: string[], value: unknown): string {
  const head = header.map((l) => (l === '' ? '#' : `# ${l}`)).join('\n');
  // YAML 1.1 output quotes no, yes, on and off, which a YAML 1.1 reader (Alertmanager, Prometheus tools) takes as booleans.
  const body = stringify(value, { lineWidth: 0, aliasDuplicateObjects: false, version: '1.1' });
  return head === '' ? body : `${head}\n${body}`;
}
