// A fixture driver kind for the gate check: a store of one counter.
import { expect } from 'vitest';
import type { Driver } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';

export const WIDGET_SPEC_VERSION = '1';

export interface WidgetDriver extends Driver {
  add(by: number): Promise<number>;
}

export const widgetContract = defineContract<WidgetDriver>('widget', WIDGET_SPEC_VERSION, [
  {
    name: 'add counts up from 0',
    async run(d) {
      expect(await d.add(2)).toBe(2);
      expect(await d.add(3)).toBe(5);
    },
  },
]);
