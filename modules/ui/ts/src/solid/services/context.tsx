// The ambient declaration is no module, so an import cannot name it.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../../services/kit-css/css-imports.d.mts" />
/** @jsxImportSource solid-js */
import { createContext, createEffect, type JSX, onCleanup, onMount, useContext } from 'solid-js';
import type { ComponentName, ComponentOverrides, PartOf } from '../../services/classes.mts';
import { kitClass } from '../../services/classes.mts';
import { type KitPlatform, writeInsets } from '../../services/platform.mts';
import { DEFAULT_KIT_TEXT, type KitText, kitText } from '../../services/text.mts';

const KitContext = createContext<ComponentOverrides>({});
const KitTextContext = createContext<KitText>(DEFAULT_KIT_TEXT);
const KitPlatformContext = createContext<KitPlatform | undefined>(undefined);

export interface KitProviderProps {
  components?: ComponentOverrides;
  text?: Partial<KitText>;
  /** The haptics, the insets and the back button of the host, such as `kitPlatform(platform())` of `@launchwrighthq/client`. */
  platform?: KitPlatform | undefined;
  children: JSX.Element;
}

/**
 * Gives the kit components under it the component override map of a theme (`theme.components`),
 * the words of `text` in place of the English defaults, and the host of the page. Without
 * `platform`, the one of the provider around it stays.
 */
export function KitProvider(props: KitProviderProps): JSX.Element {
  const outer = useContext(KitPlatformContext);
  createEffect(() => {
    if (props.platform !== undefined) onCleanup(writeInsets(props.platform, document.documentElement));
  });
  return (
    <KitPlatformContext.Provider value={props.platform ?? outer}>
      <KitContext.Provider value={props.components ?? {}}>
        <KitTextContext.Provider value={kitText(props.text)}>{props.children}</KitTextContext.Provider>
      </KitContext.Provider>
    </KitPlatformContext.Provider>
  );
}

/** The platform of the nearest KitProvider that has one. */
export function useKitPlatform(): KitPlatform | undefined {
  return useContext(KitPlatformContext);
}

/** Calls `handler` on the back button of the host while its owner lives. */
export function useHostBack(handler: () => void): void {
  const platform = useKitPlatform();
  onMount(() => {
    if (platform !== undefined) onCleanup(platform.onBack(handler));
  });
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
