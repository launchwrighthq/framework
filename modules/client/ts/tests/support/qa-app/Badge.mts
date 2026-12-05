// A state component of the dev state page tests: a React component without JSX.
import { createElement, type ReactElement } from 'react';

export type BadgeState = 'locked' | 'open';

export function Badge(props: { state: BadgeState; label?: string }): ReactElement {
  return createElement('p', { 'data-state': props.state }, `${props.label ?? 'Badge'}: ${props.state}`);
}
