// The local interfaces of the optional peers of abuse. The typecheck assigns each real module to
// its interface, so a peer change that breaks abuse fails the gate.
import type { Middleware } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { botGuard } from '../../../src/index.mts';
import type { AbuseQueuePeer, AuditPeer, CachePeer, DbPeer, HttpPeer } from '../../../src/services/peers.mts';
import { needPeer, peers } from '../../../src/services/peers.mts';

describe('the optional peer interface of abuse', () => {
  it('matches the real audit module with AuditPeer', async () => {
    const audit: AuditPeer = await import('@launchwrighthq/audit');
    expect(audit.AUDIT.name).toBe('audit');
  });

  it('matches the real cache, db, http and queue modules', async () => {
    const cache: CachePeer = await import('@launchwrighthq/cache');
    const db: DbPeer = await import('@launchwrighthq/db');
    const http: HttpPeer = await import('@launchwrighthq/http');
    const queue: AbuseQueuePeer = await import('@launchwrighthq/queue');
    expect([cache.CACHE.name, db.DB.name, http.RATE_POLICIES.name, typeof queue.leader]).toEqual(['cache', 'db', 'http.ratePolicies', 'function']);
  });

  it('gives botGuard the shape of an http middleware', () => {
    const guard: Middleware = botGuard();
    expect(typeof guard).toBe('function');
  });
});

describe('peers', () => {
  it('loads each installed peer once with the package root', async () => {
    expect(peers.db?.DB).toBe((await import('@launchwrighthq/db')).DB);
    expect(peers.queue?.schedule).toBe((await import('@launchwrighthq/queue')).schedule);
  });
});

describe('needPeer', () => {
  it('names the package of a peer that is not installed', () => {
    expect(() => needPeer(undefined, 'queue')).toThrow(expect.objectContaining({ code: 'abuse.peer.missing', context: { module: 'abuse', package: '@launchwrighthq/queue' } }));
  });

  it('gives back a peer that is installed', () => {
    expect(needPeer(peers.cache, 'cache')).toBe(peers.cache);
  });
});
