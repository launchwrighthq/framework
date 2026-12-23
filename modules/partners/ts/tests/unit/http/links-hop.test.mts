// The addresses of a link on its own domain, and the hop on that domain that opens each face.
import { readStartPayload } from '@launchwrighthq/referrals/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PartnerRow } from '../../../src/schema.mts';
import { PARTNER_LINKS } from '../../../src/services/registries-tokens.mts';
import type { Jar } from '../../support/app.mts';
import { APP_HOST, type DomainsApp, domainsApp, PARTNER_HOST, SHARE_BOT } from '../../support/domains-app.mts';

const HOST = 'go.partner.test';
const PARAMS = [
  { name: 'click_id', from: 'gclid', enabled: true, required: false },
  { name: 'utm_source', from: 'src', enabled: true, required: false },
  { name: 'utm_medium', enabled: false, required: false },
];

let t: DomainsApp;
let jar: Jar;
let partner: PartnerRow;
let linkId: string;
let token: string;
let faces: Array<{ kind: string; url: string }>;

const kind = (path: string, json?: unknown) => t.call(`/v1/partner-console${path}`, { host: PARTNER_HOST, jar, ...(json !== undefined ? { json } : {}) });

beforeEach(async () => {
  t = await domainsApp();
  ({ partner, jar } = await t.owner());
  const { id } = await (await kind('/domains', { hostname: HOST })).json();
  await kind(`/domains/${id}/check`, {});
  await kind(`/domains/${id}/check`, {});
  const made = await (await kind('/links', { name: 'Promo', domain: id, params: PARAMS })).json();
  linkId = made.id;
  faces = made.faces;
  token = (await t.app.get(PARTNER_LINKS).get(partner, linkId)).token;
});
afterEach(async () => {
  await t.close();
});

describe('GET /v1/partner-console/links', () => {
  it('gives the addresses of a link with a domain on that domain', async () => {
    expect(faces).toEqual([
      { kind: 'web', url: `https://${HOST}/go/${token}` },
      { kind: 'miniapp', url: `https://t.me/${SHARE_BOT}?startapp=${token}` },
      { kind: 'miniappProxied', url: `https://${HOST}/go/${token}/app` },
      { kind: 'bot', url: `https://t.me/${SHARE_BOT}?start=${token}` },
      { kind: 'botProxied', url: `https://${HOST}/go/${token}/chat` },
    ]);
    const list = await (await kind('/links')).json();
    expect(list.rows[0]).toMatchObject({ id: linkId, faces, domain: { hostname: HOST, state: 'live' } });
    expect((await (await kind(`/links/${linkId}/page`)).json()).link.faces).toEqual(faces);
  });
});

describe('GET /go/:token', () => {
  const hop = async (path: string, host = HOST) => {
    const res = await t.call(path, { host });
    return { status: res.status, location: res.headers.get('location') };
  };

  it('sends the web face to the app with the click and the link parameters', async () => {
    expect(await hop(`/go/${token}?c=ad-1&utm_source=news`)).toEqual({ status: 302, location: `https://${APP_HOST}/?ref=${token}&c=ad-1&utm_source=news` });
  });

  it('sends the Mini App and the chat faces to the bot with the code and the click', async () => {
    expect(await hop(`/go/${token}/app?c=ad-1`)).toEqual({ status: 302, location: `https://t.me/${SHARE_BOT}?startapp=c1__${token}__ce_ad-1` });
    expect(await hop(`/go/${token}/chat?click_id=ad-2`)).toEqual({ status: 302, location: `https://t.me/${SHARE_BOT}?start=c1__${token}__ce_ad-2` });
  });

  it('applies the parameter table of the link: a renamed one under its name, no disabled or unknown one', async () => {
    const query = 'gclid=Ab%2B%2F9%3D&src=news&utm_medium=cpc&other=1';
    const web = new URL((await hop(`/go/${token}?${query}`)).location as string);
    expect(Object.fromEntries(web.searchParams)).toEqual({ ref: token, c: 'Ab+/9=', utm_source: 'news', gclid: 'Ab+/9=' });
    const app = new URL((await hop(`/go/${token}/app?${query}`)).location as string).searchParams.get('startapp') as string;
    expect(readStartPayload(app, /^[A-Za-z0-9_-]+$/)).toEqual({ token, code: 1, clickId: 'Ab+/9=', params: { utm_source: 'news', gclid: 'Ab+/9=' } });
  });

  it('keeps the token of a chat address whose click id is too long for it', async () => {
    expect((await hop(`/go/${token}/chat?click_id=${'a'.repeat(300)}`)).location).toBe(`https://t.me/${SHARE_BOT}?start=c1__${token}`);
  });

  it('answers 404 on a host that is no domain of the link and for an unknown face', async () => {
    expect((await hop(`/go/${token}`, 'elsewhere.test')).status).toBe(404);
    expect((await hop(`/go/${token}/fax`)).status).toBe(404);
    expect((await hop('/go/r_0000000000')).status).toBe(404);
  });
});
