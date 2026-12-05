/** @jsxImportSource react */
// The notify/ui specs on the React parts, with React Testing Library.
import { cleanup, render } from '@testing-library/react';
import { createElement, type FunctionComponent } from 'react';
import * as kit from '../../../../../src/ui/services/react/index.mts';
import { type Lib, type PartName, uiSpecs } from '../../../../support/ui-specs.mts';

const react: Lib = {
  name: 'React',
  mount(name: PartName, props: Record<string, unknown>) {
    render(createElement(kit[name] as unknown as FunctionComponent<Record<string, unknown>>, props));
  },
  cleanup,
};

uiSpecs(react);
