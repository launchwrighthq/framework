// Activation of a lease against the fake Bot API: a failed step stops the run and records its
// message, the next run resumes there, and a step that ran once is never run again. A profile photo
// that Telegram refuses or that is not a JPEG fails no step: the steps keep its error.
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LEASE_STEPS } from '../../../../src/schema.mts';
import { createTelegramTestDb } from '../../../../src/testing/index.mts';
import { createdLease, managedStack, PARTNER_BOT, VIP } from '../../../support/managed.mts';

let db: Db;

beforeEach(async () => {
  db = await createTelegramTestDb();
});

afterEach(async () => {
  await db.close();
});

const BAD = { error_code: 400, description: 'Bad Request: refused by the test' };
/** The first bytes of a JPEG and of a PNG: the profile sync reads the format from them. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe('Activation', () => {
  it('resumes at each failed step and runs every done step only once', async () => {
    const s = managedStack(db, { commands: [VIP] });
    // One failure per step, in step order: each run stops at the next one.
    s.h.api.fail('setWebhook', BAD).fail('setMyName', BAD).fail('setMyCommands', BAD).fail('setChatMenuButton', BAD);
    s.failOnce.add('link').add('activated');
    const lease = await createdLease(s);
    const failures = [lease.steps.failed?.step];
    expect(lease.steps).toEqual({ done: ['token'], failed: { step: 'webhook', message: expect.stringContaining('refused by the test') } });
    for (let run = 0; run < 5; run += 1) failures.push((await s.manager.activate(lease.id)).steps.failed?.step);
    expect(failures).toEqual(['webhook', 'profile', 'commands', 'menu', 'link', 'activate']);
    expect(await s.leases.get(lease.id)).toMatchObject({ state: 'attached', steps: { done: LEASE_STEPS.filter((x) => x !== 'activate') } });
    expect(await s.manager.activate(lease.id)).toEqual({ outcome: 'ran', steps: { done: [...LEASE_STEPS], failed: null } });
    expect(await s.leases.get(lease.id)).toMatchObject({ state: 'active', linkRef: 'link-1' });
    expect(s.log.links).toEqual([lease.id]);
    expect(s.log.activated).toEqual([lease.id]);
    // Two webhook calls: the failed one and the one that passed.
    expect(s.h.api.callsOf('setWebhook')).toHaveLength(2);
    expect(s.h.api.callsOf('setMyName')).toHaveLength(2);
  });

  it('stores a token that the manager bot reads as changed', async () => {
    const s = managedStack(db);
    s.h.api.fail('setWebhook', BAD);
    const lease = await createdLease(s);
    const rotated = `${PARTNER_BOT.id}:ROTATED-token-abcdefghijklmnopqrst`;
    s.h.api.on('getManagedBotToken', rotated);
    expect(await s.manager.activate(lease.id)).toMatchObject({ outcome: 'ran', steps: { failed: null } });
    expect(s.h.vault.tokens.get(PARTNER_BOT.id)).toBe(rotated);
    expect((await s.h.registry.api(PARTNER_BOT.id)).botId).toBe(PARTNER_BOT.id);
  });

  it('lets one of two runs at the same time take the lease to active', async () => {
    const s = managedStack(db);
    s.h.api.fail('setWebhook', BAD);
    const lease = await createdLease(s);
    const outcomes = (await Promise.all([s.manager.activate(lease.id), s.manager.activate(lease.id)])).map((r) => r.outcome);
    expect(outcomes.filter((o) => o === 'ran')).toEqual(['ran']);
    expect(outcomes.filter((o) => o !== 'ran')).toEqual([expect.stringMatching(/^(steps_moved|not_attached)$/)]);
    expect(await s.leases.get(lease.id)).toMatchObject({ state: 'active' });
    expect(s.log.links).toEqual([lease.id]);
    expect(s.log.activated).toEqual([lease.id]);
  });

  it('refuses a lease that holds no bot', async () => {
    const s = managedStack(db);
    const lease = await s.manager.open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p1', name: 'Pod Bot' });
    expect(await s.manager.activate(lease.id)).toEqual({ outcome: 'not_attached', steps: { done: [], failed: null } });
  });
});

describe('Activation.refreshProfile', () => {
  it('sets the profile that the owner gives now on the bot of an active lease', async () => {
    const s = managedStack(db);
    const lease = await createdLease(s);
    expect(lease.state).toBe('active');
    s.face.profile = { name: 'Night Tales', description: 'New stories every night' };
    const names = s.h.api.callsOf('setMyName').length;
    expect(await s.manager.refreshProfile(lease.id)).toBe(true);
    expect(s.h.api.callsOf('setMyName').slice(names).map((c) => c.name)).toContain('Night Tales');
    expect(s.h.api.callsOf('setMyDescription').map((c) => c.description)).toContain('New stories every night');
  });

  it('clears the description of an earlier custom welcome when the owner gives none', async () => {
    const s = managedStack(db);
    s.face.profile = { name: 'Night Tales', description: 'Custom welcome', shortDescription: 'Custom' };
    const lease = await createdLease(s);
    expect(s.h.api.callsOf('setMyDescription').map((c) => c.description)).toEqual(['Custom welcome']);
    s.face.profile = { name: 'Night Tales' };
    expect(await s.manager.refreshProfile(lease.id)).toBe(true);
    expect(s.h.api.callsOf('setMyDescription').map((c) => c.description)).toEqual(['Custom welcome', '']);
    expect(s.h.api.callsOf('setMyShortDescription').map((c) => c.short_description)).toEqual(['Custom', '']);
  });

  it('uploads the owner photo through the bot token at activation, again after a change, and removes it on null', async () => {
    const s = managedStack(db);
    s.face.profile = { name: 'Night Tales', photo: { type: 'static', bytes: JPEG, contentType: 'image/jpeg' } };
    const lease = await createdLease(s);
    expect(s.h.api.profilePhotoOf(PARTNER_BOT.id)).toEqual({ type: 'static', file: { filename: 'profile.jpg', size: 4, type: 'image/jpeg' } });
    s.face.profile = { name: 'Night Tales', photo: { type: 'animated', bytes: new Uint8Array([4, 5, 6, 7]), contentType: 'video/mp4' } };
    expect(await s.manager.refreshProfile(lease.id)).toBe(true);
    expect(s.h.api.profilePhotoOf(PARTNER_BOT.id)).toEqual({ type: 'animated', file: { filename: 'profile.mp4', size: 4, type: 'video/mp4' } });
    s.face.profile = { name: 'Night Tales', photo: null };
    expect(await s.manager.refreshProfile(lease.id)).toBe(true);
    expect(s.h.api.profilePhotoOf(PARTNER_BOT.id)).toBeUndefined();
    expect(s.h.api.callsOf('removeMyProfilePhoto')).toEqual([{}]);
  });

  it('keeps the bot active with the error of a photo that Telegram refuses, and clears it after a good refresh', async () => {
    const s = managedStack(db);
    s.face.profile = { name: 'Night Tales', photo: { type: 'static', bytes: JPEG, contentType: 'image/jpeg' } };
    s.h.api.fail('setMyProfilePhoto', { error_code: 400, description: 'Bad Request: IMAGE_PROCESS_FAILED' });
    const lease = await createdLease(s);
    expect(lease).toMatchObject({ state: 'active', steps: { done: [...LEASE_STEPS], failed: null, photo: { message: expect.stringContaining('IMAGE_PROCESS_FAILED') } } });
    expect(await s.manager.refreshProfile(lease.id)).toBe(true);
    expect(s.h.api.callsOf('setMyProfilePhoto')).toHaveLength(2);
    expect(await s.leases.get(lease.id)).toMatchObject({ state: 'active', steps: { done: [...LEASE_STEPS], failed: null, photo: null } });
  });

  it('skips a static photo that is not a JPEG and a photo whose read fails, and records why', async () => {
    const s = managedStack(db);
    s.face.profile = { name: 'Night Tales', photo: { type: 'static', bytes: PNG, contentType: 'image/png' } };
    const lease = await createdLease(s);
    expect(lease).toMatchObject({ state: 'active', steps: { failed: null, photo: { message: expect.stringMatching(/^telegram\.profile\.photo_format: .*image\/png/) } } });
    expect(s.h.api.callsOf('setMyProfilePhoto')).toEqual([]);
    s.face.profile = { name: 'Night Tales', photo: () => Promise.reject(new Error(`art store down for ${PARTNER_BOT.id}:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC`)) };
    expect(await s.manager.refreshProfile(lease.id)).toBe(true);
    expect((await s.leases.get(lease.id))?.steps.photo).toEqual({ message: 'art store down for [redacted]' });
    expect(s.h.api.callsOf('setMyName').length).toBeGreaterThan(1);
  });

  it('leaves the photo alone when the owner profile names none', async () => {
    const s = managedStack(db);
    s.face.profile = { name: 'Night Tales' };
    await createdLease(s);
    expect(s.h.api.callsOf('setMyProfilePhoto')).toEqual([]);
    expect(s.h.api.callsOf('removeMyProfilePhoto')).toEqual([]);
  });

  it('sets nothing for a lease that holds no live bot', async () => {
    const s = managedStack(db);
    const lease = await s.manager.open({ tenantId: DEFAULT_TENANT_ID, ownerKind: 'partner', ownerId: 'p1', name: 'Pod Bot' });
    expect(await s.manager.refreshProfile(lease.id)).toBe(false);
    expect(s.h.api.callsOf('setMyName')).toEqual([]);
  });
});
