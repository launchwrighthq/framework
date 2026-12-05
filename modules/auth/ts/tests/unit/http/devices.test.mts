// The synthetic check "Second device": a user signs in on a second device, both
// sessions list with device, IP, place and time zone, and signing out one leaves the other.
import { DB } from '@launchwrighthq/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTH_EVENT_SINK, deviceNew, type EventSink, events, sessionEnded, userCreated } from '../../../src/index.mts';
import { devices } from '../../../src/schema/index.mts';
import { Jar, lastLinkToken, type TestApp, testApp } from '../../support/app.mts';

const PROXY = '10.0.0.5';
const EDGE = { country: 'cf-ipcountry', city: 'cf-ipcity', region: 'cf-region', timezone: 'cf-timezone' };
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1';

let t: TestApp;
let sent: Array<{ name: string; payload: unknown }>;

beforeEach(async () => {
  sent = [];
  const sink: EventSink = async (_tx, name, payload) => {
    sent.push({ name, payload });
  };
  t = await testApp({ http: { trustedProxies: ['10.0.0.0/8'] }, auth: { edge: EDGE }, register: (app) => app.instance(AUTH_EVENT_SINK, sink) });
});

afterEach(async () => {
  await t.close();
});

/** A browser behind the trusted proxy, with its device key, address and edge place. */
function device(key: string, ua: string, ip: string, city: string, timezone: string): Jar {
  return new Jar({
    remoteAddr: PROXY,
    headers: { 'x-forwarded-for': ip, 'x-lw-device': key, 'user-agent': ua, 'cf-ipcountry': 'DE', 'cf-ipcity': city, 'cf-timezone': timezone },
  });
}

async function signIn(jar: Jar, email: string): Promise<void> {
  await jar.post(t, '/auth/magic-link', { email });
  const res = await jar.openLink(t, lastLinkToken(t));
  expect(res.status).toBe(303);
}

type SessionWire = { id: string; deviceId: string; current: boolean; place: Record<string, unknown> };

describe('a second device', () => {
  it('lists both sessions with device, address, place and time zone', async () => {
    const laptop = device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin');
    const phone = device('phone-key-00002', IPHONE, '198.51.100.9', 'M%C3%BCnchen', 'Europe/Berlin');
    await signIn(laptop, 'ada@example.com');
    await signIn(phone, 'ada@example.com');
    const { sessions } = (await (await laptop.get(t, '/auth/sessions')).json()) as { sessions: SessionWire[] };
    const places = sessions.map((s) => ({ ip: s.place.ip, city: s.place.city, country: s.place.country, timezone: s.place.timezone, device: s.place.device })).sort((a, b) => String(a.ip).localeCompare(String(b.ip)));
    expect(places).toEqual([
      { ip: '198.51.100.9', city: 'München', country: 'DE', timezone: 'Europe/Berlin', device: 'Safari on iOS' },
      { ip: '203.0.113.7', city: 'Berlin', country: 'DE', timezone: 'Europe/Berlin', device: 'Chrome on macOS' },
    ]);
    expect(new Set(sessions.map((s) => s.deviceId)).size).toBe(2);
  });

  it('groups each session under its device', async () => {
    const laptop = device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin');
    const phone = device('phone-key-00002', IPHONE, '198.51.100.9', 'Hamburg', 'Europe/Berlin');
    await signIn(laptop, 'ada@example.com');
    await signIn(phone, 'ada@example.com');
    const body = (await (await phone.get(t, '/auth/devices')).json()) as { devices: Array<{ os: string; form: string; current: boolean; sessions: SessionWire[] }>; timezone: string };
    expect(body.devices.map((d) => ({ os: d.os, form: d.form, current: d.current, sessions: d.sessions.length })).sort((a, b) => a.os.localeCompare(b.os))).toEqual([
      { os: 'iOS', form: 'phone', current: true, sessions: 1 },
      { os: 'macOS', form: 'desktop', current: false, sessions: 1 },
    ]);
    expect(body.timezone).toBe('Europe/Berlin');
  });

  it('keeps the other session when one device signs out', async () => {
    const laptop = device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin');
    const phone = device('phone-key-00002', IPHONE, '198.51.100.9', 'Hamburg', 'Europe/Berlin');
    await signIn(laptop, 'ada@example.com');
    await signIn(phone, 'ada@example.com');
    expect((await laptop.post(t, '/auth/sign-out')).status).toBe(204);
    expect((await laptop.get(t, '/auth/session')).status).toBe(401);
    expect((await phone.get(t, '/auth/session')).status).toBe(200);
    const rows = await t.app.get(DB).select({ detail: events.detail }).from(events).where(eq(events.kind, 'session.ended'));
    expect(rows).toEqual([{ detail: { reason: 'signed-out' } }]);
  });

  it('replaces the session of the same device at a new sign-in', async () => {
    const laptop = device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin');
    await signIn(laptop, 'ada@example.com');
    const again = device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin');
    await signIn(again, 'ada@example.com');
    expect((await laptop.get(t, '/auth/session')).status).toBe(401);
    const { sessions } = (await (await again.get(t, '/auth/sessions')).json()) as { sessions: SessionWire[] };
    expect(sessions).toHaveLength(1);
    expect(sent.filter((e) => e.name === sessionEnded.name).map((e) => (e.payload as { reason: string }).reason)).toEqual(['replaced']);
  });

  it('sends auth.device.new for the second device and nothing for the first device of a new user', async () => {
    await signIn(device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin'), 'ada@example.com');
    expect(sent.filter((e) => e.name === deviceNew.name)).toEqual([]);
    expect(sent.filter((e) => e.name === userCreated.name)).toHaveLength(1);
    await signIn(device('phone-key-00002', IPHONE, '198.51.100.9', 'Hamburg', 'Europe/Berlin'), 'ada@example.com');
    const fresh = sent.filter((e) => e.name === deviceNew.name);
    expect(fresh).toHaveLength(1);
    expect((fresh[0]?.payload as { place: { ip: string } }).place.ip).toBe('198.51.100.9');
  });

  it('ignores the edge headers of a request that no trusted proxy sent', async () => {
    const direct = new Jar({ headers: { 'x-lw-device': 'direct-key-0001', 'user-agent': MAC, 'cf-ipcountry': 'DE', 'cf-ipcity': 'Berlin', 'cf-timezone': 'Europe/Berlin' } });
    await signIn(direct, 'ada@example.com');
    const { sessions } = (await (await direct.get(t, '/auth/sessions')).json()) as { sessions: SessionWire[] };
    expect(sessions[0]?.place).toEqual({ device: 'Chrome on macOS', userAgent: MAC });
  });

  it('ends every session and the cookie with sessions.end-all', async () => {
    const laptop = device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin');
    const phone = device('phone-key-00002', IPHONE, '198.51.100.9', 'Hamburg', 'Europe/Berlin');
    await signIn(laptop, 'ada@example.com');
    await signIn(phone, 'ada@example.com');
    const res = await laptop.post(t, '/auth/sessions/end-all');
    expect(await res.json()).toEqual({ ended: 2 });
    expect((await laptop.get(t, '/auth/session')).status).toBe(401);
    expect((await phone.get(t, '/auth/session')).status).toBe(401);
  });

  it('forgets a device: its session ends and the other stays', async () => {
    const laptop = device('laptop-key-0001', MAC, '203.0.113.7', 'Berlin', 'Europe/Berlin');
    const phone = device('phone-key-00002', IPHONE, '198.51.100.9', 'Hamburg', 'Europe/Berlin');
    await signIn(laptop, 'ada@example.com');
    await signIn(phone, 'ada@example.com');
    const { devices } = (await (await laptop.get(t, '/auth/devices')).json()) as { devices: Array<{ id: string; current: boolean }> };
    const other = devices.find((d) => !d.current);
    expect((await laptop.post(t, `/auth/devices/${other?.id}/forget`)).status).toBe(204);
    expect((await phone.get(t, '/auth/session')).status).toBe(401);
    expect((await laptop.get(t, '/auth/session')).status).toBe(200);
  });
});

describe('POST /auth/devices/seen', () => {
  async function seenVersion(body: Record<string, unknown>, client?: string): Promise<string | null | undefined> {
    const jar = new Jar(client === undefined ? {} : { headers: { 'x-lw-client': client } });
    const res = await jar.post(t, '/auth/devices/seen', { deviceKey: 'native-key-0001', surface: 'ios', ...body });
    expect(res.status).toBe(200);
    const { deviceId } = (await res.json()) as { deviceId: string };
    const [row] = await t.app.get(DB).select({ appVersion: devices.appVersion }).from(devices).where(eq(devices.id, deviceId));
    return row?.appVersion;
  }

  it('takes appVersion from x-lw-client when the body has none', async () => {
    expect(await seenVersion({}, 'ios/1.4.0/1842-a1b2c3d')).toBe('1.4.0');
  });

  it('keeps the appVersion of the body over the header', async () => {
    expect(await seenVersion({ appVersion: '1.3.9' }, 'ios/1.4.0/1842-a1b2c3d')).toBe('1.3.9');
  });

  it('ignores a malformed x-lw-client header and still records the device', async () => {
    expect(await seenVersion({}, 'ios/1.4/latest')).toBeNull();
  });
});

describe('POST /auth/devices/seen with config auth.devices.appVersionMax', () => {
  let short: TestApp;

  beforeEach(async () => {
    short = await testApp({ auth: { devices: { appVersionMax: 5 } } });
  });

  afterEach(async () => {
    await short.close();
  });

  it('refuses a body appVersion over the limit with 400', async () => {
    const res = await new Jar().post(short, '/auth/devices/seen', { deviceKey: 'native-key-0001', surface: 'ios', appVersion: '1.4.10' });
    expect(res.status).toBe(400);
  });

  it('ignores an x-lw-client version over the limit', async () => {
    const jar = new Jar({ headers: { 'x-lw-client': 'ios/1.4.10/1842-a1b2c3d' } });
    const res = await jar.post(short, '/auth/devices/seen', { deviceKey: 'native-key-0001', surface: 'ios' });
    expect(res.status).toBe(200);
    const { deviceId } = (await res.json()) as { deviceId: string };
    const [row] = await short.app.get(DB).select({ appVersion: devices.appVersion }).from(devices).where(eq(devices.id, deviceId));
    expect(row?.appVersion).toBeNull();
  });
});
