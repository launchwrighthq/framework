// The entitlements page `/entitlements`: the state of each row, also of one that has not started.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Entitlements from '../../../../src/console/platform/entitlements.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import { fakeApi, meOf, MODULES, preferenceRoutes, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const DAY = 86_400_000;
const at = (days: number): string => new Date(Date.now() + days * DAY).toISOString();
const row = (id: string, fields: object): object => ({ id, subjectType: 'user', subjectId: 'u-1', feature: id, source: 'order', sourceRef: null, revokedAt: null, active: false, ...fields });

const ROWS = [
  row('running', { validFrom: at(-10), validUntil: at(20), active: true }),
  row('waiting', { validFrom: at(20), validUntil: at(50) }),
  row('past', { validFrom: at(-40), validUntil: at(-10) }),
  row('refunded', { validFrom: at(20), validUntil: at(50), revokedAt: at(-1) }),
];

describe('Entitlements page', () => {
  it('shows an entitlement that waits for its start as upcoming, not as ended', async () => {
    const api = fakeApi([(c) => (c.path.startsWith('/payments/entitlements') ? { body: { rows: ROWS, total: ROWS.length } } : undefined), preferenceRoutes]);
    render(
      <WithConsole me={meOf(['payments.read'], { modules: MODULES })} client={api.client} history={createMemoryHistory('/entitlements')}>
        <Entitlements />
      </WithConsole>,
    );
    const states = async (feature: string): Promise<string> => {
      const line = (await screen.findByText(feature)).closest('[role="row"], tr') as HTMLElement;
      return ['active', 'upcoming', 'ended'].filter((s) => within(line).queryByText(s) !== null).join();
    };
    await waitFor(async () => expect(await states('running')).toBe('active'));
    expect([await states('waiting'), await states('past'), await states('refunded')]).toEqual(['upcoming', 'ended', 'ended']);
  });
});
