---
title: Client example
---

<script setup>
import { computed, onMounted, ref } from 'vue';
import { useData } from 'vitepress';

const { isDark } = useData();
const platforms = [{"id":"web","label":"Web"},{"id":"telegram","label":"Telegram Mini App"},{"id":"pwa","label":"PWA"}];
const platform = ref(platforms[0].id);
const mounted = ref(false);
const src = computed(() => `/framework/examples/client/app/?platform=${platform.value}&theme=${isDark.value ? 'dark' : 'light'}`);
onMounted(() => {
  if (window.matchMedia('(max-width: 640px)').matches) window.location.replace(src.value);
  mounted.value = true;
});
</script>

# Client example

The Client kit (Solid) app of the playground, on recorded API answers. Select a platform to see the app in that host.
In the Telegram Mini App, the app draws the Telegram header bar and its back button.
A change stays until you reload the page. On a phone, this page opens the app full screen.

<div class="lw-phone-switch" role="group" aria-label="Platform"><button v-for="p in platforms" :key="p.id" type="button" :aria-pressed="platform === p.id" @click="platform = p.id">{{ p.label }}</button></div>
<div class="lw-phone"><iframe v-if="mounted" :key="src" :src="src" title="Client example"></iframe></div>
<p><a :href="src" target="_self">Open the app full screen</a></p>

<style>
.lw-phone-switch { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 1.5rem 0 1rem; }
.lw-phone-switch button { padding: 0.375rem 0.875rem; border: 1px solid var(--vp-c-divider); border-radius: 999px; font-size: 0.875rem; }
.lw-phone-switch button[aria-pressed='true'] { border-color: var(--vp-c-brand-1); color: var(--vp-c-brand-1); }
.lw-phone { width: 390px; max-width: 100%; height: 844px; margin: 0 auto 1rem; padding: 12px; border-radius: 44px; background: #111; box-shadow: 0 12px 40px rgb(0 0 0 / 25%); }
.lw-phone iframe { display: block; width: 100%; height: 100%; border: 0; border-radius: 32px; background: #fff; }
</style>
