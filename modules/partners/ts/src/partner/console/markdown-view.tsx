/** @jsxImportSource react */
// The Markdown of one route of the API reference as React nodes: headings, paragraphs, tables and
// fenced code. It reads only the subset that `endpointMarkdown` of `api` writes, and never sets
// HTML, so a text of the catalogue cannot inject markup.
import { CodePanel } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export type MarkdownBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'code'; lang: string; code: string };

/** The cells of a table line. An escaped `\|` stays in its cell. */
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|'));

/** Splits the Markdown into blocks. */
export function markdownBlocks(text: string): MarkdownBlock[] {
  const lines = text.split('\n');
  const out: MarkdownBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = /^```(\w*)/.exec(line);
    if (fence !== null) {
      const end = lines.findIndex((l, j) => j > i && l.startsWith('```'));
      const stop = end === -1 ? lines.length : end;
      out.push({ kind: 'code', lang: fence[1] || 'text', code: lines.slice(i + 1, stop).join('\n') });
      i = stop + 1;
    } else if (line.startsWith('|')) {
      const table: string[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('|')) table.push(lines[i++] ?? '');
      const [head = '', , ...rows] = table;
      out.push({ kind: 'table', head: cellsOf(head), rows: rows.map(cellsOf) });
    } else if (/^#{1,6} /.test(line)) {
      const level = line.indexOf(' ');
      out.push({ kind: 'heading', level, text: line.slice(level + 1) });
      i += 1;
    } else {
      if (line.trim() !== '') out.push({ kind: 'paragraph', text: line.trim() });
      i += 1;
    }
  }
  return out;
}

/** `code` and **bold** of one line. */
function Inline({ text }: { text: string }): ReactNode {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter((p) => p !== '');
  return parts.map((p, i) => (p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p));
}

function Block({ block }: { block: MarkdownBlock }): ReactNode {
  if (block.kind === 'code') return <CodePanel label={block.lang} code={block.code} />;
  if (block.kind === 'heading') return block.level <= 3 ? <h3>{block.text}</h3> : <h4>{block.text}</h4>;
  if (block.kind === 'paragraph') {
    const bold = /^\*\*([^*]+)\*\*$/.exec(block.text);
    return bold !== null ? <h4>{bold[1]}</h4> : <p>{<Inline text={block.text} />}</p>;
  }
  return (
    <table className="lw-partners-table">
      <thead>
        <tr>
          {block.head.map((h, i) => (
            <th key={i}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {block.rows.map((row, r) => (
          <tr key={r}>
            {row.map((c, i) => (
              <td key={i}>
                <Inline text={c} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The blocks of one route. The first heading is left out: the page draws the route head. */
export function MarkdownView({ text }: { text: string }): ReactNode {
  const blocks = markdownBlocks(text);
  const body = blocks[0]?.kind === 'heading' ? blocks.slice(1) : blocks;
  return (
    <div className="lw-partners-markdown">
      {body.map((b, i) => (
        <Block key={i} block={b} />
      ))}
    </div>
  );
}
