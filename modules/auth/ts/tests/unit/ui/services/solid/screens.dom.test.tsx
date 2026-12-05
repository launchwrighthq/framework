// The screen specs and the end-to-end specs on the Solid screens, with the Solid testing library.
import { cleanup, render } from '@solidjs/testing-library';
import { createComponent } from 'solid-js';
import * as kit from '../../../../../src/ui/services/solid/index.mts';
import { endToEndSpecs } from '../../../../support/e2e-specs.mts';
import { type Lib, type ScreenName, screenSpecs } from '../../../../support/screen-specs.mts';

const solid: Lib = {
  name: 'Solid',
  mount(name: ScreenName, props: Record<string, unknown>) {
    const component = kit[name] as unknown as (p: Record<string, unknown>) => ReturnType<typeof createComponent>;
    render(() => createComponent(component, props));
  },
  cleanup,
};

screenSpecs(solid);
endToEndSpecs(solid);
