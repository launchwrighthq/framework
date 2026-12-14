// The setup guide of S2S postbacks: the links, the events and the fields of the partner, and the
// signature rule of `webhooks` outbound.
import { describe, expect, it } from 'vitest';
import { setupGuide } from '../../../../src/partner/console/setup-guide.mts';

const INPUT = {
  links: [
    { name: 'YouTube | description', code: 2, url: 'https://podcasts.example/?ref=p_abc' },
    { name: 'Draft', code: 3, url: null },
  ],
  events: [{ name: 'user.registered', label: 'Registered' }],
  fields: ['click_id', 'event'],
};

describe('setupGuide', () => {
  it('lists each link with its code and first address', () => {
    const text = setupGuide(INPUT);
    expect(text).toContain('| YouTube \\| description | c2 | `https://podcasts.example/?ref=p_abc` |');
    expect(text).toContain('| Draft | c3 | - |');
  });

  it('names each event and each field of the partner', () => {
    const text = setupGuide(INPUT);
    expect(text).toContain('| Registered | `user.registered` |');
    expect(text).toContain('- `{click_id}`\n- `{event}`');
  });

  it('states the signed text of a GET and a POST', () => {
    expect(setupGuide(INPUT)).toContain('The signed text is `<t>.<Lw-Delivery>.<content>`: the body of a POST, or the query of a GET without the `?`.');
  });
});
