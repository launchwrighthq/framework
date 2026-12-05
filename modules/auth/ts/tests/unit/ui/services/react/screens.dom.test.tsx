/** @jsxImportSource react */
// The screen specs and the end-to-end specs on the React screens, with React Testing Library.
import { cleanup, render } from '@testing-library/react';
import { createElement, type FunctionComponent } from 'react';
import * as kit from '../../../../../src/ui/services/react/index.mts';
import { endToEndSpecs } from '../../../../support/e2e-specs.mts';
import { type Lib, type ScreenName, screenSpecs } from '../../../../support/screen-specs.mts';

const react: Lib = {
  name: 'React',
  mount(name: ScreenName, props: Record<string, unknown>) {
    render(createElement(kit[name] as unknown as FunctionComponent<Record<string, unknown>>, props));
  },
  cleanup,
};

screenSpecs(react);
endToEndSpecs(react);
