<script setup lang="ts">
// The stories of one group of a kit as a gallery of live tiles. A click on a tile opens the page of
// its component, under `/components/<kit>/<slug>/`.
import { useRouter, withBase } from 'vitepress';
import type { DocsKitName } from '../../../../tools/docs/component-paths.mts';
import { useKitFrame } from './kit-frame.mts';

const props = defineProps<{ kit: DocsKitName; group: string; slug: string }>();
const router = useRouter();

const { frame, height, mounted, src } = useKitFrame({
  kit: () => props.kit,
  query: () => ({ gallery: `group:${props.group}` }),
  minHeight: () => 360,
  onOpen: (story) => void router.go(withBase(`/components/${props.kit}/${props.slug}/${story}`)),
});
</script>

<template>
  <div class="lw-kit-gallery" :style="{ height: `${height}px` }">
    <iframe v-if="mounted" ref="frame" :src="src" :title="`${group} components`" loading="lazy"></iframe>
  </div>
</template>

<style scoped>
.lw-kit-gallery {
  margin: 16px 0;
  border-radius: 8px;
  overflow: hidden;
}
.lw-kit-gallery iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}
</style>
