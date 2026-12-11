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

  it('leaves a constant Map or Set alone: built from a literal, not exported and never changed', () => {
    const text = ["const KINDS = new Set(['a', 'b']);", "const LABELS = new Map([['a', 'A']]);", "const TYPED = new Map<string, number>([['a', 1]]);", 'export const has = (k: string) => KINDS.has(k) || LABELS.get(k) !== undefined || TYPED.size > 0;'].join('\n');
    expect(rulesOf(text)).toEqual([]);
  });

  it('reports a Map or Set with no argument, or built from another value', () => {
    const text = ['const empty = new Set();', 'const cache = new Map<string, string>();', "const source = ['a'];", 'const copy = new Set(source);', 'let open = new Set([1]);'].join('\n');
    expect(rulesOf(text)).toEqual([1, 2, 4, 5].map((line) => [line, 'ssr.module-state']));
  });

  it('reports a literal Map or Set that the file exports', () => {
    const text = ["export const KINDS = new Set(['a']);", "const LABELS = new Map([['a', 'A']]);", "const IDS = new Set(['x']);", 'export { LABELS };', "const NAMES = new Set(['n']);", 'export { NAMES as names };', 'export default IDS;'].join('\n');
    expect(rulesOf(text)).toEqual([1, 2, 3, 5].map((line) => [line, 'ssr.module-state']));
  });

  it('reports a literal Map or Set that the file changes with add, set, delete or clear', () => {
    const text = [
      "const added = new Set(['a']);",
      "const put = new Map([['a', 1]]);",
      "const removed = new Set(['a']);",
      "const cleared = new Map([['a', 1]]);",
      "const read = new Set(['a']);",
      'export function record(k: string) {',
      '  added.add(k);',
      '  put.set(k, 2);',
      '  removed.delete(k);',
      '  cleared.clear();',
      '  return read.has(k);',
      '}',
    ].join('\n');
    expect(rulesOf(text)).toEqual([1, 2, 3, 4].map((line) => [line, 'ssr.module-state']));
  });

  it('leaves a browser global read inside useCallback and requestAnimationFrame alone', () => {
    const text = [
      'export function Page() {',
      '  const save = useCallback(() => localStorage.setItem("a", "1"), []);',
      '  requestAnimationFrame(() => document.body.focus());',
      '  return <button onClick={save} />;',
      '}',
    ].join('\n');
    expect(rulesOf(text)).toEqual([]);
  });

  it('reports a browser global read inside setTimeout and setInterval in a component body', () => {
    const text = ['export function Page() {', '  setTimeout(() => window.scrollTo(0, 0), 0);', '  setInterval(() => document.title, 1000);', '  return null;', '}'].join('\n');
    expect(ssrHits('a.tsx', text).map((h) => [h.line, h.message.split(',')[0]])).toEqual([
      [2, 'reads window in a component body'],
      [3, 'reads document in a component body'],
    ]);
  });

  it('leaves a parameter default of a helper alone, which runs only when a caller calls it', () => {
    expect(rulesOf('export function mount(doc: Document = document) { return doc.body; }')).toEqual([]);
  });

  it('leaves a name that the file binds itself alone', () => {
    const text = ['export default function Page() {', '  const location = useLocation();', '  return location.pathname;', '}'].join('\n');
    expect(rulesOf(text)).toEqual([]);
  });

  it('reports the browser global outside the scope of a local binding of the same name', () => {
    const text = [
      'function titleOf(document: { title: string }) { return document.title; }',
      'export default function Page() {',
      '  const title = document.title;',
      '  return titleOf({ title });',
      '}',
    ].join('\n');
    expect(ssrHits('a.tsx', text).map((h) => [h.line, h.message.split(',')[0]])).toEqual([[3, 'reads document in a component body']]);
  });

  it('leaves an imported name, a destructured name and a catch variable alone in their scope', () => {
    const text = [
      "import { navigator } from './nav';",
      'export default function Page({ window }: { window: number }) {',
      '  try { return navigator.go(window); } catch (document) { return String(document); }',
      '}',
    ].join('\n');
    expect(rulesOf(text)).toEqual([]);
  });
});
