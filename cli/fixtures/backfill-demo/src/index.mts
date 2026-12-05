// A provider with nothing to bind: the backfills only need the module in the app.
export const demoProvider = { name: 'backfill-demo', requires: ['db'], register(): void {} };
