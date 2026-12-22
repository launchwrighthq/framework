// The ambient declaration is no module, so an import cannot name it.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../../services/kit-css/css-imports.d.mts" />
/** @jsxImportSource solid-js */
import { createContext, useContext, type JSX } from 'solid-js';
import type { ComponentName, ComponentOverrides, PartOf } from '../../services/classes.mts';
import { kitClass } from '../../services/classes.mts';
import { DEFAULT_KIT_TEXT, type KitText, kitText } from '../../services/text.mts';

const KitContext = createContext<ComponentOverrides>({});
const KitTextContext = createContext<KitText>(DEFAULT_KIT_TEXT);

/**
 * Gives the kit components under it the component override map of a theme (`theme.components`),
 * and the words of `text` in place of the English defaults.
 */
export function KitProvider(props: { components?: ComponentOverrides; text?: Partial<KitText>; children: JSX.Element }): JSX.Element {
  return (
    <KitContext.Provider value={props.components ?? {}}>
      <KitTextContext.Provider value={kitText(props.text)}>{props.children}</KitTextContext.Provider>
    </KitContext.Provider>
  );
}

/** The class function of one component, with the overrides of the nearest KitProvider. */
export function useKitClass<C extends ComponentName>(component: C) {
  const overrides = useContext(KitContext);
  return (part: PartOf<C>, ...modifiers: Array<string | false | null | undefined>): string =>
    kitClass(overrides, component, part, ...modifiers);
}

/** The words of the nearest KitProvider, else the English defaults. */
export function useKitText(): KitText {
  return useContext(KitTextContext);
}

/** Joins class names and drops the empty ones. */
export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}
