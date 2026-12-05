import { runContract } from '@launchwrighthq/kernel/testing';
import { AuthoritativeDnsLookup, type DirectQuery, DohDnsLookup, FakeDnsLookup } from '../../src/index.mts';
import { DNS_SEED, dnsContract } from '../../src/testing/index.mts';
import { dohStub } from '../support/doh-stub.mts';

/** The zone's name server of the fixture answers from the same world as the fake driver. */
const zone = new FakeDnsLookup(DNS_SEED);
const direct: DirectQuery = (_servers, name, type) => zone.records(name, type);

runContract(dnsContract, () => new FakeDnsLookup(DNS_SEED));
runContract(dnsContract, () => new DohDnsLookup({}, { fetch: dohStub().fetch }));
runContract(dnsContract, () => new AuthoritativeDnsLookup({}, { fetch: dohStub().fetch, direct }));
