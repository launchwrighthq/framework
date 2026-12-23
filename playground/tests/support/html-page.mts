// A static page of plain markup on the HTML binding of the kit: `index.html`, one script and the two
// CSS files of the default theme. No UI library is in the script.
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { PLAYGROUND, REPO } from './playground.mts';

/** The instant that the page takes for today, in milliseconds. */
const NOW = Date.UTC(2026, 11, 22, 12);

const SCRIPT = `
import { bind } from '@launchwrighthq/ui/html';
const start = () => bind(document.documentElement, { now: () => ${NOW} });
window.page = { bind: start, release: start() };
`;

const item = (label: string, attributes = ''): string => `<li><button type="button" class="lw-menu__item" ${attributes}><span class="lw-menu__label">${label}</span></button></li>`;

const BODY = `
<main>
  <h1>Invoices</h1>
  <div class="row">
    <button type="button" class="lw-button lw-button--primary lw-button--md" data-lw-open="rename">Rename</button>
    <button type="button" class="lw-button lw-button--secondary lw-button--md" data-lw-open="filters">Filters</button>
    <form id="delete" data-lw-confirm="Delete 3 rows?" data-lw-confirm-text="Nobody can restore them." data-lw-confirm-label="Delete" data-lw-danger>
      <button type="submit" name="act" value="delete" class="lw-button lw-button--danger lw-button--md">Delete</button>
    </form>
  </div>
  <dialog data-lw="dialog" id="rename" data-lw-title="Rename the invoice" data-lw-description="The customer sees the new name.">
    <div class="lw-dialog__content"><div class="lw-input"><label class="lw-input__label" for="name">Name</label><input class="lw-input__field" id="name" value="Atlas" /></div></div>
    <div class="lw-dialog__footer"><button type="button" class="lw-button lw-button--secondary lw-button--md" data-lw-close>Cancel</button></div>
  </dialog>
  <dialog data-lw="sheet" id="filters" data-lw-title="Filters">
    <div class="lw-input"><label class="lw-input__label" for="customer">Customer</label><input class="lw-input__field" id="customer" /></div>
  </dialog>
  <div class="row">
    <div class="lw-menu" data-lw="menu">
      <button type="button" class="lw-menu__trigger">Actions</button>
      <ul class="lw-menu__list" hidden>
        ${item('Edit', 'data-lw-value="edit"')}
        <li><button type="button" class="lw-menu__item"><span class="lw-menu__label">Assign to</span></button>
          <ul class="lw-menu__list" hidden>${item('Dana', 'role="menuitemradio" aria-checked="true"')}${item('Ilya', 'role="menuitemradio" aria-checked="false"')}</ul></li>
        ${item('Reminders', 'role="menuitemcheckbox" aria-checked="true"')}
        <li class="lw-menu__separator"></li>
        <li><button type="button" class="lw-menu__item lw-menu__item--danger" data-lw-value="delete"><span class="lw-menu__label">Delete</span></button></li>
      </ul>
    </div>
    <span class="lw-popover" data-lw="popover"><button type="button" class="lw-popover__trigger">Columns</button>
      <div class="lw-popover__panel" hidden><label><input type="checkbox" checked /> Amount</label></div></span>
    <span class="lw-tooltip" data-lw="tooltip"><button type="button" class="lw-button lw-button--secondary lw-button--md">Export</button><span class="lw-tooltip__bubble" hidden>Exports every row</span></span>
    <form id="report" lang="en-GB">
      <input data-lw="date-range" name="period" aria-label="Created" list="ranges" data-lw-time-zone="Europe/Berlin" value="2026-11-30T23:00:00.000Z/2026-12-14T23:00:00.000Z" />
      <datalist id="ranges"><option value="today">Today</option><option value="last7">Last 7 days</option><option value="lastMonth">Last month</option><option value="all">All time</option></datalist>
    </form>
  </div>
  <div class="lw-tabs" data-lw="tabs">
    <div class="lw-tabs__list" aria-label="Invoice">
      <button type="button" class="lw-tabs__tab">Overview</button><button type="button" class="lw-tabs__tab">Payments</button><button type="button" class="lw-tabs__tab">History</button>
    </div>
    <div class="lw-tabs__panel">Two rows are open.</div><div class="lw-tabs__panel">No payment yet.</div><div class="lw-tabs__panel">Created today.</div>
  </div>
  <div class="lw-collapsible" data-lw="collapsible">
    <button type="button" class="lw-collapsible__trigger" aria-expanded="false"><span class="lw-collapsible__title">Advanced</span></button>
    <div class="lw-collapsible__panel" hidden><div class="lw-collapsible__body">Two more settings.</div></div>
  </div>
</main>`;

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Invoices</title><link rel="icon" href="data:," /><link rel="stylesheet" href="theme.css" /><link rel="stylesheet" href="kit.css" />
<style>
  body { margin: 0; background: var(--lw-color-background); color: var(--lw-color-on-background); font-family: var(--lw-font-sans, sans-serif); }
  main { max-width: 960px; margin: 0 auto; padding: 24px 16px; display: grid; gap: 24px; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
</style></head><body>${BODY}<script src="page.js"></script></body></html>`;

/** Writes the page and what it loads into `dir`. */
export async function buildHtmlPage(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await build({ stdin: { contents: SCRIPT, resolveDir: PLAYGROUND }, bundle: true, format: 'iife', outfile: join(dir, 'page.js'), logLevel: 'silent' });
  for (const file of ['theme.css', 'kit.css']) await copyFile(join(REPO, 'themes', 'default', 'css', file), join(dir, file));
  await writeFile(join(dir, 'index.html'), PAGE);
}
