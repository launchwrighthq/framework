import { CopyButton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

type Token = { kind: 'tag' | 'attr' | 'string' | 'brace' | 'text'; text: string };

const TOKEN_RE = /(<\/?[A-Za-z][\w.]*|\/?>)|([A-Za-z][\w-]*)(?==)|("(?:[^"\\]|\\.)*")|(\{|\})/g;

/** The JSX of the code view split into tags, attribute names, strings and braces. */
export function jsxTokens(code: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const m of code.matchAll(TOKEN_RE)) {
    if (m.index > last) out.push({ kind: 'text', text: code.slice(last, m.index) });
    const kind = m[1] !== undefined ? 'tag' : m[2] !== undefined ? 'attr' : m[3] !== undefined ? 'string' : 'brace';
    out.push({ kind, text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push({ kind: 'text', text: code.slice(last) });
  return out;
}

export interface CodeViewProps {
  /** The JSX of the current props. */
  code: string;
  /** The component name and its module, for the import line. */
  from?: { name: string; module: string } | undefined;
}

/** The import line and the JSX of the story, colored by token, with a Copy button that copies both. */
export function CodeView({ code, from }: CodeViewProps): ReactNode {
  const importLine = from === undefined ? undefined : `import { ${from.name} } from '${from.module}';`;
  return (
    <div className="kit-code">
      <div className="kit-code__bar">
        <span>{from === undefined ? 'JSX' : `${from.name}.tsx`}</span>
        <CopyButton text={importLine === undefined ? code : `${importLine}\n\n${code}`} />
      </div>
      <pre>
        <code>
          {from === undefined ? null : (
            <>
              <span className="kit-tok kit-tok--keyword">import</span>
              {` { ${from.name} } `}
              <span className="kit-tok kit-tok--keyword">from</span> <span className="kit-tok kit-tok--string">{`'${from.module}'`}</span>
              {';\n\n'}
            </>
          )}
          {jsxTokens(code).map((t, i) => (t.kind === 'text' ? t.text : <span key={i} className={`kit-tok kit-tok--${t.kind}`}>{t.text}</span>))}
        </code>
      </pre>
    </div>
  );
}
