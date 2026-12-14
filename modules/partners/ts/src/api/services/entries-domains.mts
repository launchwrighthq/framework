// The Domains group of the partner API: add, check and remove, on the handlers of the Domains page.
import { addDomain, checkDomain, removeDomain } from '../../http/domains.mts';
import { fromTwin, type PartnerApiEntry } from './catalogue.mts';

const WRITE = 'domains.write';

export const DOMAIN_ENTRIES: readonly PartnerApiEntry[] = [
  fromTwin(addDomain, {
    group: 'domains',
    path: '/domains',
    tool: 'domains_add',
    leaf: WRITE,
    errors: [
      { status: 400, code: 'partners.domain.hostname', description: 'It is not a hostname.' },
      { status: 409, code: 'partners.domain.taken', description: 'The hostname is added already.' },
      { status: 409, code: 'partners.domain.reserved', description: 'The hostname is a host of the product.' },
      { status: 409, code: 'partners.domain.cap', description: 'The partner holds as many domains as its terms allow.' },
      { status: 409, code: 'partners.domain.off', description: 'The product takes no partner domains now.' },
    ],
  }),
  fromTwin(checkDomain, {
    group: 'domains',
    path: '/domains/:id/check',
    tool: 'domains_check',
    leaf: WRITE,
    errors: [{ status: 404, code: 'partners.domain.unknown', description: 'The partner has no such domain.' }],
  }),
  fromTwin(removeDomain, {
    group: 'domains',
    path: '/domains/:id',
    tool: 'domains_remove',
    leaf: WRITE,
    confirm: true,
    errors: [
      { status: 404, code: 'partners.domain.unknown', description: 'The partner has no such domain.' },
      { status: 409, code: 'partners.domain.in_use', description: 'A link uses the domain.' },
      { status: 502, code: 'partners.domain.provider', description: 'The domains provider did not release the hostname.' },
    ],
  }),
];
