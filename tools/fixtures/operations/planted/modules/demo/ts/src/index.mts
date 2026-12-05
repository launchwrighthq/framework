export { renewLease, type LeaseRow } from './lease.mts';
export const DEMO_TOKEN = 'demo';
export function pruneRows(): number {
  return 0;
}
export interface DemoConfig {
  ttl: number;
}
