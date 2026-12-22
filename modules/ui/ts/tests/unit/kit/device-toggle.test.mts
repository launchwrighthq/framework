import { describe, expect, it } from 'vitest';
import { cases as reactCases } from '../../support/react/device-toggle.tsx';
import { one, serverKits } from '../../support/server.mts';
import { cases as solidCases } from '../../support/solid/device-toggle.tsx';

describe.each(serverKits(solidCases, reactCases))('DeviceToggle (%s kit)', (_kit, render) => {
  it('presses the button of the current device', () => {
    const doc = render('deviceToggle');
    expect(one(doc, 'button[aria-pressed="true"]').getAttribute('aria-label')).toBe('Phone');
  });
});
