import { createHash } from 'node:crypto';
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import type { SafeFetch } from '@launchwrighthq/http';
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import type { PaymentService } from '@launchwrighthq/payments';
import type { RbacService } from '@launchwrighthq/rbac';
import type { RelayConfig } from '../config.mts';
import type { StorefrontPayment } from '../drivers/storefront-payment/contract.mts';
import type { StorefrontProductDriver } from '../drivers/storefront-product/contract.mts';

export interface Runtime {
  db: Db;
  cfg: RelayConfig;
  clock: Clock;
  payments: PaymentService;
  adapter: (alias: string) => StorefrontPayment;
  products: (store: string) => StorefrontProductDriver;
  fetch: SafeFetch;
  audit: AuditLog;
  rbac: RbacService;
}
export function refuse(reason: string, status = 409, cause?: unknown): never {
  throw new LaunchwrightError('payment-relay.' + reason, 'Payment relay: ' + reason, { cause, context: { status } });
}
export function digest(...args: unknown[]) {
  const body = JSON.stringify(args, (_, v: unknown) => {
    if (typeof v === 'bigint') return v.toString();
    if (v && typeof v === 'object' && !Array.isArray(v)) return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
    return v;
  });
  return createHash('sha256').update(body).digest('hex');
}
export function requireItem<T>(item: T | null | undefined, reason = 'not_found', status = 404): T {
  if (item === undefined || item === null) refuse(reason, status);
  return item;
}
export function origin(host: string) {
  return 'https://' + host;
}
export function safeCode(e: unknown) {
  return e instanceof LaunchwrightError ? e.code : 'payment-relay.unavailable';
}
