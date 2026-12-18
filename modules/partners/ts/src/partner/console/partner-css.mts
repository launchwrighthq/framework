// The CSS of the partner pages, on the `--lw-*` variables of the theme. Load it after `CONSOLE_CSS`
// in the partner console, and in the operator console that shows the partner tabs.
export const PARTNERS_CSS = `
.lw-partners-board { display: grid; gap: 16px; }
.lw-partners-board-bar { display: flex; flex-wrap: wrap; align-items: end; justify-content: flex-end; gap: 8px; }
.lw-partners-board-bar > .lw-partners-bot-filter { margin-right: auto; min-width: 180px; }
.lw-partners-board-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; align-items: stretch; }
.lw-partners-cell { position: relative; min-width: 0; display: grid; }
.lw-partners-size-1 { grid-column: span 1; }
.lw-partners-size-2 { grid-column: span 2; }
.lw-partners-size-3 { grid-column: span 3; }
.lw-partners-size-4 { grid-column: span 4; }
.lw-partners-resize { position: absolute; right: 4px; bottom: 4px; width: 24px; height: 24px; border: 0; border-radius: var(--lw-radius-sm); background: transparent; color: var(--lw-color-on-surface-variant); cursor: nwse-resize; }
.lw-partners-board[data-read-only] .lw-console-widget-menu { display: none; }
.lw-partners-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 16px; }
.lw-partners-tile { display: grid; gap: 4px; align-content: start; min-width: 0; }
.lw-partners-tile-label { color: var(--lw-color-on-surface-variant); font-size: 13px; }
.lw-partners-tile-value { font-size: 24px; font-weight: 600; white-space: nowrap; }
.lw-partners-tile small, .lw-partners-stack small { color: var(--lw-color-on-surface-variant); font-size: 12px; }
.lw-partners-stack { display: grid; min-width: 0; }
.lw-partners-mono { font-family: var(--lw-font-mono, ui-monospace, monospace); font-size: 12px; overflow-wrap: anywhere; }
.lw-partners-facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0; }
.lw-partners-facts > div { display: contents; }
.lw-partners-facts dt { color: var(--lw-color-on-surface-variant); }
.lw-partners-facts dd { margin: 0; min-width: 0; }
.lw-partners-drawer-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.lw-partners-drawer-list li { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.lw-partners-drawer-list li > span { display: grid; min-width: 0; }
.lw-partners-address { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; }
.lw-partners-address code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lw-partners-faces { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.lw-partners-faces li { display: grid; grid-template-columns: 80px minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.lw-partners-link-button { border: 0; padding: 0; background: none; color: var(--lw-color-primary); cursor: pointer; font: inherit; }
.lw-partners-fieldset { display: grid; gap: 8px; border: 0; padding: 0; margin: 0; }
.lw-partners-param { display: grid; grid-template-columns: auto 1fr 1fr auto; align-items: end; gap: 8px; }
.lw-partners-wide-dialog { max-width: 880px; }
.lw-partners-head-actions { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.lw-partners-muted { color: var(--lw-color-on-surface-variant); font-size: 13px; margin: 0; }
.lw-partners-chips { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.lw-partners-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.lw-partners-table th { text-align: left; font-weight: 500; color: var(--lw-color-on-surface-variant); padding: 6px 8px; border-bottom: 1px solid var(--lw-color-outline-variant); }
.lw-partners-table td { padding: 6px 8px; border-bottom: 1px solid var(--lw-color-outline-variant); vertical-align: middle; }
.lw-partners-tag-trigger { border: 0; background: none; padding: 0; cursor: pointer; font: inherit; color: var(--lw-color-on-surface-variant); }
.lw-partners-tag-editor { display: grid; gap: 6px; min-width: 220px; }
.lw-partners-tag-filter { min-width: 140px; }
.lw-partners-wizard { width: min(720px, 100vw); }
.lw-partners-wizard-body { display: grid; gap: 16px; }
.lw-partners-wizard-actions { justify-content: space-between; }
.lw-partners-param-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr) auto; align-items: end; gap: 8px; }
.lw-partners-preview { display: grid; gap: 8px; }
.lw-partners-test-send { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.lw-partners-pixel, .lw-partners-ids { display: grid; gap: 12px; }
.lw-partners-ids { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
.lw-partners-event-map td:first-child { width: 56px; }
.lw-partners-attempt { border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-sm); padding: 8px; display: grid; gap: 8px; }
.lw-partners-attempt summary { cursor: pointer; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.lw-partners-address-row { display: grid; grid-template-columns: 120px minmax(0, 1fr); align-items: center; gap: 8px; }
.lw-partners-steps { margin: 0; padding-left: 20px; display: grid; gap: 8px; }
.lw-partners-docs { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 24px; align-items: start; }
.lw-partners-doc-contents { display: grid; gap: 8px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); padding: 12px; }
.lw-partners-doc-contents ul { list-style: none; margin: 4px 0 0; padding-left: 12px; display: grid; gap: 4px; }
.lw-partners-doc-contents [aria-current] { font-weight: 600; }
.lw-partners-doc-route, .lw-partners-markdown { display: grid; gap: 12px; min-width: 0; }
.lw-partners-doc-head h3 { margin: 0 0 8px; }
.lw-partners-download { display: inline-flex; align-items: center; padding: 6px 12px; border: 1px solid var(--lw-color-outline); border-radius: var(--lw-radius-sm); color: var(--lw-color-on-surface); text-decoration: none; font-size: 13px; }
.lw-partners-consent { position: fixed; inset: 0; z-index: 40; display: grid; place-items: center; overflow: auto; padding: 24px; background: var(--lw-color-surface-container-low); }
.lw-partners-consent > * { width: min(440px, 100%); }
.lw-partners-areas { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 16px; }
.lw-partners-campaign { display: grid; gap: 16px; }
.lw-partners-campaign-tiles { display: grid; gap: 12px; }
.lw-partners-campaign-widget { display: grid; gap: 12px; }
.lw-partners-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
.lw-partners-num { text-align: right; font-variant-numeric: tabular-nums; }
.lw-partners-table tfoot td { font-weight: 600; border-bottom: 0; }
[data-sign="minus"] { color: var(--lw-color-error); }
[data-sign="plus"] { color: var(--lw-color-success, var(--lw-color-primary)); }
.lw-partners-swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; }
.lw-partners-axis-right-top { top: 8px; right: 0; }
.lw-partners-axis-right-bottom { bottom: 16px; right: 0; }
.lw-partners-chip-remove { border: 0; background: none; padding: 0 0 0 4px; cursor: pointer; font: inherit; color: inherit; }
.lw-partners-legend-row { display: flex; width: 100%; align-items: center; justify-content: space-between; font-weight: 600; }
.lw-partners-day-inputs { display: grid; gap: 8px; max-height: 320px; overflow-y: auto; }
.lw-partners-total { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; border-top: 1px solid var(--lw-color-outline); padding-top: 12px; }
.lw-partners-total small { grid-column: 1 / -1; color: var(--lw-color-on-surface-variant); }
.lw-partners-dialog-actions > :first-child:not(:last-child) { margin-right: auto; }
.lw-partners-drop { display: grid; justify-items: center; gap: 12px; padding: 32px 16px; border: 2px dashed var(--lw-color-outline); border-radius: var(--lw-radius-md); background: var(--lw-color-surface-container-low); }
.lw-partners-import-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; }
.lw-partners-import-review, .lw-partners-import-upload { display: grid; gap: 12px; }
.lw-partners-import-file { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.lw-partners-pick { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.lw-partners-quota { display: inline-flex; align-items: center; gap: 4px; padding: 2px 10px; border: 1px solid var(--lw-color-outline); border-radius: 999px; font-size: 13px; white-space: nowrap; }
.lw-partners-landings { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; }
.lw-partners-landing-card > button { display: grid; gap: 8px; width: 100%; border: 0; padding: 0; background: none; text-align: left; cursor: pointer; font: inherit; color: inherit; }
.lw-partners-landing-art { position: relative; display: grid; align-content: space-between; justify-items: start; aspect-ratio: 16 / 10; padding: 10px; border-radius: var(--lw-radius-md); overflow: hidden; background: var(--lw-color-primary-container, var(--lw-color-surface-container-high)) center / cover no-repeat; color: var(--lw-color-on-primary-container, var(--lw-color-on-surface)); }
.lw-partners-landing-art > .lw-partners-chips { justify-self: end; }
.lw-partners-landing-art > strong { font-size: 18px; }
.lw-partners-builder { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 24px; align-items: start; }
.lw-partners-builder-preview { display: grid; gap: 8px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-md); padding: 12px; }
.lw-partners-builder-preview h3 { margin: 0; font-size: 14px; }
.lw-partners-phone { width: 100%; max-width: 360px; aspect-ratio: 9 / 19; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-radius-lg, 16px); }
.lw-partners-builder-preview .lw-landing { display: grid; gap: 12px; font-size: 13px; }
.lw-partners-builder-preview .lw-landing-hero { display: grid; gap: 6px; padding: 12px; border-radius: var(--lw-radius-md); background: var(--lw-color-primary-container, var(--lw-color-surface-container-high)); }
.lw-partners-builder-preview .lw-landing-hook { display: grid; margin: 0; font-size: 18px; }
.lw-partners-builder-preview .lw-landing-primary { width: 100%; padding: 8px; border: 0; border-radius: var(--lw-radius-sm); background: var(--lw-color-primary); color: var(--lw-color-on-primary); font: inherit; }
.lw-partners-builder-preview .lw-landing-beats { margin: 0; padding-left: 18px; display: grid; gap: 6px; }
.lw-partners-builder-preview h2, .lw-partners-builder-preview h3 { margin: 0; }
.lw-partners-inline { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 12px; }
.lw-partners-subhead { margin: 8px 0 0; font-size: 16px; }
.lw-partners-bot-cell { display: inline-flex; align-items: center; gap: 10px; min-width: 0; }
.lw-partners-bot-avatar { display: inline-grid; place-items: center; flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--lw-color-primary); color: var(--lw-color-on-primary); font-weight: 600; font-size: 14px; }
.lw-partners-bot-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.lw-partners-bot-title { margin: 0; font-size: 24px; }
.lw-partners-bot-page { display: grid; gap: 16px; }
.lw-partners-bot-grid, .lw-partners-bot-form, .lw-partners-composer { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 16px; align-items: start; }
.lw-partners-check-ok { margin: 0; font-size: 13px; color: var(--lw-color-success, var(--lw-color-primary)); }
.lw-partners-crop { overflow: hidden; aspect-ratio: 16 / 9; border-radius: var(--lw-radius-sm); background: #000; }
.lw-partners-crop img { width: 100%; height: 100%; object-fit: cover; transform-origin: center; }
.lw-partners-checklist { margin: 0; padding-left: 20px; display: grid; gap: 12px; }
.lw-partners-checklist li { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.lw-partners-reach { font-size: 24px; font-weight: 600; }
.lw-partners-step-track { list-style: none; margin: 0; padding: 0; display: inline-flex; align-items: center; gap: 4px; }
.lw-partners-step-track li { width: 10px; height: 10px; border-radius: 50%; border: 1.5px solid var(--lw-color-outline); }
.lw-partners-step-track li[data-state="done"] { background: var(--lw-color-success, var(--lw-color-primary)); border-color: transparent; }
.lw-partners-step-track li[data-state="failed"] { background: var(--lw-color-error); border-color: transparent; }
.lw-partners-step-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.lw-partners-step-list li { display: grid; gap: 2px; padding-left: 20px; position: relative; }
.lw-partners-step-list li::before { content: ""; position: absolute; left: 0; top: 4px; width: 10px; height: 10px; border-radius: 50%; border: 1.5px dashed var(--lw-color-outline); }
.lw-partners-step-list li[data-state="done"]::before { border: 0; background: var(--lw-color-success, var(--lw-color-primary)); }
.lw-partners-step-list li[data-state="failed"]::before { border: 0; background: var(--lw-color-error); }
.lw-partners-step-list small { color: var(--lw-color-error); }
.lw-partners-button-link { display: inline-flex; align-items: center; padding: 6px 12px; border-radius: var(--lw-radius-sm); background: var(--lw-color-primary); color: var(--lw-color-on-primary); text-decoration: none; font-size: 13px; }
.lw-partners-chat-wrap { display: grid; gap: 8px; justify-items: end; }
.lw-partners-chat { width: 100%; display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-height: 420px; border: 3px solid #0f0f0f; border-radius: 24px; overflow: hidden; background: #cdddea; color: #0f0f0f; font-size: 13px; }
.lw-partners-chat-desktop { border-width: 1px; border-radius: var(--lw-radius-md); min-height: 320px; }
.lw-partners-chat-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #ffffff; border-bottom: 1px solid #e7eaec; }
.lw-partners-chat-head small { color: #8a9299; }
.lw-partners-chat-head .lw-partners-bot-avatar { background: #3390ec; color: #ffffff; }
.lw-partners-chat-wall { display: grid; align-content: start; gap: 8px; padding: 12px; }
.lw-partners-chat-out { justify-self: end; padding: 4px 10px; border-radius: 12px; background: #effdde; }
.lw-partners-chat-card { display: grid; max-width: 280px; border-radius: 12px; overflow: hidden; background: #ffffff; }
.lw-partners-chat-card p { margin: 0; padding: 8px 10px; white-space: pre-wrap; }
.lw-partners-chat-art { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; }
.lw-partners-chat-art-auto { display: flex; align-items: end; justify-content: space-between; padding: 10px; box-sizing: border-box; background: linear-gradient(135deg, var(--lw-color-primary), #7c94a8); color: #ffffff; font-size: 18px; }
.lw-partners-chat-button { display: block; padding: 8px; border-top: 1px solid #e6eaed; color: #3390ec; text-align: center; }
.lw-partners-chat-input { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #ffffff; color: #9aa3ab; }
.lw-partners-chat-menu { padding: 2px 10px; border-radius: 12px; background: #3390ec; color: #ffffff; font-weight: 600; }
.lw-partners-id { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.lw-partners-empty { display: grid; justify-items: center; gap: 4px; padding: 40px 24px; border: 1px solid var(--lw-color-outline-variant); border-radius: var(--lw-console-card-radius, 20px); background: var(--lw-color-surface-container-lowest); box-shadow: var(--lw-console-card-shadow, none); text-align: center; }
.lw-partners-empty-icon { display: grid; place-items: center; width: 48px; height: 48px; border-radius: 12px; background: color-mix(in srgb, var(--lw-color-primary) 10%, transparent); color: var(--lw-color-primary); }
.lw-partners-empty .lw-empty-state { border: 0; padding: 0; }
.lw-partners-field-group { display: grid; gap: 8px; min-width: 0; }
.lw-partners-field-group-head { justify-content: space-between; }
.lw-partners-aside { display: grid; gap: 16px; }
.lw-partners-form-dialog { max-width: 960px; }
.lw-partners-form-dialog .lw-console-form-section { box-shadow: none; }
.lw-partners-form-dialog .lw-console-sticky-footer { margin: 0 -24px -24px; padding: 12px 24px; }
.lw-partners-form-dialog .lw-console-sticky-footer > :first-child:not(:last-child) { margin-right: auto; }
@media (max-width: 1023px) {
  .lw-partners-builder { grid-template-columns: minmax(0, 1fr); }
  .lw-partners-bot-grid, .lw-partners-bot-form, .lw-partners-composer { grid-template-columns: minmax(0, 1fr); }
  .lw-partners-docs, .lw-partners-param-row, .lw-partners-address-row, .lw-partners-two, .lw-partners-import-grid { grid-template-columns: minmax(0, 1fr); }
  .lw-partners-board-grid { grid-template-columns: minmax(0, 1fr); }
  .lw-partners-cell { grid-column: auto; }
  .lw-partners-param { grid-template-columns: minmax(0, 1fr); }
}
`;
