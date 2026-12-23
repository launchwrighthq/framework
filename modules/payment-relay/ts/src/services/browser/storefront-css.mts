export const storefrontCss = `
:root {
  --primary: var(--lw-color-primary, #cf1717);
  --line: var(--lw-color-outline-variant, #d5d5d5);
  --muted: var(--lw-color-on-surface-variant, #595959);
}
* { box-sizing: border-box }
body {
  margin: 0;
  background: var(--lw-color-surface, #f9f9f9);
  color: var(--lw-color-on-surface, #0a0a0a);
  font: 16px/1.5 var(--lw-font-sans, system-ui, sans-serif);
  overflow-wrap: anywhere;
}
main { margin: auto; max-width: 500px; padding: 28px 24px 60px }
header { font-size: 21px; font-weight: 750; padding-bottom: 20px; margin-bottom: 34px; border-bottom: 1px solid var(--line) }
img { display:block; object-fit:contain; width:100%; height:200px; border-radius:20px; background:var(--lw-color-primary-container,#fde8e8) }
h1 { margin: 24px 0 16px; font-size: 26px; line-height: 1.25 }
h2 { margin:0; font-size:18px }
p { color:var(--muted); margin: 6px 0 16px }
.lw-card { background: var(--lw-color-surface-container-lowest, white); border:1px solid var(--line); padding:22px; border-radius:20px; margin:34px 0 }
.price { display:flex; flex-wrap:wrap; justify-content:space-between; gap:8px; border-top:1px solid var(--line); padding-top:20px; margin:16px 0 6px }
.price strong { min-width:0 }
.lw-button { display:block; text-align:center; width:100%; min-height:52px; border:0; border-radius:26px;
  padding:14px 20px; background:var(--primary); color:var(--lw-color-on-primary, white);
  font:inherit; font-weight:650; text-decoration:none; margin-top:32px; cursor:pointer }
.lw-button:focus-visible { outline:3px solid currentColor; box-shadow:0 0 0 6px var(--primary) }
progress { accent-color:var(--primary); width:100%; height:10px }
small { display:block; text-align:center; color:var(--muted); margin-top:14px }
[hidden] { display:none !important }
@media (min-width:720px) { main { padding-top:70px } }
`;
