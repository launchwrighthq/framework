import rule from '../../../../src/eslint/services/no-fixed-port.mts';
import { ruleTester } from '../../../support/rule-tester.mts';

const message = 'listen on port 0 and read the assigned port, or take the registry port from config (spec 2.14)';

ruleTester().run('lw-test/no-fixed-port', rule, {
  valid: ['server.listen(0);', 'const o = { port: 0 };', 'const o = { port };', 'server.listen(port);'],
  invalid: [
    { code: 'server.listen(3000);', errors: [{ message }] },
    { code: 'const o = { port: 8080 };', errors: [{ message }] },
  ],
});
