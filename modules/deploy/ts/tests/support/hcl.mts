// Readers of Terraform source text for the guards. They read text only and run no Terraform.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function escaped(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

/** The body of the first block whose line starts with `header`, found by brace count. */
export function hclBlock(text: string, header: string): string {
  const at = text.search(new RegExp(`^ *${escaped(header)} \\{`, 'm'));
  if (at < 0) throw new Error(`hcl: no block ${header}`);
  const open = text.indexOf('{', text.indexOf(header, at) + header.length);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, i);
  }
  throw new Error(`hcl: block ${header} does not close`);
}

/** The lines of the heredoc that `name = <<-TAG` opens, with the common indent removed. */
export function hclHeredoc(text: string, name: string): string[] {
  const m = new RegExp(`^ *${escaped(name)} *= <<-(\\w+)\\n([\\s\\S]*?)\\n *\\1$`, 'm').exec(text);
  if (!m) throw new Error(`hcl: no heredoc ${name}`);
  const lines = (m[2] as string).split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return lines.map((l) => l.slice(indent));
}

/** The text of every `.tf` file of a folder, joined. */
export function tfText(dir: string): string {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.tf'))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n');
}

/** The resource and data source types of Terraform text: `aws_instance`, `data.aws_vpc`. */
export function tfTypes(text: string): string[] {
  const found = [...text.matchAll(/^(resource|data) "([a-z0-9_]+)"/gm)].map((m) => (m[1] === 'data' ? `data.${m[2]}` : (m[2] as string)));
  return [...new Set(found)].sort();
}

/** One statement of an `aws_iam_policy_document`: its sid, its actions and the text of its resources. */
export interface PolicyStatement {
  sid: string;
  actions: string[];
  resources: string;
}

/** The statements of the policy document `name` in Terraform text. */
export function policyStatements(text: string, name: string): PolicyStatement[] {
  const doc = hclBlock(text, `data "aws_iam_policy_document" "${name}"`);
  return doc
    .split(/^ {2}statement \{/m)
    .slice(1)
    .map((body) => ({
      sid: /sid\s*=\s*"(\w+)"/.exec(body)?.[1] ?? '',
      actions: [...(/actions\s*=\s*\[([\s\S]*?)\]/.exec(body)?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1] as string),
      resources: /resources\s*=\s*([\s\S]*?)\n {2}\}/.exec(body)?.[1] ?? '',
    }));
}

/** True when the IAM action pattern `pattern`, with `*` as a wildcard, covers `action`. */
export function actionCovers(pattern: string, action: string): boolean {
  return new RegExp(`^${escaped(pattern).replace(/\*/g, '.*')}$`, 'i').test(action);
}
