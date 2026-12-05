// A dotenv parser. A parse error names the file and the line, never a value.
import { LaunchwrightError } from '@launchwrighthq/kernel';

const KEY = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*/;
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', $: '$' };

function parseError(file: string, line: number, reason: string): LaunchwrightError {
  return new LaunchwrightError('secrets.dotenv.parse', `${file}:${line}: ${reason}`, { context: { file, line } });
}

/**
 * Parses dotenv text into keys and values. It accepts `KEY=value`, `export KEY=value`, comment
 * lines, `# comments` after an unquoted value, single quotes (literal) and double quotes (with the
 * escapes \n \r \t \" \\ \$, and line breaks inside the quotes). A later line of a key wins.
 */
export function parseDotenv(text: string, file = '<text>'): Map<string, string> {
  const out = new Map<string, string>();
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = lines[i]!.trimStart();
    if (line === '' || line.startsWith('#')) continue;
    const match = KEY.exec(line);
    if (!match) throw parseError(file, lineNo, 'expected KEY=value');
    const key = match[1]!;
    let rest = line.slice(match[0].length);
    const quote = rest[0];

    if (quote === "'") {
      const end = rest.indexOf("'", 1);
      if (end < 0) throw parseError(file, lineNo, `the value of ${key} has no closing quote`);
      if (!/^\s*(#.*)?$/.test(rest.slice(end + 1))) throw parseError(file, lineNo, `unexpected text after the value of ${key}`);
      out.set(key, rest.slice(1, end));
      continue;
    }

    if (quote === '"') {
      let value = '';
      let pos = 1;
      for (;;) {
        if (pos >= rest.length) {
          i += 1;
          if (i >= lines.length) throw parseError(file, lineNo, `the value of ${key} has no closing quote`);
          value += '\n';
          rest = lines[i]!;
          pos = 0;
          continue;
        }
        const ch = rest[pos]!;
        if (ch === '"') break;
        if (ch === '\\' && pos + 1 < rest.length) {
          const next = rest[pos + 1]!;
          value += ESCAPES[next] ?? `\\${next}`;
          pos += 2;
          continue;
        }
        value += ch;
        pos += 1;
      }
      if (!/^\s*(#.*)?$/.test(rest.slice(pos + 1))) throw parseError(file, lineNo, `unexpected text after the value of ${key}`);
      out.set(key, value);
      continue;
    }

    const hash = rest.search(/\s#/);
    out.set(key, (hash >= 0 ? rest.slice(0, hash) : rest).trim());
  }
  return out;
}
