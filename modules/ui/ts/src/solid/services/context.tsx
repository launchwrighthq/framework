/** @jsxImportSource solid-js */
import { createContext, useContext, type JSX } from 'solid-js';
import type { ComponentName, ComponentOverrides, PartOf } from '../../services/classes.mts';
import { kitClass } from '../../services/classes.mts';

const KitContext = createContext<ComponentOverrides>({});

/** Gives the kit components under it the component override map of a theme (`theme.components`). */
export function KitProvider(props: { components?: ComponentOverrides; children: JSX.Element }): JSX.Element {
  return <KitContext.Provider value={props.components ?? {}}>{props.children}</KitContext.Provider>;
}

/** The class function of one component, with the overrides of the nearest KitProvider. */
export function useKitClass<C extends ComponentName>(component: C) {
  const overrides = useContext(KitContext);
  return (part: PartOf<C>, ...modifiers: Array<string | false | null | undefined>): string =>
    kitClass(overrides, component, part, ...modifiers);
}

/** Joins class names and drops the empty ones. */
export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}
