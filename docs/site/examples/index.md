---
title: Examples
---

# Examples

Each example is a static build of a playground app on recorded API answers. It runs in the browser with no server.
You can create, change and delete records. A change stays until you reload the page.

<div class="lw-example-cards">
<a class="lw-example-card" href="/framework/examples/admin/" target="_self"><img src="/examples/admin.png" alt="Admin example" loading="lazy"><strong>Admin example</strong><span>Admin kit (React)</span><span>Desktop browser</span></a>
<a class="lw-example-card" href="/framework/examples/client/" target="_self"><img src="/examples/client.png" alt="Client example" loading="lazy"><strong>Client example</strong><span>Client kit (Solid)</span><span>Phone frame: Web, Telegram Mini App, PWA</span></a>
</div>

The example registry is config `build.examples` of the playground. `pnpm lw-docs gen` writes this page from it.
[Example apps](/clients-ui/examples) tells how to record and build an example of your own app.

<style>
.lw-example-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: 1rem; margin: 1.5rem 0; }
.lw-example-card { display: flex; flex-direction: column; gap: 0.25rem; padding: 1rem 1.25rem; border: 1px solid var(--vp-c-divider); border-radius: 12px; text-decoration: none !important; color: var(--vp-c-text-2) !important; }
.lw-example-card img { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; object-position: top; margin-bottom: 0.5rem; border: 1px solid var(--vp-c-divider); border-radius: 8px; }
.lw-example-card strong { color: var(--vp-c-text-1); font-size: 1.1rem; }
.lw-example-card:hover { border-color: var(--vp-c-brand-1); }
</style>
