import type { StatusReading } from '../drivers/status/contract.mts';
import { formatMoney, type Money, toMajor } from './money.mts';

/**
 * A balance reading: ok while the balance is at or above `floor` (major units).
 * `extra` adds a part to the detail, for example the spend this month.
 */
export function balanceReading(balance: Money, floor: number, extra?: string): StatusReading {
  const ok = toMajor(balance) >= floor;
  const head = ok ? `${formatMoney(balance)} left` : `${formatMoney(balance)} left, below the floor of ${floor}`;
  return { ok, balance, detail: extra ? `${head}, ${extra}` : head };
}

/** `2.5` for 2.5 hours, `12` for 12. */
export function short(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
