// @launchwrighthq/userbots/console: the console endpoints of `userbots`.
import type { ConsoleExtension } from '@launchwrighthq/console';
import * as a from './http/accounts.mts';
import * as s from './http/sign-in.mts';

export { type AccountView, accountSchema, listSchema, type ListView } from './http/accounts.mts';
export { type SignInView, signInSchema } from './http/sign-in.mts';

/**
 * The endpoints under `/v1/console/userbots`. Pass it to
 * `consoleRoutes(app, { extensions: [userbotsConsole] })`. Reads need `userbots.read` and writes
 * need `userbots.write`. Each write makes an `audit` row. No answer holds a session or a full phone
 * number.
 */
export const userbotsConsole: ConsoleExtension = {
  module: 'userbots',
  endpoints(r) {
    r.get('/userbots', a.listAccounts, { id: 'console.userbots.list' });
    r.post('/userbots/sign-in', s.startSignIn, { id: 'console.userbots.sign-in.start' });
    r.post('/userbots/sign-in/:id/code', s.sendCode, { id: 'console.userbots.sign-in.code' });
    r.post('/userbots/sign-in/:id/password', s.sendPassword, { id: 'console.userbots.sign-in.password' });
    r.patch('/userbots/:id', a.setLimits, { id: 'console.userbots.limits' });
    r.delete('/userbots/:id', a.removeAccount, { id: 'console.userbots.remove' });
    r.post('/userbots/:id/test', a.testAccount, { id: 'console.userbots.test' });
    r.post('/userbots/:id/enable', a.enableAccount, { id: 'console.userbots.enable' });
    r.post('/userbots/:id/disable', a.disableAccount, { id: 'console.userbots.disable' });
  },
};
