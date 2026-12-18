import type { OnceRequest, OnceResult, Plan, PlanNode, Release } from '../../src/drivers/target/contract.mts';
import type { NodeOps } from '../../src/services/rollout.mts';

/** A run of a command in a one-off container, as `FakeNodeOps.runOnce` got it. */
export interface OnceCall {
  node: string;
  request: OnceRequest;
}

/** Node ops in memory: each call lands in `calls` as `<op> <node>`, and each one-off run in `once`. */
export interface FakeNodeOps extends NodeOps {
  calls: string[];
  once: OnceCall[];
}

/** Node ops whose every node pulls and runs the release digest and passes the health gate. `answer` gives the result of each one-off run. */
export function fakeNodeOps(answer: (call: OnceCall) => Promise<OnceResult> = async () => ({ exit: 0, tail: [] })): FakeNodeOps {
  const calls: string[] = [];
  const once: OnceCall[] = [];
  const running = new Map<string, string>();
  return {
    calls,
    once,
    prepare: async (node) => void calls.push(`prepare ${node}`),
    pulledDigest: async (node, release) => (calls.push(`digest ${node}`), release.digest),
    switchTo: async (node, release) => {
      calls.push(`switch ${node}`);
      running.set(node, release.digest);
    },
    healthy: async () => true,
    runningDigest: async (node) => running.get(node) ?? null,
    revert: async () => null,
    runOnce: async (node, _release, request) => {
      calls.push(`once ${node}`);
      once.push({ node, request });
      return answer({ node, request });
    },
  };
}

/** A plan of `release` on target `target` with one node per entry of `actions`, in order. */
export function planOf(release: Release, actions: Record<string, PlanNode['action']>, target = 'web'): Plan {
  return { target, driver: 'fake', release, nodes: Object.entries(actions).map(([node, action]) => ({ node, action, from: null, to: release.id })), notes: [] };
}
