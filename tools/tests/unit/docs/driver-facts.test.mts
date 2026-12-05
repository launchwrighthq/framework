import { describe, expect, it } from 'vitest';
import { kindFacts } from '../../../docs/driver-facts.mts';

const FILES = new Map([
  ['modules/alpha/ts/src/testing/contract.mts', "export const storeContract = defineContract('alpha.store', '2', []);\nexport function queueContract() {}\nexport const rateLimitContract = defineContract('alpha.limit', '1', []);\n"],
  ['modules/alpha/ts/src/services/manager.mts', 'export class StoreManager extends Manager<StoreDriver> {}\nexport class QueueManager extends Manager<QueueDriver> {}\n'],
  ['modules/alpha/ts/tests/contract/store.test.mts', 'runContract(storeContract, () => new FakeStoreDriver());\n'],
  ['modules/alpha/ts/tests/contract/queue.test.mts', 'runContract(queueContract(), () => new FakeQueueDriver());\n'],
  ['modules/alpha/py/src/launchwright/alpha/testing/contract.py', 'STORE_CONTRACT = define_contract("alpha.store", "2", [])\n'],
  ['modules/alpha/py/src/launchwright/alpha/services/manager.py', 'class StoreManager(Manager[StoreDriver]):\n    pass\n\n\nclass LimitManager(KindManager[LimitStore]):\n    pass\n'],
  ['modules/alpha/py/tests/contract/test_store.py', 'run_contract(STORE_CONTRACT, FakeStoreDriver)\n'],
  ['modules/alpha/py/tests/unit/test_store.py', 'STORE_CONTRACT\n'],
]);

const read = (path: string): string => FILES.get(path) ?? '';
const store = () => kindFacts('store', { ts: 'StoreDriver', py: 'StoreDriver' }, [...FILES.keys()], read);

describe('kindFacts', () => {
  it('finds the contract suite export of each language', () => {
    expect(store().suite).toEqual({
      ts: { name: 'storeContract', file: 'modules/alpha/ts/src/testing/contract.mts', call: false },
      py: { name: 'STORE_CONTRACT', file: 'modules/alpha/py/src/launchwright/alpha/testing/contract.py', call: false },
    });
  });
  it('marks a suite that is a function as a call', () => {
    expect(kindFacts('queue', { ts: 'QueueDriver', py: '' }, [...FILES.keys()], read).suite.ts?.call).toBe(true);
  });
  it('lists the contract tests that run the suite', () => {
    expect(store().runsIn).toEqual({ ts: ['modules/alpha/ts/tests/contract/store.test.mts'], py: ['modules/alpha/py/tests/contract/test_store.py'] });
  });
  it('finds the manager of the interface of each language', () => {
    expect(store().manager).toEqual({ ts: ['StoreManager'], py: ['StoreManager'] });
  });
  it('takes a single suite whose name ends with the kind', () => {
    expect(kindFacts('limit', { ts: 'LimitStore', py: '' }, [...FILES.keys()], read).suite.ts?.name).toBe('rateLimitContract');
  });
  it('finds a Python manager of a kind manager base by the TS interface', () => {
    expect(kindFacts('limit', { ts: 'LimitStore', py: '' }, [...FILES.keys()], read).manager.py).toEqual(['LimitManager']);
  });
  it('gives empty facts for a kind with no suite and no manager', () => {
    expect(kindFacts('cache', { ts: 'CacheDriver', py: '' }, [...FILES.keys()], read)).toEqual({
      suite: { ts: null, py: null },
      runsIn: { ts: [], py: [] },
      manager: { ts: [], py: [] },
    });
  });
});
