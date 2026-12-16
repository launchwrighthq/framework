<script setup lang="ts">
// One story of a kit at one preset, live in a frame of the static Kit frame build of the kit.
import type { DocsKitName } from '../../../../tools/docs/component-paths.mts';
import { useKitFrame } from './kit-frame.mts';

const props = defineProps<{ kit: DocsKitName; story: string; preset?: string; layout?: 'centered' | 'fill' }>();

// A filled component, such as a table, takes more room than a button.
const MIN_HEIGHT = { centered: 200, fill: 320 };

const { frame, height, mounted, src } = useKitFrame({
  kit: () => props.kit,
  query: () => (props.preset === undefined ? { story: props.story } : { story: props.story, preset: props.preset }),
  minHeight: () => MIN_HEIGHT[props.layout ?? 'centered'],
});
</script>

<template>
  <div class="lw-kit-frame" :style="{ height: `${height}px` }">
    <iframe v-if="mounted" ref="frame" :src="src" :title="`${story} example`" loading="lazy"></iframe>
  </div>
</template>

<style scoped>
.lw-kit-frame {
  margin: 16px 0;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  overflow: hidden;
  background: var(--vp-c-bg-soft);
}
.lw-kit-frame iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}
</style>
