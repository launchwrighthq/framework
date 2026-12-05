import { describe, expect, it } from 'vitest';
import { ssrHits } from '../../../src/services/ssr-rules.mts';

const rulesOf = (text: string, file = 'apps/web/src/pages/a.page.tsx'): Array<[number, string]> => ssrHits(file, text).map((h) => [h.line, h.rule]);

describe('ssrHits', () => {
  it('reports each state call and each new Map or Set at module scope', () => {
    const text = ["import { createSignal } from 'solid-js';", 'const [a] = createSignal(0);', 'const cache = new Map();', 'const ids = new Set();', 'const r = createRoot(() => 1);', 'const s = createResource(load);', 'const [st] = createStore({});'].join('\n');
    expect(rulesOf(text)).toEqual([2, 3, 4, 5, 6, 7].map((line) => [line, 'ssr.module-state']));
  });

  it('leaves state inside a component, a helper and a class alone', () => {
    const text = ['export function Counter() {', '  const [n] = createSignal(0);', '  const seen = new Set();', '  return n;', '}', 'function memo() { return new Map(); }', 'class Cache { items = new Map(); }'].join('\n');
    expect(rulesOf(text)).toEqual([]);
  });

  it('reports a browser global read at module scope and in a component or hook body', () => {
    const text = ['const w = window.Telegram;', 'export default () => <p>{document.title}</p>;', 'export function useWidth() { return matchMedia("(x)").matches; }', 'const Panel = () => navigator.language;'].join('\n');
    expect(ssrHits('a.tsx', text).map((h) => [h.line, h.message.split(',')[0]])).toEqual([
      [1, 'reads window at module scope'],
      [2, 'reads document in a component body'],
      [3, 'reads matchMedia in a component body'],
      [4, 'reads navigator in a component body'],
    ]);
  });

  it('leaves reads in effects, mount hooks, event handlers and typeof checks alone', () => {
    const text = [
      'export function Page() {',
      '  useEffect(() => { localStorage.setItem("a", "1"); }, []);',
      '  onMount(() => sessionStorage.clear());',
      '  const onResize = () => window.innerWidth;',
      '  const attach = (el: HTMLElement) => el.addEventListener("click", () => location.reload());',
      '  if (typeof window === "undefined") return null;',
      '  return <a onClick={() => document.body.focus()} ref={attach}>{onResize.name}</a>;',
      '}',
    ].join('\n');
    expect(rulesOf(text)).toEqual([]);
  });

  it('leaves a parameter default of a helper alone, which runs only when a caller calls it', () => {
    expect(rulesOf('export function mount(doc: Document = document) { return doc.body; }')).toEqual([]);
  });

  it('leaves a name that the file binds itself alone', () => {
    const text = ['export default function Page() {', '  const location = useLocation();', '  return location.pathname;', '}'].join('\n');
    expect(rulesOf(text)).toEqual([]);
  });
});
