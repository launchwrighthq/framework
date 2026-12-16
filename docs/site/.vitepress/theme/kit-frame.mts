// The frame state of a live kit example: the iframe, its height from the frame messages and the
// URL of the static Kit frame build of the kit under the site base.
import { useData, withBase } from 'vitepress';
import { computed, onBeforeUnmount, onMounted, type Ref, ref } from 'vue';
import { isFrameMessage, type KitPageQuery, kitPageUrl } from '../../../../modules/lab/ts/src/services/kit-protocol.mts';
import type { DocsKitName } from '../../../../tools/docs/component-paths.mts';

export interface KitFrame {
  frame: Ref<HTMLIFrameElement | null>;
  height: Ref<number>;
  /** False in the server render: the frame URL depends on the dark switch of the browser. */
  mounted: Ref<boolean>;
  src: Ref<string>;
}

export interface KitFrameOptions {
  kit: () => DocsKitName;
  query: () => KitPageQuery;
  /** Holds the place before the frame reports a height, and when the frame build is absent. */
  minHeight: () => number;
  /** Gets the story id of a gallery tile that the reader clicks. */
  onOpen?: (story: string) => void;
}

export function useKitFrame(opts: KitFrameOptions): KitFrame {
  const { isDark } = useData();
  const frame = ref<HTMLIFrameElement | null>(null);
  const reported = ref(0);
  const mounted = ref(false);
  const height = computed(() => Math.max(opts.minHeight(), reported.value));
  const src = computed(() => kitPageUrl(withBase(`/kit/${opts.kit()}/`), { ...opts.query(), theme: isDark.value ? 'dark' : 'light' }));

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (event.origin !== location.origin || event.source !== frame.value?.contentWindow || !isFrameMessage(event.data)) return;
    const message = event.data;
    if (message.type === 'height') reported.value = message.px;
    else if (message.type === 'open') opts.onOpen?.(message.story);
  };
  onMounted(() => {
    window.addEventListener('message', onMessage);
    mounted.value = true;
  });
  onBeforeUnmount(() => window.removeEventListener('message', onMessage));
  return { frame, height, mounted, src };
}
