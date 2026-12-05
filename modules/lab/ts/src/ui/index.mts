// The `ui` submodule of `lab`: the devices of the Lab UI, the live mount of the product's
// components, and the shots. The mount and the shots load Vite and Playwright.
export { type LabDeviceEntry, labDeviceList, qaLegDevices } from './services/devices.mts';
export { CELL_BASE, cellEntry, type CellEntryOptions, cellHtml, cellServerConfig, createCellServer, kitOf, labCellPlugin, type UiKit, variantFile } from './services/mount.mts';
export { cellUrl, NO_STATE, type ShotBrowser, type ShotCell, type ShotOptions, type ShotPage, shotName, takeShots } from './services/shots.mts';
