import { afterEach, describe, expect, it } from 'vitest';
import type { LabExtension, LabExtensionProps } from '../../../../../src/app/index.mts';
import { LabApp } from '../../../../../src/app/services/shell/LabApp.tsx';
import { button, click, mount, text, unmountAll } from '../../../../support/app-dom.tsx';
import { fakeLabApi, makeDetail } from '../../../../support/lab-api.mts';

const EXTEND_URL = '/lab/@fs/repo/lab/pricing/extend.tsx';
const detail = makeDetail({ extend: { reason: 'price per unit', tab: 'Sizes' } }, { extendUrl: EXTEND_URL });

function Toolbar({ lab }: LabExtensionProps) {
  return <p className="ext-toolbar">{`${lab.experiment.experiment.slug} on ${lab.switches.device ?? 'default devices'}`}</p>;
}

function Broken(): never {
  throw new Error('price table is empty');
}

async function open(load: (url: string) => Promise<unknown>): Promise<HTMLElement> {
  window.history.replaceState(null, '', '/lab/pricing/?device=phone');
  return mount(<LabApp api={fakeLabApi({ details: { pricing: detail } })} loadModule={load} />);
}

afterEach(() => {
  unmountAll();
  window.history.replaceState(null, '', '/');
});

describe('ExtensionSlot', () => {
  it('mounts the toolbar slot with the experiment and the switcher values', async () => {
    const loaded: string[] = [];
    const host = await open(async (url) => {
      loaded.push(url);
      return { toolbar: Toolbar } satisfies LabExtension;
    });
    expect(loaded).toEqual([EXTEND_URL]);
    expect(text(host.querySelector('.ext-toolbar')!)).toBe('pricing on phone');
  });

  it('shows a render failure in its slot and keeps the view', async () => {
    const host = await open(async () => ({ below: Broken, tab: Toolbar }) satisfies LabExtension);
    expect(text(host.querySelector('.lab-slot--below [role="alert"]')!)).toBe('The below slot of extend.tsx failed. price table is empty');
    expect(host.querySelectorAll('.lab-frame').length).toBeGreaterThan(0);
    await click(button(host, 'Sizes'));
    expect(new URLSearchParams(window.location.search).get('tab')).toBe('extend');
    expect(host.querySelector('.ext-toolbar')).not.toBeNull();
  });

  it('shows a load failure in each slot with its error', async () => {
    const host = await open(async () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const errors = [...host.querySelectorAll('.lab-slot-error')].map(text);
    expect(errors).toContain(`The toolbar slot of extend.tsx failed. extend.tsx did not load from ${EXTEND_URL}: Failed to fetch dynamically imported module`);
    expect(host.querySelectorAll('.lab-frame').length).toBeGreaterThan(0);
  });
});
