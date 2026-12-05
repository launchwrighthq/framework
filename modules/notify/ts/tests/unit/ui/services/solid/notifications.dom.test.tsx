// The notify/ui specs on the Solid parts, with the Solid testing library.
import { cleanup, render } from '@solidjs/testing-library';
import { createComponent } from 'solid-js';
import * as kit from '../../../../../src/ui/services/solid/index.mts';
import { type Lib, type PartName, uiSpecs } from '../../../../support/ui-specs.mts';

const solid: Lib = {
  name: 'Solid',
  mount(name: PartName, props: Record<string, unknown>) {
    const component = kit[name] as unknown as (p: Record<string, unknown>) => ReturnType<typeof createComponent>;
    render(() => createComponent(component, props));
  },
  cleanup,
};

uiSpecs(solid);
