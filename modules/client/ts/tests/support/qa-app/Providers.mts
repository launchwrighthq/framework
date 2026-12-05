// The providers of the dev state page tests: a wrapper that marks its subtree.
import { createElement, type ReactElement, type ReactNode } from 'react';

export default function Providers(props: { children?: ReactNode }): ReactElement {
  return createElement('section', { 'data-provider': 'fake' }, props.children);
}
