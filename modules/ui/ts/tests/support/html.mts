// The page markup of the HTML binding tests, and the comparison of two trees of kit markup.

/** One sample per `data-lw` value. The guide page `ui-kit.md` shows the same shapes. */
export const PAGE = {
  dialog: `
    <button type="button" id="open-dialog" data-lw-open="rename">Rename</button>
    <dialog data-lw="dialog" id="rename" data-lw-title="Rename the project" data-lw-description="Members see the new name.">
      <input id="project-name" value="Atlas" />
      <button type="button" id="cancel" data-lw-close>Cancel</button>
    </dialog>`,
  sheet: `
    <button type="button" id="open-sheet" data-lw-open="filters">Filters</button>
    <dialog data-lw="sheet" id="filters" data-lw-title="Filters" data-lw-side="left" data-lw-size="lg"><input id="query" /></dialog>`,
  confirm: `
    <form id="delete" data-lw-confirm="Delete 3 rows?" data-lw-confirm-text="Nobody can restore them." data-lw-confirm-label="Delete" data-lw-danger>
      <button type="submit" id="submit" name="act" value="delete">Delete</button>
    </form>`,
  menu: `
    <div class="lw-menu" data-lw="menu">
      <button type="button" class="lw-menu__trigger">Actions</button>
      <ul class="lw-menu__list" hidden>
        <li><div class="lw-menu__group-label">Invoice</div>
          <ul class="lw-menu__group">
            <li><button type="button" class="lw-menu__item" data-lw-value="edit"><span class="lw-menu__icon" aria-hidden="true">i</span><span class="lw-menu__label">Edit</span><span class="lw-menu__shortcut" aria-hidden="true">E</span></button></li>
            <li><button type="button" class="lw-menu__item"><span class="lw-menu__label">Assign to</span></button>
              <ul class="lw-menu__list" hidden>
                <li><div class="lw-menu__group-label">Owner</div>
                  <ul class="lw-menu__group">
                    <li><button type="button" class="lw-menu__item" role="menuitemradio" aria-checked="true" data-lw-value="dana"><span class="lw-menu__label">Dana</span></button></li>
                    <li><button type="button" class="lw-menu__item" role="menuitemradio" aria-checked="false" data-lw-value="ilya"><span class="lw-menu__label">Ilya</span></button></li>
                  </ul></li>
              </ul></li>
          </ul></li>
        <li class="lw-menu__separator"></li>
        <li><button type="button" class="lw-menu__item" role="menuitemcheckbox" aria-checked="false" data-lw-value="reminders"><span class="lw-menu__label">Reminders</span></button></li>
        <li><span class="lw-tooltip"><button type="button" class="lw-menu__item" aria-disabled="true" data-lw-value="refund"><span class="lw-menu__label">Refund</span></button><span class="lw-tooltip__bubble" hidden>Refund needs a permission.</span></span></li>
        <li><button type="button" class="lw-menu__item lw-menu__item--danger" data-lw-value="delete"><span class="lw-menu__label">Delete</span></button></li>
      </ul>
    </div>`,
  tabs: `
    <div class="lw-tabs" data-lw="tabs">
      <div class="lw-tabs__list" aria-label="Project">
        <button type="button" class="lw-tabs__tab" data-lw-value="overview">Overview</button>
        <button type="button" class="lw-tabs__tab" data-lw-value="members" aria-selected="true">Members</button>
        <button type="button" class="lw-tabs__tab" disabled>Billing</button>
      </div>
      <div class="lw-tabs__panel">First</div><div class="lw-tabs__panel">Second</div><div class="lw-tabs__panel">Third</div>
    </div>`,
  tooltip: `
    <span class="lw-tooltip" data-lw="tooltip"><button type="button" id="export">Export</button><span class="lw-tooltip__bubble" hidden>Exports every row</span></span>`,
  popover: `
    <span class="lw-popover" data-lw="popover"><button type="button" class="lw-popover__trigger">Columns</button>
      <div class="lw-popover__panel" hidden><button type="button" id="done" data-lw-close>Done</button></div></span>`,
  collapsible: `
    <div class="lw-collapsible" data-lw="collapsible">
      <button type="button" class="lw-collapsible__trigger" aria-expanded="false"><span class="lw-collapsible__title">Advanced</span></button>
      <div class="lw-collapsible__panel" hidden><div class="lw-collapsible__body">Body</div></div>
    </div>`,
  dateRange: `
    <form id="report" lang="en-GB">
      <label for="period">Created</label>
      <input id="period" name="period" data-lw="date-range" list="ranges" data-lw-time-zone="Europe/Berlin" value="2026-11-30T23:00:00.000Z/2026-12-14T23:00:00.000Z" />
      <datalist id="ranges"><option value="today">Today</option><option value="lastMonth">Last month</option><option value="all">All time</option></datalist>
    </form>`,
} as const;

/** The attributes that name another element of the same tree. */
const REFERENCES = ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for'];
/** What tells the two sides apart with no meaning for the reader: the binding attributes, the live value, the written place and the hook of the menu for its label. */
const SKIPPED = /^(?:id|value|style|xmlns|data-label|data-lw.*)$/;

function attributeLines(element: Element): string[] {
  return element
    .getAttributeNames()
    .filter((name) => !SKIPPED.test(name))
    .map((name) => {
      const value = element.getAttribute(name) ?? '';
      // An id differs in each kit, so the text of the element that it names stands in its place.
      if (REFERENCES.includes(name)) return `${name}=>${document.getElementById(value)?.localName ?? 'missing'}`;
      if (name === 'class') return `class=${value.split(' ').filter((part) => !part.startsWith('lucide')).join(' ')}`;
      return `${name}=${value}`;
    })
    .sort();
}

/** The markup of `element` as indented lines: the tags, the attributes in order and the texts. */
export function outline(element: Element, depth = 0): string {
  const pad = '  '.repeat(depth);
  const lines = [`${pad}${element.localName} [${attributeLines(element).join(' | ')}]`];
  element.normalize();
  for (const child of element.childNodes) {
    if (child instanceof Element) lines.push(outline(child, depth + 1));
    else if (child.textContent?.trim()) lines.push(`${pad}  "${child.textContent.trim()}"`);
  }
  return lines.join('\n');
}
