// Rule domain.cycle: the `uses` graph of the domain modules has no cycle.
import { byName } from './manifest.mts';
import { type DomainFinding, type DomainModule, MANIFEST } from './types.mts';

type Graph = Map<string, string[]>;

/** The strongly connected components of the graph, by Tarjan's algorithm. */
function components(graph: Graph): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const out: string[][] = [];
  const visit = (node: string): void => {
    index.set(node, index.size);
    low.set(node, index.get(node) as number);
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node) as number, low.get(next) as number));
      } else if (onStack.has(next)) low.set(node, Math.min(low.get(node) as number, index.get(next) as number));
    }
    if (low.get(node) !== index.get(node)) return;
    const group: string[] = [];
    let top: string;
    do {
      top = stack.pop() as string;
      onStack.delete(top);
      group.push(top);
    } while (top !== node);
    out.push(group);
  };
  for (const node of [...graph.keys()].sort()) if (!index.has(node)) visit(node);
  return out;
}

/** The shortest path from `start` back to `start` inside `group`, as a list that ends with `start`. */
function shortestCycle(graph: Graph, group: Set<string>, start: string): string[] {
  const previous = new Map<string, string>();
  const queue = [start];
  while (queue.length > 0) {
    const node = queue.shift() as string;
    for (const next of graph.get(node) ?? []) {
      if (!group.has(next)) continue;
      if (next === start) {
        const path: string[] = [];
        for (let at = node; at !== start; at = previous.get(at) as string) path.unshift(at);
        return [start, ...path, start];
      }
      if (!previous.has(next)) {
        previous.set(next, node);
        queue.push(next);
      }
    }
  }
  return [start, start];
}

export function cycleFindings(modules: DomainModule[]): DomainFinding[] {
  const names = byName(modules);
  const graph: Graph = new Map([...names.values()].map((m) => [m.name, m.uses.filter((u) => names.has(u))]));
  const out: DomainFinding[] = [];
  for (const group of components(graph)) {
    const start = [...group].sort()[0] as string;
    if (group.length === 1 && !(graph.get(start) ?? []).includes(start)) continue;
    const cycle = shortestCycle(graph, new Set(group), start);
    const m = names.get(start) as DomainModule;
    out.push({ file: `${m.dir}/${MANIFEST}`, rule: 'domain.cycle', target: [...group].sort().join(','), message: `the uses graph has a cycle: ${cycle.join(' -> ')}` });
  }
  return out;
}
