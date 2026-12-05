import { runContract } from '@launchwrighthq/kernel/testing';
import { FakeForwardAuth, HmacForwardAuth } from '../../src/index.mts';
import { forwardAuthContract } from '../../src/testing/index.mts';

runContract(forwardAuthContract(), () => new HmacForwardAuth({ key: 'forward-key-forward-key-forward-key' }));
runContract(forwardAuthContract(), () => new FakeForwardAuth());
